import { expect, test } from "@playwright/test";

test("SamePlace public case study does not enable private routes or change the site language", async ({ page }) => {
  const privateRequests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/portfolio/sameplace/api/") || path.startsWith("/api/sameplace/")) privateRequests.push(path);
  });
  await page.goto("/portfolio");
  const language = await page.locator("html").getAttribute("lang");
  if (!language) throw new Error("Host language missing");
  const card = page.getByRole("article", { name: "SamePlace — Private Social Platform", exact: true });
  await expect(card).toBeVisible();
  await expect(card.getByRole("link", { name: "Open SamePlace — Private Social Platform demo" })).toHaveAttribute("href", "/portfolio/sameplace");
  await expect(card.getByRole("link", { name: /concept artwork/ })).toHaveAttribute("href", "/images/portfolio/sameplace-concept.png");
  await expect(card).toContainText("Shared music");
  await expect(card.getByRole("list", { name: /technologies/ })).toContainText("WebRTC");
  expect(privateRequests).toEqual([]);
  const response = await page.goto("/portfolio/sameplace");
  expect(response?.status()).toBe(404);
  await expect(page.locator("#sameplace-title")).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("lang", language);
  await page.goto("/portfolio");
  await expect(page.locator("html")).toHaveAttribute("lang", language);
});
