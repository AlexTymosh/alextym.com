import { randomBytes } from "node:crypto";
import { expect, test, type Page, type APIRequestContext } from "@playwright/test";

const emulator = "http://127.0.0.1:19099";
const site = "http://localhost:14300";
const backend = "http://127.0.0.1:14800";
const project = "demo-portfolio-lab";
const password = "Synthetic-preview-password-123!";
const enabled = process.env.LAB_EMULATOR_E2E === "true" &&
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === project &&
  process.env.PLAYWRIGHT_BASE_URL === site;

const enabledProvider = (name: string) => (name !== "GitHub" || process.env.NEXT_PUBLIC_FIREBASE_GITHUB_ENABLED === "true") &&
  (name !== "Facebook" || process.env.NEXT_PUBLIC_FIREBASE_FACEBOOK_ENABLED === "true");

async function mockProvider(page: Page, action: string, email: string) {
  await page.bringToFront();
  const button = page.getByRole("button", { name: action, exact: true });
  await button.waitFor({ timeout: 15_000 });
  const [popup] = await Promise.all([page.waitForEvent("popup", { timeout: 15_000 }), button.click()]);
  popup.setDefaultTimeout(20_000);
  await popup.waitForURL(emulator + "/**", { timeout: 20_000 });
  const account = popup.getByText(email, { exact: true });
  const input = popup.locator("#email-input");
  const add = popup.getByRole("button", { name: "Add new account" });
  await account.or(input).or(add).filter({ visible: true }).first().waitFor();
  const closed = popup.waitForEvent("close", { timeout: 30_000 });
  if (await account.isVisible()) {
    await account.click();
  } else {
    if (await add.isVisible()) await add.click();
    await input.fill(email);
    await popup.locator("#sign-in").click();
  }
  await closed;
}

async function ownerSession(request: APIRequestContext) {
  const login = await request.post(emulator + "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + project, {
    data: { email: "lab-preview@example.test", password: "LocalLabPreview-123!", returnSecureToken: true },
  });
  expect(login.ok()).toBeTruthy();
  const { idToken } = await login.json();
  const session = await request.post(site + "/auth/session", { headers: { Origin: site }, data: { idToken } });
  expect(session.status()).toBe(200);
}

async function findUserRow(page: Page, uid: string) {
  await page.goto("/settings/access");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Settings sections", exact: true })).toHaveCount(1);
  for (let batch = 0; batch < 20; batch++) {
    await page.getByRole("searchbox", { name: "Search accounts" }).fill(uid);
    const row = page.locator(`[data-user-id="${uid}"]`);
    const next = page.getByRole("link", { name: "Next accounts", exact: true });
    await expect(row.or(next).first()).toBeVisible({ timeout: 15_000 });
    if (await row.count()) {
      await page.getByRole("button", { name: "Projects", exact: true }).click();
      const projects = page.getByRole("region", { name: "Project permissions overview" });
      const projectSelect = projects.getByRole("combobox", { name: "Project", exact: true });
      await expect(projectSelect).toBeVisible();
      await projectSelect.selectOption("fleet_hub");
      await expect(projectSelect).toHaveValue("fleet_hub");
      await projects.getByRole("button", { name: "Load permissions", exact: true }).click();
      await expect(projects.locator(`[data-user-id="${uid}"]`)).toBeVisible();
      await page.getByRole("button", { name: "Matrix", exact: true }).click();
      const matrix = page.getByRole("region", { name: "Permissions matrix", exact: true });
      await matrix.getByRole("button", { name: "Load permissions", exact: true }).click();
      await expect(matrix.locator(`[data-user-id="${uid}"]`)).toBeVisible();
      await page.getByRole("button", { name: "Users", exact: true }).click();
      await row.getByRole("button", { name: /Open account/ }).click();
      const panel = page.getByRole("dialog", { name: "Account details" });
      await expect(panel.getByRole("region", { name: "Project permissions" })).toBeVisible();
      return panel;
    }
    await expect(next).toBeVisible();
    const href = await next.getAttribute("href");
    if (!href) throw new Error("Missing continuation URL");
    await page.goto(href);
  }
  throw new Error("Account not found within 20 directory batches");
}

