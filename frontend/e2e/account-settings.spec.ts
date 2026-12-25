import { randomBytes } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";

const site = "http://localhost:14300";
const emulator = "http://127.0.0.1:19099";
const project = "demo-portfolio-lab";
const password = "Demo123!";
const enabled = process.env.LAB_EMULATOR_E2E === "true" &&
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === project && process.env.PLAYWRIGHT_BASE_URL === site &&
  process.env.FIREBASE_PROJECT_ID === project &&
  process.env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:19099" &&
  process.env.FIRESTORE_EMULATOR_HOST === "127.0.0.1:18080" &&
  process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL === emulator;

async function register(page: Page) {
  const email = "account-" + randomBytes(8).toString("hex") + "@example.test";
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account with email", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  return email;
}

test.describe("Site account settings", () => {
  test.skip(!enabled, "Requires the isolated local Firebase emulators");
  test.setTimeout(90_000);

  test("settings aliases open login for guests and configured login methods for members", async ({ page }, info) => {
    for (const path of ["/setting", "/settings"]) {
      await page.goto(path);
      await expect(page).toHaveURL(site + "/sign-in");
      await expect(page.getByRole("heading", { name: "Log In", exact: true })).toBeVisible();
    }
    const githubEnabled = process.env.NEXT_PUBLIC_FIREBASE_GITHUB_ENABLED === "true";
    await expect(page.getByRole("button", { name: "Continue with GitHub", exact: true })).toHaveCount(githubEnabled ? 1 : 0);
    await register(page);
    await page.goto("/setting");
    await expect(page).toHaveURL(site + "/settings");
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Portfolio", exact: true }).click();
    const access = page.getByRole("complementary", { name: "Demo access" });
    await expect(access.getByRole("link", { name: "Log In", exact: true })).toHaveCount(0);
    await expect(access.getByRole("link", { name: "View your projects", exact: true })).toBeVisible();
    await access.screenshot({ path: info.outputPath("portfolio-authenticated.png") });
    await access.getByRole("link", { name: "View your projects", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Login methods", exact: true }).click();
    await expect(page.getByRole("button", { name: "Link GitHub", exact: true })).toHaveCount(githubEnabled ? 1 : 0);
  });

  test("old account URLs return 404 without a redirect", async ({ request }) => {
    for (const path of ["/lab", "/lab/login", "/lab/admin", "/lab/password/reset", "/lab/session", "/lab/session/link", "/lab/api/identity", "/lab/admin/grants", "/lab/password/reset/action"]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(404);
      expect(response.headers()).not.toHaveProperty("location");
    }
    for (const path of ["/lab/session", "/lab/session/link", "/lab/admin/grants", "/lab/password/reset/action"]) {
      const response = await request.post(path, { data: {}, maxRedirects: 0 });
      expect(response.status(), path).toBe(404);
      expect(response.headers()).not.toHaveProperty("location");
    }
  });

  test("profile, avatar, project grants and navigation stay bound to the signed-in user", async ({ page, playwright }, info) => {
    const email = await register(page);
    await expect(page.locator(".nav-account")).toContainText(email);
    await expect(page).toHaveURL(site + "/settings");
    await expect(page.getByRole("status")).toContainText("No access has been assigned");
    const tabs = page.getByRole("navigation", { name: "Settings sections" });
    // Storage administration is Owner-only, including direct navigation.
    await expect(tabs.getByRole("link", { name: "File storage", exact: true })).toHaveCount(0);
    await page.goto("/settings/storage");
    await expect(page.getByRole("heading", { name: "File storage", exact: true })).toHaveCount(0);
    await page.goto("/settings");

    await tabs.getByRole("link", { name: "Profile", exact: true }).click();
    await page.getByLabel("First name", { exact: true }).fill("Taylor");
    await page.getByLabel("Last name", { exact: true }).fill("Example");
    const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#ff3e00" } }).png().toBuffer();
    await page.getByLabel("Profile photo", { exact: true }).setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: png });
    await page.getByRole("button", { name: "Use photo", exact: true }).click();
    await page.getByRole("button", { name: "Save profile", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Profile saved.");
    await expect(page.locator(".nav-account")).toContainText("Taylor Example");
    const profile = await (await page.request.get("/auth/profile")).json();
    expect(profile.avatarUrl).toMatch(/^data:image\/webp;base64,/);
    expect(profile.email).toBe(email);
    expect(profile).not.toHaveProperty("password");
    await page.reload();
    await expect(page.getByLabel("First name", { exact: true })).toHaveValue("Taylor");
    await expect(page.getByLabel("Last name", { exact: true })).toHaveValue("Example");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath("settings-profile.png"), fullPage: true });

    const change = { firstName: "Updated", lastName: "Example", avatarSource: "none", revision: profile.revision };
    const concurrent = await Promise.all([0, 1].map(() => page.request.post("/auth/profile", {
      headers: { Origin: site }, data: change,
    })));
    expect(concurrent.map((response) => response.status()).sort()).toEqual([200, 409]);
    expect((await page.request.post("/auth/profile", {
      headers: { Origin: "https://untrusted.example.test" }, data: { ...change, revision: profile.revision + 1 },
    })).status()).toBe(403);
    expect((await page.request.post("/auth/profile", {
      headers: { Origin: site }, data: { ...change, revision: profile.revision + 1, avatarSource: "upload",
        avatarData: "data:image/png;base64," + Buffer.from("<svg onload='alert(1)'/>").toString("base64") },
    })).status()).toBe(400);
    expect((await page.request.get("/api/vor/bootstrap")).status()).toBe(403);
    expect((await page.request.get("/portfolio/workforce-intelligence/api/status")).status()).toBe(403);

    const guest = await playwright.request.newContext({ baseURL: site });
    try {
      expect((await guest.get("/auth/profile")).status()).toBe(401);
      expect((await guest.post("/auth/profile", { headers: { Origin: site }, data: change })).status()).toBe(401);
      const publicCatalogue = await guest.get("/portfolio");
      expect(publicCatalogue.status()).toBe(200);
      expect(await publicCatalogue.text()).toContain("Fleet VOR Hub");
    } finally { await guest.dispose(); }

    await page.getByRole("button", { name: "Log Out", exact: true }).click();
    await expect(page).toHaveURL(site + "/sign-in");
    await register(page);
    const other = await (await page.request.get("/auth/profile")).json();
    expect(other.firstName).toBe("");
    expect(other.displayName).toBe(other.email);
    expect(other.avatarUrl).toBeNull();
    expect(other.email).not.toBe(email);
  });

  test("profile CAS preserves unrelated and server-owned storage fields in the local emulator", async ({ page }) => {
    const email = await register(page);
    // All endpoints are fixed local demo emulators; never use a deployed project.
    const login = await page.request.post(emulator + "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + project, {
      data: { email, password, returnSecureToken: true },
    });
    expect(login.ok()).toBeTruthy();
    const { localId: uid } = await login.json();
    expect(typeof uid).toBe("string");
    const document = "http://127.0.0.1:18080/v1/projects/" + project +
      "/databases/(default)/documents/portfolio_lab_profiles/" + encodeURIComponent(uid);
    const adminHeaders = { Authorization: "Bearer owner" }; // Firestore emulator only.
    const before = await (await page.request.get("/auth/profile")).json();
    const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#447799" } }).png().toBuffer();
    const save = await page.request.post("/auth/profile", {
      headers: { Origin: site },
      data: { firstName: "Before", lastName: "Example", avatarSource: "upload", revision: before.revision,
        avatarData: "data:image/png;base64," + image.toString("base64") },
    });
    expect(save.status()).toBe(200);
    const { revision } = await save.json();
    const link = { mapValue: { fields: {
      asset_id: { stringValue: "1234567812344abc8abc123456789abc" },
      revision: { integerValue: String(revision) },
    } } };
    const unrelated = { stringValue: "server-owned fixture" };
    const seeded = await page.request.patch(document + "?updateMask.fieldPaths=avatar_storage&updateMask.fieldPaths=storage_fixture_field", {
      headers: adminHeaders, data: { fields: { avatar_storage: link, storage_fixture_field: unrelated } },
    });
    expect(seeded.ok()).toBeTruthy();
    const change = { firstName: "After", lastName: "Example", avatarSource: "upload", revision };
    const contenders = await Promise.all(["After A", "After B"].map(firstName => page.request.post("/auth/profile", {
      headers: { Origin: site }, data: { ...change, firstName, avatar_storage: { asset_id: "forged" } },
    })));
    expect(contenders.map(response => response.status()).sort()).toEqual([200, 409]);
    const after = await (await page.request.get("/auth/profile")).json();
    expect(after.firstName).toBe(contenders[0].status() === 200 ? "After A" : "After B");
    expect(after.revision).toBe(revision + 1);
    expect(after.avatarUrl).toMatch(/^data:image\/webp;base64,/);
    expect(after).not.toHaveProperty("avatar_storage");
    const read = await page.request.get(document, { headers: adminHeaders });
    expect(read.ok()).toBeTruthy();
    expect((await read.json()).fields).toMatchObject({ avatar_storage: link, storage_fixture_field: unrelated });
    expect((await page.request.post("/auth/profile", { headers: { Origin: site }, data: change })).status()).toBe(409);
    // A stored pointer cannot justify keeping a missing legacy image.
    const damaged = await page.request.patch(document + "?updateMask.fieldPaths=avatar_data_url", {
      headers: adminHeaders, data: { fields: { avatar_data_url: { nullValue: null } } },
    });
    expect(damaged.ok()).toBeTruthy();
    expect((await page.request.post("/auth/profile", {
      headers: { Origin: site }, data: { ...change, revision: after.revision },
    })).status()).toBe(400);
    const intact = await page.request.get(document, { headers: adminHeaders });
    expect(intact.ok()).toBeTruthy();
    expect((await intact.json()).fields).toMatchObject({
      avatar_storage: link, storage_fixture_field: unrelated, revision: { integerValue: String(after.revision) },
    });
    expect((await page.request.post("/auth/profile", {
      headers: { Origin: site }, data: { ...change, avatarSource: "none", revision: after.revision },
    })).status()).toBe(200);
    const removed = await page.request.get(document, { headers: adminHeaders });
    expect(removed.ok()).toBeTruthy();
    const fields = (await removed.json()).fields;
    expect(fields).not.toHaveProperty("avatar_storage");
    expect(fields.storage_fixture_field).toEqual(unrelated);
  });

  test("photo selection reveals the crop or a specific error even with unreliable file types", async ({ page }) => {
    await register(page);
    await page.goto("/settings/profile");
    const input = page.getByLabel("Profile photo", { exact: true });
    const editor = page.getByRole("heading", { name: "Adjust your photo" });
    const alert = page.locator("form [role=alert]");
    const use = page.getByRole("button", { name: "Use photo", exact: true });
    const save = page.getByRole("button", { name: "Save profile", exact: true });
    const photo = sharp({ create: { width: 1122, height: 1402, channels: 3, background: "#4499aa" } });
    const buffer = await photo.clone().webp().toBuffer();
    const file = { name: "\u0444\u043e\u0442\u043e.webp", mimeType: "application/octet-stream", buffer };
    let writes = 0;
    page.on("request", request => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/auth/profile") writes++;
    });
    await expect(input).toBeEnabled();
    await input.setInputFiles(file);
    await expect(editor).toBeInViewport();
    await expect(use).toBeEnabled();
    await expect(page.locator(".nav-account")).toBeVisible();
    await expect.poll(() => editor.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return document.elementFromPoint(rect.x + 5, rect.y + 5) === element;
    })).toBe(true);
    await expect(page.getByRole("img", { name: "Avatar crop preview" })).toBeInViewport();
    await expect(save).toBeDisabled();
    await input.setInputFiles({ ...file, mimeType: "image/webp", buffer: Buffer.from("invalid") });
    await expect(editor).toHaveCount(0);
    await expect(alert).toContainText("PNG, JPEG or WebP");
    await expect(alert).toBeInViewport();
    await input.evaluate(element => {
      const field = element as HTMLInputElement;
      const selection = new DataTransfer();
      selection.items.add(new File([new Uint8Array(20_000_001)], "oversize.jpg", { type: "image/jpeg" }));
      field.files = selection.files;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(alert).toContainText("exceeds 20 MB");
    await expect(alert).toBeInViewport();
    await input.setInputFiles({ ...file, buffer: buffer.subarray(0, 12) });
    await expect(alert).toContainText("could not be opened");
    await expect(alert).toBeInViewport();
    await expect(editor).toHaveCount(0);
    await input.setInputFiles({ name: "photo.jpg", mimeType: "image/pjpeg", buffer: await photo.clone().jpeg().toBuffer() });
    await expect(use).toBeEnabled();
    await page.getByRole("button", { name: "Cancel crop" }).click();
    await input.setInputFiles(file);
    await expect(alert).toHaveCount(0);
    await use.click();
    await expect(save).toBeEnabled();
    expect(writes).toBe(0);
    await save.click();
    await expect(page.locator("form").getByRole("status")).toHaveText("Profile saved.");
    expect(writes).toBe(1);
    await page.reload();
    await expect(page.locator("form img")).toHaveAttribute("src", /^data:image\/webp;base64,/);
  });

  test("large photos open in either orientation and only the applied crop reaches the API", async ({ page }) => {
    await register(page);
    await page.goto("/settings/profile");
    const input = page.getByLabel("Profile photo", { exact: true });
    const use = page.getByRole("button", { name: "Use photo", exact: true });
    await expect(input).toBeEnabled();
    for (const [width, height] of [[800, 1200], [1200, 800]]) {
      const png = await sharp({ create: { width, height, channels: 3, background: "#266166" } })
        .png({ compressionLevel: 0 }).toBuffer();
      expect(png.length).toBeGreaterThan(2_000_000);
      await input.setInputFiles({ name: "large.png", mimeType: "image/png", buffer: png });
      await expect(use).toBeEnabled();
      await page.getByRole("button", { name: "Cancel crop" }).click();
    }

    // The JPEG is small on disk but has more than 16 million pixels.
    const portrait = await sharp(Buffer.from('<svg width="4000" height="6000">' +
      '<rect width="4000" height="6000" fill="green"/><rect width="4000" height="1500" fill="red"/>' +
      '<rect y="4500" width="4000" height="1500" fill="blue"/></svg>')).jpeg().toBuffer();
    await input.setInputFiles({ name: "portrait.jpg", mimeType: "image/jpeg", buffer: portrait });
    const vertical = page.getByRole("slider", { name: "Vertical position" });
    const pixel = (y: number) => page.locator("form canvas").evaluate((canvas, row) =>
      Array.from((canvas as HTMLCanvasElement).getContext("2d")!.getImageData(160, row, 1, 1).data), y);
    await vertical.press("Home");
    await expect.poll(async () => (await pixel(40))[0]).toBeGreaterThan(220);
    await vertical.press("End");
    await expect.poll(async () => (await pixel(280))[2]).toBeGreaterThan(220);
    await page.getByRole("button", { name: "Fit whole photo" }).click();
    await use.click();
    const request = page.waitForRequest(r => r.method() === "POST" && new URL(r.url()).pathname === "/auth/profile");
    await page.getByRole("button", { name: "Save profile" }).click();
    const body = (await request).postDataJSON();
    const payload = Buffer.from(body.avatarData.split(",")[1], "base64");
    expect(await sharp(payload).metadata()).toMatchObject({ format: "png", width: 320, height: 320 });
    await expect(page.locator("form").getByRole("status")).toHaveText("Profile saved.");
    const profile = await (await page.request.get("/auth/profile")).json();
    const saved = Buffer.from(profile.avatarUrl.split(",")[1], "base64");
    expect(await sharp(saved).metadata()).toMatchObject({ format: "webp", width: 256, height: 256 });
    const { info } = await sharp(saved).trim({ background: "#00000000" }).toBuffer({ resolveWithObject: true });
    expect(info.height / info.width).toBeCloseTo(1.5, 1);
  });

  test("portrait photo with a camera rotation is upright in the preview", async ({ page }) => {
    await register(page);
    await page.goto("/settings/profile");
    const file = await sharp(Buffer.from('<svg width="1200" height="600">' +
      '<rect width="600" height="600" fill="red"/><rect x="600" width="600" height="600" fill="blue"/></svg>'))
      .withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const input = page.getByLabel("Profile photo", { exact: true });
    await expect(input).toBeEnabled();
    await input.setInputFiles({ name: "phone.jpg", mimeType: "image/jpeg", buffer: file });
    await page.getByRole("button", { name: "Fit whole photo" }).click();
    await expect.poll(() => page.locator("form canvas").evaluate(canvas => {
      const context = (canvas as HTMLCanvasElement).getContext("2d")!;
      return context.getImageData(160, 70, 1, 1).data[0] > 220 &&
        context.getImageData(160, 250, 1, 1).data[2] > 220 &&
        context.getImageData(50, 160, 1, 1).data[3] === 0;
    })).toBe(true);
  });

  test("avatar cropping preserves proportions, respects framing and can be cancelled", async ({ page }, info) => {
    await register(page);
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Profile", exact: true }).click();
    const png = await sharp({ create: { width: 600, height: 200, channels: 3, background: "#0000ff" } }).composite([
      { input: Buffer.from('<svg width="600" height="200"><rect x="200" width="200" height="200" fill="red"/><rect x="400" width="200" height="200" fill="#00aa00"/><circle cx="500" cy="100" r="50" fill="white"/></svg>') },
    ]).png().toBuffer();
    const file = { name: "landscape.png", mimeType: "image/png", buffer: png };
    await page.getByLabel("Profile photo", { exact: true }).setInputFiles(file);
    await expect(page.getByRole("button", { name: "Save profile", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Cancel crop", exact: true }).click();
    expect((await (await page.request.get("/auth/profile")).json()).avatarUrl).toBeNull();
    await page.getByLabel("Profile photo", { exact: true }).setInputFiles(file);
    const zoom = page.getByRole("slider", { name: "Photo zoom", exact: true });
    await zoom.focus(); await zoom.press("End"); await expect(zoom).toHaveValue("4");
    await zoom.press("Home"); await expect(zoom).toHaveValue("1");
    const horizontal = page.getByRole("slider", { name: "Horizontal position", exact: true });
    const previewImage = page.getByRole("img", { name: "Avatar crop preview", exact: true });
    await previewImage.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
    const preview = await previewImage.boundingBox();
    const point = { x: preview!.x + preview!.width / 2, y: preview!.y + preview!.height / 2 };
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, point)).toBe("CANVAS");
    if (info.project.name === "mobile-chrome") {
      const touch = await page.context().newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...point, x: point.x - 40 }] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await touch.detach();
    } else {
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      await page.mouse.move(point.x - 40, point.y, { steps: 4 });
      await page.mouse.up();
    }
    await expect.poll(async () => Number(await horizontal.inputValue())).toBeGreaterThan(50);
    await horizontal.focus(); await horizontal.press("End");
    await expect(horizontal).toHaveValue("100");
    await expect(page.getByRole("button", { name: "Use photo", exact: true })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await page.screenshot({ path: info.outputPath("avatar-cropper.png"), fullPage: true });
    await page.getByRole("button", { name: "Use photo", exact: true }).click();
    await page.getByRole("button", { name: "Save profile", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Profile saved.");
    const cropped = (await (await page.request.get("/auth/profile")).json()).avatarUrl;
    const { data, info: pixels } = await sharp(Buffer.from(cropped.split(",")[1], "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([pixels.width, pixels.height]).toEqual([256, 256]);
    const color = (x: number, y: number) => Array.from(data.subarray((y * pixels.width + x) * 4, (y * pixels.width + x) * 4 + 3));
    expect(color(16, 128)[1]).toBeGreaterThan(120);
    expect(color(16, 128)[0]).toBeLessThan(30);
    const white = (x: number, y: number) => color(x, y).every((channel) => channel > 220);
    const across = Array.from({ length: 256 }, (_, x) => white(x, 128)).filter(Boolean).length;
    const down = Array.from({ length: 256 }, (_, y) => white(128, y)).filter(Boolean).length;
    expect(across).toBeGreaterThan(120);
    expect(Math.abs(across - down)).toBeLessThanOrEqual(3);

    await page.getByRole("button", { name: "Adjust crop", exact: true }).click();
    await page.getByRole("button", { name: "Fit whole photo", exact: true }).click();
    await expect(page.getByRole("slider", { name: "Photo zoom", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Use photo", exact: true }).click();
    await page.getByRole("button", { name: "Save profile", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Profile saved.");
    const fitted = (await (await page.request.get("/auth/profile")).json()).avatarUrl;
    // Inspect the encoded result after trimming transparent margins.
    const fittedBounds = await sharp(Buffer.from(fitted.split(",")[1], "base64"))
      .trim({ background: "#00000000" }).toBuffer({ resolveWithObject: true });
    expect(fittedBounds.info.width / fittedBounds.info.height).toBeGreaterThan(2.9);
    expect(fittedBounds.info.width / fittedBounds.info.height).toBeLessThan(3.1);
  });

  test("Firebase reset links show the brand, confirm passwords and reject reuse", async ({ page }) => {
    const replacementPassword = "Reset12!";
    const email = await register(page);
    await page.getByRole("button", { name: "Log Out", exact: true }).click();
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByRole("button", { name: "Password help", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Check your inbox");
    const codes = await (await page.request.get(emulator + "/emulator/v1/projects/" + project + "/oobCodes")).json();
    const code = codes.oobCodes.filter((entry: { email: string; requestType: string }) =>
      entry.email === email && entry.requestType === "PASSWORD_RESET").at(-1).oobCode;
    const link = "/auth/action?mode=resetPassword&oobCode=" + encodeURIComponent(code);
    await page.goto(link);
    await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
    await expect(page.locator('img[src*="icon.png"]')).toBeVisible();
    await expect(page).toHaveURL(site + "/auth/action");
    await page.getByLabel("New password", { exact: true }).fill(replacementPassword);
    await page.getByLabel("Confirm password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Set password", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("do not match");
    await page.getByLabel("Confirm password", { exact: true }).fill(replacementPassword);
    await page.getByRole("button", { name: "Show password", exact: true }).first().click();
    await expect(page.getByLabel("New password", { exact: true })).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password", exact: true }).click();
    await page.getByRole("button", { name: "Set password", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Password updated", exact: true })).toBeVisible();
    await page.goto(link);
    await expect(page.getByRole("status")).toContainText("already been used");
    const old = await page.request.post(emulator + "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + project, {
      data: { email, password, returnSecureToken: true },
    });
    expect(old.ok()).toBeFalsy();
    await page.goto("/sign-in");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(replacementPassword);
    await page.getByRole("button", { name: "Log In with email", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  });
});
