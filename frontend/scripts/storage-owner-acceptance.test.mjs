import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptanceUrl, once, ready } from "./storage-owner-acceptance.mjs";

const site = "https://fixture.example";
const clock = () => 1_900_000_000_000;
function fixture({ state = "idle", result = "done", count = 1, url = acceptanceUrl(site), visible = true } = {}) {
  let clicks = 0;
  const page = {
    url: () => url,
    waitForURL: async target => { assert.equal(url, target); },
    getByTestId: id => ({
      waitFor: async () => { if (!visible) throw Error("Hidden"); },
      count: async () => count,
      isEnabled: async () => true,
      getAttribute: async () => state,
      click: async () => { assert.equal(id, "storage-synthetic-run"); clicks++; },
    }),
    locator: () => ({
      waitFor: async () => {},
      count: async () => 1,
      getAttribute: async () => result,
    }),
  };
  return { page, clicks: () => clicks };
}

test("check the exact prepared Owner page, click once, require success", async () => {
  const f = fixture();
  await ready(f.page, site, 5000);
  assert.equal(f.clicks(), 0);
  await once(f.page, site, clock() + 180_000, clock);
  assert.equal(f.clicks(), 1);
});

test("missing/ambiguous button or inactive/wrong page means no click", async () => {
  for (const options of [{ count: 2 }, { state: "waiting" }, { visible: false }, { url: site + "/sign-in" }]) {
    const f = fixture(options);
    await assert.rejects(once(f.page, site, clock() + 180_000, clock));
    assert.equal(f.clicks(), 0);
  }
  const f = fixture();
  await assert.rejects(once(f.page, site, clock() + 119_999, clock));
  assert.equal(f.clicks(), 0);
  for (const bad of ["http://fixture.example", site + "/foo", "https://user@fixture.example"])
    assert.throws(() => acceptanceUrl(bad));
});

test("after a missing or failed lifecycle result do not click again", async () => {
  for (const result of ["waiting", "failed", "running"]) {
    const f = fixture({ result });
    await assert.rejects(once(f.page, site, clock() + 180_000, clock));
    assert.equal(f.clicks(), 1);
  }
});
