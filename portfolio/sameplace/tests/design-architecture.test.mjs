import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const src = fileURLToPath(new URL("../frontend/src/", import.meta.url));
const read = path => readFileSync(join(src, path), "utf8");
function walk(dir) {
  return readdirSync(join(src, dir), { withFileTypes: true }).flatMap(entry => {
    const path = `${dir}/${entry.name}`;
    return entry.isDirectory() ? walk(path) : entry.isFile() ? [path] : [];
  });
}
test("platform token declarations are confined to an explicitly scoped hub", () => {
  const css = read("design-system/hub.module.css");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*--hub-[\w-]+\s*:[^{}]*)\}/g)];
  assert.ok(rules.length >= 7);
  for (const [, selector] of rules) assert.match(selector, /\.hub\[data-social-hub\]/);
  const core = read("rooms/RoomCore.tsx");
  assert.match(core, /const hubActive=Boolean\(identity&&catalogue&&catalogue\.uid===uid&&!slug&&!token&&!room\)/);
  assert.match(core, /data-social-hub=\{hubActive\?"true":undefined\}/);
  assert.match(core, /data-reduced-effects=\{hubActive&&appearance\.reduced_effects\?/);
});
test("new platform primitives use semantic tokens and never global selectors", () => {
  const css = read("design-system/platform.module.css");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(/i);
  assert.doesNotMatch(css, /:global\b|@import\b|(?:^|[{}\n])\s*(?:html|body|:root)\b/m);
  assert.match(css, /var\(--hub-accent\)/);
  for (const path of walk("design-system")) {
    if (!path.endsWith(".css")) continue;
    assert.doesNotMatch(read(path), /:global\b|@import\b|(?:^|[{}\n])\s*(?:html|body|:root)\b/m, path);
  }
});
test("protected game renderers must not import the new platform materials", () => {
  for (const dir of ["activities/domino-ui", "activities/preferans-ui"]) {
    for (const path of walk(dir)) {
      if (!/\.(tsx?|css)$/.test(path)) continue;
      assert.doesNotMatch(read(path), /design-system\/(?:PlatformPrimitives|DesignGallery|platform\.module\.css)|data-hub-scheme|data-reduced-effects/, path);
    }
  }
});
test("account appearance has no polling and is written through the scoped transport", () => {
  const hook = read("design-system/useHubAppearance.ts");
  assert.doesNotMatch(hook, /setInterval\s*\(|setTimeout\s*\(|new WebSocket\s*\(|getUserMedia\s*\(/);
  assert.match(hook, /account_uid: uid/);
  assert.match(hook, /revision: current\.record\.revision/);
  assert.match(hook, /prefix \+ encodeURIComponent\(uid\)/);
  assert.match(read("room-transport.ts"), /"profile", "appearance", "friend"/);
});

test("palette popover changes are opt-in and protected room picker keeps its legacy branch", () => {
  const picker = read("design-system/Palette.tsx");
  const css = read("design-system/design.module.css");
  assert.match(picker, /data-platform-picker=\{hub\?"true":undefined\}/);
  const extra = css.split("/* Platform picker is anchored")[1];
  assert.ok(extra);
  for (const [, selector] of extra.matchAll(/([^{}]+)\{/g)) assert.match(selector, /\.palettePicker\[data-platform-picker=true\]/);
});
test("shared stylesheet paths have an explicit ownership classification", () => {
  const expected = new Map(Object.entries(JSON.parse(readFileSync(new URL("./design-css-inventory.json", import.meta.url), "utf8"))));
  const actual = walk("").map(p=>p.replace(/^\//, "")).filter(p=>p.endsWith(".css")).sort();
  for (const path of actual) {
    if (!expected.has(path)) assert.match(path, /^(?:activities\/[^/]+-ui\/|decor\/templates\/)/, `Classify new shared/platform stylesheet: ${path}`);
  }
  for (const path of expected.keys()) assert.ok(actual.includes(path), `Update inventory after stylesheet retirement: ${path}`);
  for (const [path, owner] of expected) {
    assert.ok(["platform", "shared-legacy", "room", "scene", "protected", "activity-owned", "notebook"].includes(owner), path);
    if (owner === "platform") assert.doesNotMatch(read(path), /:global\b|@import\b|(?:^|[{}\n])\s*(?:html|body|:root)\b/m, path);
    if (owner === "protected") assert.doesNotMatch(read(path), /--hub-|data-social-hub|data-hub-scheme|data-reduced-effects/, path);
  }
});
