import { randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

const emulator = "http://127.0.0.1:19099";
const site = "http://localhost:14300";
const project = "demo-portfolio-lab";
const enabled = process.env.LAB_EMULATOR_E2E === "true" && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === project && process.env.PLAYWRIGHT_BASE_URL === site;
const endpoint = "/auth/account-merge/preview";
const password = "Synthetic-preview-password-123!";

async function session(context: APIRequestContext, owner = false) {
  const email = owner ? "lab-preview@example.test" : `merge-preview-${randomBytes(8).toString("hex")}@example.test`;
  const response = await context.post(`${emulator}/identitytoolkit.googleapis.com/v1/accounts:${owner ? "signInWithPassword" : "signUp"}?key=${project}`, {
    data: { email, password: owner ? "LocalLabPreview-123!" : password, returnSecureToken: true },
  });
  expect(response.status()).toBe(200);
  const { idToken, localId } = await response.json();
  expect((await context.post(site + "/auth/session", { headers: { Origin: site }, data: { idToken } })).status()).toBe(200);
  return { uid: localId as string, token: idToken as string };
}

test("account merge preview is disabled when the Lab is disabled", async ({ request }) => {
  test.skip(process.env.PORTFOLIO_LAB_ENABLED === "true", "Enabled Lab acceptance uses the isolated emulator tests");
  expect((await request.post(endpoint, { data: {} })).status()).toBe(404);
});

test("two current proofs permit read-only preview; wrong proof, same UID and cross-origin fail", async ({ playwright }) => {
  test.skip(!enabled, "Requires the isolated Firebase emulator environment");
  test.setTimeout(90_000);
  const a = await playwright.request.newContext();
  const b = await playwright.request.newContext();
  const owner = await playwright.request.newContext();
  const anonymous = await playwright.request.newContext();
  try {
    const primary = await session(a), secondary = await session(b), pinned = await session(owner, true);
    const post = (context: APIRequestContext, path: string, data: object, origin = site) => context.post(site + path, { headers: { Origin: origin }, data });
    const proofs = { primaryToken: primary.token, secondaryToken: secondary.token };
    expect((await post(anonymous, endpoint, proofs)).status()).toBe(401);
    expect((await post(a, endpoint, proofs, "https://untrusted.example.test")).status()).toBe(403);
    expect((await post(a, endpoint, { ...proofs, secondaryToken: primary.token })).status()).toBe(403);
    expect((await post(b, endpoint, proofs)).status()).toBe(403);
    expect((await post(a, endpoint, { ...proofs, secondaryToken: "invalid" })).status()).toBe(401);
    expect((await post(a, endpoint, { ...proofs, targetUid: pinned.uid })).status()).toBe(400);
    expect((await post(owner, "/auth/access/grants", { uid: primary.uid, projectId: "fleet_hub", role: "View", revision: 0 })).status()).toBe(200);
    const expiresAt = Date.now() + 3600000;
    const input = { projectId: "fleet_hub", uids: [secondary.uid], role: "Admin", expiry: "until", expiresAt };
    const previewGrant = await post(owner, "/auth/access/bulk", { action: "preview", input });
    expect(previewGrant.status()).toBe(200);
    const { rows } = await previewGrant.json();
    expect((await post(owner, "/auth/access/bulk", { action: "apply", input, expected: rows.map((row: { before: unknown }) => row.before) })).status()).toBe(200);
    const scope = { uids: [primary.uid, secondary.uid], projectIds: ["fleet_hub"] };
    const before = await post(owner, "/auth/access/overview", scope);
    expect(before.status()).toBe(200);
    const response = await post(a, endpoint, proofs);
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    const data = await response.json();
    expect(data).toMatchObject({ mode: "preview_only", canApply: false, targetUid: primary.uid, sourceUid: secondary.uid });
    expect(data.projects).toEqual(expect.arrayContaining([expect.objectContaining({ projectId: "fleet_hub", windows: [{ role: "Admin", expiresAt }, { role: "View", expiresAt: null }] })]));
    expect(data.conflicts).toEqual(expect.arrayContaining([{ provider: "password", reason: "multiple_subjects" }]));
    const reversed = await post(a, endpoint, { primaryToken: primary.token, secondaryToken: pinned.token });
    expect(reversed.status()).toBe(200);
    expect(await reversed.json()).toMatchObject({ targetUid: pinned.uid, sourceUid: primary.uid, canApply: false });
    const after = await post(owner, "/auth/access/overview", scope);
    expect(after.status()).toBe(200);
    expect((await after.json()).cells).toEqual((await before.json()).cells);
    expect((await a.get(site + "/auth/session")).status()).toBe(200);
    expect((await b.get(site + "/auth/session")).status()).toBe(200);
  } finally { await Promise.all([a.dispose(), b.dispose(), owner.dispose(), anonymous.dispose()]); }
});
