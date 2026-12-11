import { expect, test } from "@playwright/test";
import { accessLanguage, accessMessage } from "../lib/portfolio-lab/access-language";
import russian from "../lib/portfolio-lab/access-messages.ru.json";

test("access locale defaults to Russian and permits only supported language codes", () => {
  for (const value of [undefined, null, "", "RU", "fr", false]) expect(accessLanguage(value)).toBe("ru");
  expect(accessLanguage("en")).toBe("en");
  expect(accessLanguage("ru")).toBe("ru");
  expect(accessMessage("en", "No Access")).toBe("No Access");
  expect(accessMessage("ru", "No Access")).not.toBe("No Access");
});

test("localized templates retain placeholders, and interpolation does not translate account data", () => {
  const placeholders = (text: string) => Array.from(text.matchAll(/\{\d+\}/g), item => item[0]).sort();
  for (const [key, value] of Object.entries(russian)) {
    expect(value.trim()).not.toBe("");
    expect(placeholders(value)).toEqual(placeholders(key));
  }
  const name = "Owner {1}";
  expect(accessMessage("en", "Open account {0}", name)).toBe("Open account Owner {1}");
  expect(accessMessage("ru", "Open account {0}", name)).toContain(name);
  expect(accessMessage("ru", "unrecognized-key")).toBe("unrecognized-key");
});

const site = "http://localhost:14300";
const project = "demo-portfolio-lab";
const enabled = process.env.LAB_EMULATOR_E2E === "true" && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === project && process.env.PLAYWRIGHT_BASE_URL === site;

test("Owner administration defaults to Russian, switches to English, and persists across reloads", async ({ page }) => {
  test.skip(!enabled, "Requires the isolated Firebase emulator environment");
  test.setTimeout(90_000);
  const login = await page.request.post(`http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${project}`, {
    data: { email: "lab-preview@example.test", password: "LocalLabPreview-123!", returnSecureToken: true },
  });
  expect(login.status()).toBe(200);
  const { idToken } = await login.json();
  expect((await page.request.post(site + "/auth/session", { headers: { Origin: site }, data: { idToken } })).status()).toBe(200);
  await page.goto("/settings/access");
  await expect(page.getByRole("heading", { name: russian["Users & Access"], exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "RU", exact: true })).toHaveAttribute("aria-pressed", "true");
  const search = page.getByRole("searchbox", { name: russian["Search accounts"] });
  await search.fill("synthetic search");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Users & Access", exact: true })).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Search accounts" })).toHaveValue("synthetic search");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Users & Access", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "RU", exact: true }).click();
  await page.getByRole("button", { name: russian.Projects, exact: true }).click();
  const projectPanel = page.getByRole("region", { name: russian["Project permissions overview"] });
  const projectSelect = projectPanel.getByRole("combobox", { name: russian.Project, exact: true });
  await projectSelect.selectOption("fleet_hub");
  await expect(projectSelect).toHaveValue("fleet_hub");
  await page.getByRole("button", { name: russian["Bulk access"], exact: true }).click();
  const bulk = page.getByRole("region", { name: russian["Bulk access"] });
  await bulk.getByRole("combobox", { name: russian["New role"], exact: true }).selectOption("Admin");
  await expect(bulk.getByRole("combobox", { name: russian["New role"], exact: true })).toHaveValue("Admin");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.getByRole("region", { name: "Bulk access" }).getByRole("combobox", { name: "New role", exact: true })).toHaveValue("Admin");
  await page.getByRole("button", { name: "RU", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: russian["Users & Access"], exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});