test.describe("Portfolio Lab self-service approval", () => {
  test.skip(!enabled, "Requires the isolated localhost Firebase emulator environment");
  test.setTimeout(90_000);
  test.use({ actionTimeout: 20_000, navigationTimeout: 30_000 });

  test("linking after an old session and reload confirms the same account without logging out", async ({ page }) => {
    const email = `reauth-${randomBytes(6).toString("hex")}@example.test`;
    await page.goto("/sign-in");
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Create account with email", exact: true }).click();
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    const cookie = (await page.context().cookies()).find((item) => item.name.endsWith("portfolio_lab_session"))!;
    // Unsigned emulator tokens let this isolated fixture age the website session.
    const parts = cookie.value.split(".");
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    claims.auth_time -= 3600;
    const agedUser = await page.request.post(emulator + "/identitytoolkit.googleapis.com/v1/projects/" + project + "/accounts:update", {
      headers: { Authorization: "Bearer owner" },
      data: { localId: claims.sub, validSince: String(claims.auth_time - 1) },
    });
    expect(agedUser.status()).toBe(200);
    parts[1] = Buffer.from(JSON.stringify(claims)).toString("base64url");
    await page.context().addCookies([{ ...cookie, value: parts.join(".") }]);
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Login methods", exact: true }).click();
    expect(await (await page.request.get("/auth/session")).json()).toMatchObject({
      authenticated: true, canLink: true,
    });
    const wrong = await page.request.post(emulator + "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + project, {
      data: { email: "other-" + email, password, returnSecureToken: true },
    });
    const wrongToken = (await wrong.json()).idToken;
    expect((await page.request.post("/auth/session/reauthenticate", {
      headers: { Origin: site }, data: { idToken: wrongToken },
    })).status()).toBe(403);
    const login = await page.request.post(emulator + "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + project, {
      data: { email, password, returnSecureToken: true },
    });
    const ownToken = (await login.json()).idToken;
    const unapproved = ownToken.split(".");
    const unapprovedClaims = JSON.parse(Buffer.from(unapproved[1], "base64url").toString());
    unapprovedClaims.firebase = { sign_in_provider: "google.com", identities: { "google.com": ["unapproved-subject"] } };
    unapproved[1] = Buffer.from(JSON.stringify(unapprovedClaims)).toString("base64url");
    expect((await page.request.post("/auth/session/reauthenticate", {
      headers: { Origin: site }, data: { idToken: unapproved.join(".") },
    })).status()).toBe(403);
    expect((await page.request.post("/auth/session/reauthenticate", {
      headers: { Origin: "https://untrusted.example.test" }, data: { idToken: ownToken },
    })).status()).toBe(403);
    for (const name of ["Google", "GitHub", "Facebook"].filter(enabledProvider)) {
      await mockProvider(page, "Link " + name, name.toLowerCase() + "-" + email);
      await mockProvider(page, "Confirm " + name, name.toLowerCase() + "-" + email);
      await expect(page.getByRole("status").filter({ hasText: name + " is linked" })).toBeVisible();
    }
    await page.reload();
    await page.getByRole("button", { name: "Link Microsoft", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Confirm your identity", exact: true })).toBeVisible();
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Confirm identity", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Identity confirmed" })).toBeVisible();
    await mockProvider(page, "Link Microsoft", "linked-" + email);
    await mockProvider(page, "Confirm Microsoft", "linked-" + email);
    await expect(page.getByRole("status").filter({ hasText: "Microsoft is linked" })).toBeVisible();
    expect((await (await page.request.get("/auth/profile")).json()).email).toBe(email);
  });

  test("email registration, Owner approval, project isolation and revocation", async ({ page, playwright }, testInfo) => {
    test.setTimeout(120_000);
    const email = `new-user-${randomBytes(6).toString("hex")}@example.test`;
    await page.goto("/sign-in");
    const emailButton = await page.getByRole("button", { name: "Log In with email", exact: true }).boundingBox();
    const microsoft = await page.getByRole("button", { name: "Continue with Microsoft", exact: true }).boundingBox();
    expect(emailButton!.y).toBeLessThan(microsoft!.y);
    await page.screenshot({ path: testInfo.outputPath("email-first-login.png"), fullPage: true, caret: "initial" });
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password", { exact: true }).fill(password);
    const signup = page.waitForResponse((response) => response.url().includes("accounts:signUp"));
    await page.getByRole("button", { name: "Create account with email", exact: true }).click();
    const { localId: uid } = await (await signup).json();
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    await expect(page.getByRole("status").filter({ hasText: "No access has been assigned to your account." })).toBeVisible();
    await expect(page.getByRole("link", { name: /Open demo/ })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("pending-access.png"), fullPage: true, caret: "initial" });
    expect((await page.request.get("/settings/access")).status()).toBe(404);
    expect((await page.request.post("/auth/access/user-details", { headers: { Origin: site }, data: { uid } })).status()).toBe(403);
    const lifecycleInput = { uid, action: "suspend", revision: 0, confirmed: true };
    expect((await page.request.post("/auth/access/lifecycle", { headers: { Origin: site }, data: lifecycleInput })).status()).toBe(403);
    const organizationInput = { uid, groups: ["Friends"], tags: ["Beta tester"], revision: 0 };
    expect((await page.request.post("/auth/access/organization", { headers: { Origin: site }, data: organizationInput })).status()).toBe(403);
    const bulkInput = { projectId: "fleet_hub", uids: [uid], role: "Test", expiry: "until", expiresAt: Date.now() + 3600000 };
    const bulkPreview = { action: "preview", input: bulkInput };
    expect((await page.request.post("/auth/access/bulk", { headers: { Origin: site }, data: bulkPreview })).status()).toBe(403);
    expect((await page.request.post("/auth/access/audit", { headers: { Origin: site }, data: {} })).status()).toBe(403);
    const overviewInput = { uids: [uid], projectIds: ["fleet_hub"] };
    expect((await page.request.post("/auth/access/overview", { headers: { Origin: site }, data: overviewInput })).status()).toBe(403);
    expect((await page.request.post("/auth/access/grants", {
      headers: { Origin: site }, data: { uid, projectId: "fleet_hub", role: "Admin", revision: 0 },
    })).status()).toBe(403);
    expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(403);
    expect((await page.request.get("/portfolio/workforce-intelligence/api/status")).status()).toBe(403);

    const owner = await playwright.request.newContext();
    try {
      await ownerSession(owner);
      expect((await owner.get(site + "/settings/access")).status()).toBe(200);
      const detail = await owner.post(site + "/auth/access/user-details", { headers: { Origin: site }, data: { uid } });
      expect(detail.status()).toBe(200);
      expect(detail.headers()["cache-control"]).toContain("no-store");
      expect(await detail.json()).toMatchObject({ uid, status: "Active" });
      expect((await owner.post(site + "/auth/access/user-details", { headers: { Origin: "https://untrusted.example.test" }, data: { uid } })).status()).toBe(403);
      expect((await owner.post(site + "/auth/access/user-details", { headers: { Origin: site }, data: { uid: "a/b" } })).status()).toBe(400);
      const updateOrganization = (data: object, origin = site) => owner.post(site + "/auth/access/organization", { headers: { Origin: origin }, data });
      expect((await updateOrganization(organizationInput, "https://untrusted.example.test")).status()).toBe(403);
      expect((await updateOrganization({ ...organizationInput, groups: ["Friends", "friends"] })).status()).toBe(400);
      const organized = await updateOrganization(organizationInput);
      expect(organized.status()).toBe(200);
      expect(await organized.json()).toMatchObject({ organization: { groups: ["Friends"], tags: ["Beta tester"], revision: 1 } });
      expect((await updateOrganization(organizationInput)).status()).toBe(409);
      const unchanged = await updateOrganization({ ...organizationInput, revision: 1 });
      expect(unchanged.status()).toBe(200);
      expect(await unchanged.json()).toMatchObject({ organization: { revision: 1 } });
      const profileResponse = await page.request.get("/auth/profile");
      expect(profileResponse.status()).toBe(200);
      const profile = await profileResponse.json();
      expect(profile.directory_organization).toBeUndefined();
      expect(profile.organization).toBeUndefined();
      expect((await page.request.post("/auth/profile", { headers: { Origin: site }, data: { firstName: profile.firstName, lastName: profile.lastName, avatarSource: "none", revision: profile.revision, directory_organization: { groups: ["Injected"] } } })).status()).toBe(200);
      const preserved = await owner.post(site + "/auth/access/user-details", { headers: { Origin: site }, data: { uid } });
      expect(preserved.status()).toBe(200);
      expect(await preserved.json()).toMatchObject({ organization: { groups: ["Friends"], tags: ["Beta tester"], revision: 1 } });
      expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(403);
      const overview = await owner.post(site + "/auth/access/overview", { headers: { Origin: site }, data: overviewInput });
      expect(overview.status()).toBe(200);
      expect(overview.headers()["cache-control"]).toContain("no-store");
      expect(await overview.json()).toMatchObject({ cells: [{ uid, projectId: "fleet_hub", role: "No Access", state: "None" }] });
      expect((await owner.post(site + "/auth/access/overview", { headers: { Origin: "https://untrusted.example.test" }, data: overviewInput })).status()).toBe(403);
      expect((await owner.post(site + "/auth/access/overview", { headers: { Origin: site }, data: { uids: [uid, uid], projectIds: ["fleet_hub"] } })).status()).toBe(400);
      expect((await owner.post(site + "/auth/access/overview", { headers: { Origin: site }, data: { uids: [uid], projectIds: ["unknown"] } })).status()).toBe(400);
      const change = { uid, projectId: "fleet_hub", role: "View", revision: 0 };
      const attempts = await Promise.all([0, 1].map(() => owner.post(site + "/auth/access/grants", {
        headers: { Origin: site }, data: change,
      })));
      expect(attempts.map((response) => response.status()).sort()).toEqual([200, 409]);
      const refreshed = await owner.post(site + "/auth/access/overview", { headers: { Origin: site }, data: overviewInput });
      expect(refreshed.status()).toBe(200);
      expect(await refreshed.json()).toMatchObject({ cells: [{ uid, projectId: "fleet_hub", role: "View", state: "Assigned" }] });
      expect((await owner.post(site + "/auth/access/grants", {
        headers: { Origin: "https://untrusted.example.test" }, data: change,
      })).status()).toBe(403);

      await page.reload();
      await expect(page.getByText("Fleet VOR Hub", { exact: true })).toBeVisible();
      await expect(page.getByText("View access", { exact: true })).toBeVisible();
      await expect(page.getByText("Workforce & Recruitment Intelligence", { exact: true })).toHaveCount(0);
      const cookie = (await page.context().cookies()).find((entry) =>
        entry.name === "__Host-portfolio_lab_session" || entry.name === "portfolio_lab_session")!;
      const auth = { Authorization: "FirebaseSession " + cookie.value };
      expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(200);
      expect((await page.request.post("/api/vor/bookings", { headers: { Origin: site }, data: {} })).status()).toBe(403);
      expect((await page.request.get(backend + "/api/vor/bootstrap", { headers: auth })).status()).toBe(200);
      expect((await page.request.get(backend + "/api/workforce/status", { headers: auth })).status()).toBe(403);
      expect((await page.request.post(backend + "/api/vor/bookings", { headers: auth, data: {} })).status()).toBe(403);

      const revoke = await owner.post(site + "/auth/access/grants", {
        headers: { Origin: site }, data: { ...change, role: "No Access", revision: 1 },
      });
      expect(revoke.status()).toBe(200);
      expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(403);
      expect((await page.request.get(backend + "/api/vor/bootstrap", { headers: auth })).status()).toBe(403);
      await page.reload();
      await expect(page.getByRole("status").filter({ hasText: "No access has been assigned to your account." })).toBeVisible();
      const bulk = (data: object, origin = site) => owner.post(site + "/auth/access/bulk", { headers: { Origin: origin }, data });
      expect((await bulk(bulkPreview, "https://untrusted.example.test")).status()).toBe(403);
      expect((await bulk({ ...bulkPreview, input: { ...bulkInput, uids: [uid, uid] } })).status()).toBe(400);
      const reviewed = await bulk(bulkPreview);
      expect(reviewed.status()).toBe(200);
      expect(reviewed.headers()["cache-control"]).toContain("no-store");
      const { rows } = await reviewed.json();
      expect(rows).toMatchObject([{ before: { uid, role: "No Access", state: "Revoked", revision: 2 }, after: { role: "Test", expiresAt: bulkInput.expiresAt }, changed: true }]);
      expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(403);
      const apply = { action: "apply", input: bulkInput, expected: rows.map((row: { before: unknown }) => row.before) };
      const applied = await bulk(apply);
      expect(applied.status()).toBe(200);
      expect(await applied.json()).toMatchObject({ changed: 1 });
      expect((await bulk(apply)).status()).toBe(409);
      const currentGrant = await owner.post(site + "/auth/access/overview", { headers: { Origin: site }, data: overviewInput });
      expect(await currentGrant.json()).toMatchObject({ cells: [{ uid, role: "Test", expiresAt: bulkInput.expiresAt }] });
      expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(200);
      const audit = await owner.post(site + "/auth/access/audit", { headers: { Origin: site }, data: {} });
      expect(audit.status()).toBe(200);
      expect(audit.headers()["cache-control"]).toContain("no-store");
      expect((await audit.json()).events).toEqual(expect.arrayContaining([expect.objectContaining({ uid, role: "Test", source: "Bulk", expiresAt: bulkInput.expiresAt })]));
      const revokeInput = { ...bulkInput, role: "No Access", expiry: "permanent", expiresAt: null };
      const reviewRevoke = await bulk({ action: "preview", input: revokeInput });
      expect(reviewRevoke.status()).toBe(200);
      const revokeRows = (await reviewRevoke.json()).rows;
      expect((await bulk({ action: "apply", input: revokeInput, expected: revokeRows.map((row: { before: unknown }) => row.before) })).status()).toBe(200);
      expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(403);
      const recruitment = await owner.post(site + "/auth/access/grants", {
        headers: { Origin: site },
        data: { uid, projectId: "workforce_intelligence", role: "View", revision: 0 },
      });
      expect(recruitment.status()).toBe(200);
      // Both mounted hosts use the existing project-role contract, not the unused Admin-only helper.
      expect((await page.request.get("/portfolio/workforce-intelligence/api/status")).status()).toBe(200);
      expect((await page.request.get(backend + "/api/workforce/status", { headers: auth })).status()).toBe(200);
      expect((await page.request.post(backend + "/api/workforce/demo/reset", { headers: auth, data: {} })).status()).toBe(403);
      await page.reload();
      await expect(page.getByText("Workforce & Recruitment Intelligence", { exact: true })).toBeVisible();
      const workforceTest = await owner.post(site + "/auth/access/grants", {
        headers: { Origin: site }, data: { uid, projectId: "workforce_intelligence", role: "Test", revision: 1 },
      });
      expect(workforceTest.status()).toBe(200);
      expect((await page.request.get("/portfolio/workforce-intelligence/api/status")).status()).toBe(200);
      expect((await page.request.get(backend + "/api/workforce/status", { headers: auth })).status()).toBe(200);
      expect((await page.request.post(backend + "/api/workforce/demo/reset", { headers: auth, data: {} })).status()).toBe(403);
      const workforceAdmin = await owner.post(site + "/auth/access/grants", {
        headers: { Origin: site }, data: { uid, projectId: "workforce_intelligence", role: "Admin", revision: 2 },
      });
      expect(workforceAdmin.status()).toBe(200);
      expect((await page.request.get("/portfolio/workforce-intelligence/api/status")).status()).toBe(200);
      expect((await page.request.get(backend + "/api/workforce/status", { headers: auth })).status()).toBe(200);
      await page.reload();
      await expect(page.getByText("Workforce & Recruitment Intelligence", { exact: true })).toBeVisible();
      await expect(page.getByText("Fleet VOR Hub", { exact: true })).toHaveCount(0);
      const lifecycle = (data: object, origin = site) => owner.post(site + "/auth/access/lifecycle", { headers: { Origin: origin }, data });
      expect((await lifecycle(lifecycleInput, "https://untrusted.example.test")).status()).toBe(403);
      expect((await lifecycle({ ...lifecycleInput, confirmed: false })).status()).toBe(400);
      expect((await page.request.get("/auth/session")).status()).toBe(200);
      expect((await page.request.get(backend + "/api/lab/identity", { headers: auth })).status()).toBe(200);
      const suspended = await lifecycle(lifecycleInput);
      expect(suspended.status()).toBe(200);
      expect(await suspended.json()).toMatchObject({ lifecycle: { status: "suspended", revision: 1 } });
      expect((await lifecycle(lifecycleInput)).status()).toBe(409);
      expect((await page.request.get("/auth/session")).status()).toBe(403);
      expect((await page.request.get(backend + "/api/lab/identity", { headers: auth })).status()).toBe(403);
      const restricted = await owner.post(site + "/auth/access/user-details", { headers: { Origin: site }, data: { uid } });
      expect(await restricted.json()).toMatchObject({ status: "Suspended", lifecycle: { revision: 1 } });
      const restored = await lifecycle({ ...lifecycleInput, action: "restore", revision: 1 });
      expect(restored.status()).toBe(200);
      const restoration = await restored.json();
      expect(restoration).toMatchObject({ lifecycle: { status: "active", revision: 2 } });
      expect((await page.request.get("/auth/session")).status()).toBe(403);
      expect((await page.request.get(backend + "/api/lab/identity", { headers: auth })).status()).toBe(403);
      // Firebase auth_time has one-second precision; a fresh authentication must be later than the cutoff.
      await expect.poll(() => Math.floor(Date.now() / 1000)).toBeGreaterThan(Math.floor(restoration.lifecycle.sessionsRevokedAt / 1000));
      const newLogin = await page.request.post(emulator + "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + project, {
        data: { email, password, returnSecureToken: true },
      });
      expect(newLogin.ok()).toBeTruthy();
      const { idToken } = await newLogin.json();
      expect((await page.request.post("/auth/session", { headers: { Origin: site }, data: { idToken } })).status()).toBe(200);
      expect((await page.request.get("/auth/session")).status()).toBe(200);
      const retainedGrant = await owner.post(site + "/auth/access/overview", { headers: { Origin: site }, data: { uids: [uid], projectIds: ["workforce_intelligence"] } });
      expect(await retainedGrant.json()).toMatchObject({ cells: [{ uid, role: "Admin", state: "Assigned" }] });
      const revokedSessions = await lifecycle({ ...lifecycleInput, action: "revoke_sessions", revision: 2 });
      expect(revokedSessions.status()).toBe(200);
      expect((await page.request.get("/auth/session")).status()).toBe(403);
      const lifecycleAudit = await owner.post(site + "/auth/access/audit", { headers: { Origin: site }, data: {} });
      expect((await lifecycleAudit.json()).events).toEqual(expect.arrayContaining([
        expect.objectContaining({ uid, action: "Account suspended", revision: 1 }),
        expect.objectContaining({ uid, action: "Account restored", revision: 2 }),
        expect.objectContaining({ uid, action: "Sessions revoked", revision: 3 }),
      ]));
    } finally {
      await owner.dispose();
    }
  });

  test("one table row grants and revokes access for every linked login method", async ({ page, browser }) => {
    test.setTimeout(120_000);
    const suffix = randomBytes(6).toString("hex");
    const email = `linked-user-${suffix}@example.test`;
    const linkedEmails = { Microsoft: `microsoft-${suffix}@example.test`, Google: `google-${suffix}@example.test` };
    await page.goto("/sign-in");
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password", { exact: true }).fill(password);
    const signup = page.waitForResponse((response) => response.url().includes("accounts:signUp"));
    await page.getByRole("button", { name: "Create account with email", exact: true }).click();
    const { localId: uid } = await (await signup).json();
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Profile", exact: true }).click();
    await expect(page.getByRole("button", { name: "Use Microsoft photo", exact: true })).toHaveCount(0);
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Login methods", exact: true }).click();
    for (const [name, linkedEmail] of Object.entries(linkedEmails)) {
      await mockProvider(page, "Link " + name, linkedEmail);
      await mockProvider(page, "Confirm " + name, linkedEmail);
      await expect(page.getByRole("status").filter({ hasText: name + " is linked" })).toBeVisible();
    }

    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Profile", exact: true }).click();
    await expect(page.getByRole("button", { name: "Use Microsoft photo", exact: true })).toBeVisible();

    const owner = await browser.newContext({ baseURL: site, viewport: page.viewportSize() });
    try {
      await ownerSession(owner.request);
      const admin = await owner.newPage();
      admin.setDefaultTimeout(20_000);
      admin.setDefaultNavigationTimeout(30_000);
      const row = await findUserRow(admin, uid);
      await expect(row).toHaveCount(1);
      await expect(row.getByText("Email & password", { exact: true })).toBeVisible();
      for (const [name, linkedEmail] of Object.entries(linkedEmails)) {
        await expect(row.getByText(name, { exact: true })).toBeVisible();
        await expect(row.getByText(linkedEmail, { exact: true })).toBeVisible();
      }
      const role = row.getByRole("combobox", { name: `Fleet VOR Hub access for ${email}`, exact: true });
      await expect(role).toHaveValue("No Access");
      await role.selectOption("View");
      await role.locator("xpath=ancestor::form").getByRole("button", { name: "Save access" }).click();
      await expect(row.getByRole("status").filter({ hasText: "View access saved." })).toBeVisible();
      expect(await admin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();

      for (const [name, linkedEmail] of Object.entries(linkedEmails)) {
        const signedOut = page.waitForResponse((response) =>
          response.url().endsWith("/auth/session") && response.request().method() === "DELETE", { timeout: 15_000 });
        await page.getByRole("button", { name: "Log Out", exact: true }).click();
        expect((await signedOut).status()).toBe(200);
        await page.getByRole("button", { name: "Continue with " + name, exact: true }).waitFor();
        await mockProvider(page, "Continue with " + name, linkedEmail);
        await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Login methods", exact: true }).click();
        await expect(page.getByText("Logged in with " + name, { exact: true })).toBeVisible();
        await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Available projects", exact: true }).click();
        await expect(page.getByText("View access", { exact: true })).toBeVisible();
        expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(200);
        expect((await page.request.get("/portfolio/workforce-intelligence/api/status")).status()).toBe(403);
      }
      await page.getByRole("button", { name: "Log Out", exact: true }).click();
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Log In with email", exact: true }).click();
      await expect(page.getByText("View access", { exact: true })).toBeVisible();
      expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(200);

      await role.selectOption("No Access");
      await role.locator("xpath=ancestor::form").getByRole("button", { name: "Save access" }).click();
      await expect(row.getByRole("status").filter({ hasText: "Access revoked." })).toBeVisible();
      expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(403);
      for (const [name, linkedEmail] of Object.entries(linkedEmails)) {
        await page.getByRole("button", { name: "Log Out", exact: true }).click();
        await page.getByRole("button", { name: "Continue with " + name, exact: true }).waitFor();
        await mockProvider(page, "Continue with " + name, linkedEmail);
        await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Login methods", exact: true }).click();
        await expect(page.getByText("Logged in with " + name, { exact: true })).toBeVisible();
        await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Available projects", exact: true }).click();
        expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(403);
      }
    } finally {
      await owner.close();
    }
  });

  for (const name of ["Google", "Microsoft", "GitHub", "Facebook"]) {
    test(`first ${name} sign-in remains logged in while awaiting project access`, async ({ page }) => {
      test.skip(!enabledProvider(name), "Provider controls are disabled until configured in this environment");
      await page.goto("/sign-in");
      await mockProvider(page, "Continue with " + name, name.toLowerCase() + "-" + randomBytes(6).toString("hex") + "@example.test");
      await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
      await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Login methods", exact: true }).click();
      await expect(page.getByText("Logged in with " + name, { exact: true })).toBeVisible();
      await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Available projects", exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: "No access has been assigned to your account." })).toBeVisible();
      await expect(page.getByRole("link", { name: /Open demo/ })).toHaveCount(0);
      expect((await page.request.get("/auth/session")).status()).toBe(200);
      expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(403);
    });
  }
});
