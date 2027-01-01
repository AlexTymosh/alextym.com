// Production React controls, translations and HTTP client with local simulated responses.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {buildMusicBrowserFixture} from "./music-browser-bundle.mjs";

const host = createRequire(new URL("../../../frontend/package.json", import.meta.url));
const {chromium, expect} = host("@playwright/test");
const bundle = await buildMusicBrowserFixture("captainsAdmin");
const origin = "http://127.0.0.1:8796";
const target = {activity_id: "a".repeat(32), epoch: "b".repeat(32)};
const stops = [], lookups = [], errors = [], prompts = [];
const browser = await chromium.launch({headless: true});
try {
  const page = await browser.newPage({serviceWorkers: "block"});
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => {
    prompts.push(dialog.message());
    return prompts.length === 1 ? dialog.dismiss() : dialog.accept();
  });
  await page.route("**/*", route => {
    const request = route.request(), url = request.url();
    if (url === origin + "/") return route.fulfill({contentType: "text/html; charset=utf-8",
      body: '<main id="root"></main><script src="/bundle.js"></script>'});
    if (url === origin + "/bundle.js") return route.fulfill({contentType: "application/javascript", body: bundle});
    if (request.method() === "POST" && url === origin + "/portfolio/sameplace/api/admin/captains_match") {
      lookups.push(request.postDataJSON());
      return route.fulfill({json: target});
    }
    if (request.method() === "POST" && url === origin + "/portfolio/sameplace/api/admin/captains_stop") {
      stops.push(request.postDataJSON());
      if (stops.length === 1) return route.abort();
      if (stops.length === 2) return route.fulfill({json: {stopped: true}});
      return route.fulfill({status: 409, json: {detail: "STALE_VERSION"}});
    }
    errors.push("Unexpected request");
    return route.abort();
  });
  await page.goto(origin);
  const slug = page.getByRole("textbox");
  const find = page.getByRole("button", {name: "Найти текущий матч"});
  const stop = page.getByRole("button", {name: "Остановить матч aaaaaaaa"});
  await expect(find).toBeDisabled();
  await slug.fill("friday");
  await find.click();
  await expect(stop).toBeVisible();
  await slug.fill("sunday");
  await expect(stop).toHaveCount(0);
  await find.click();
  await stop.click();
  assert.match(prompts[0], /aaaaaaaa.*sunday/);
  assert.equal(stops.length, 0);
  await stop.click();
  await expect(page.getByRole("alert")).toContainText("Повтори остановку");
  await stop.click();
  await expect(page.getByRole("status")).toContainText("Матч остановлен без результата");
  await expect(stop).toHaveCount(0);
  assert.match(stops[0].request_id, /^[a-f0-9-]{36}$/);
  assert.deepEqual(stops[0], {...target, slug: "sunday", request_id: stops[0].request_id});
  assert.deepEqual(stops[1], stops[0]);
  await find.click();
  await stop.click();
  await expect(page.getByRole("alert")).toContainText("Повтори поиск");
  await expect(stop).toHaveCount(0);
  assert.notEqual(stops[2].request_id, stops[0].request_id);
  assert.deepEqual(lookups, [{slug: "friday"}, {slug: "sunday"}, {slug: "sunday"}]);
  assert.deepEqual(errors, []);
  console.log("Captains admin browser check passed (simulated HTTP)");
} finally {
  await browser.close();
}
