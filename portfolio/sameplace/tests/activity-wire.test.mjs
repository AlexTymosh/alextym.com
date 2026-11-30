import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const here = new URL("./", import.meta.url);
const requireFromHost = createRequire(new URL("../../../frontend/package.json", import.meta.url));

test("activity wire types accept shared valid fixtures and reject structural invalid fixtures", () => {
  const fixture = JSON.parse(readFileSync(new URL("activity-wire.fixture.json", here), "utf8"));
  const out = mkdtempSync(join(tmpdir(), "sameplace-activity-wire-"));
  try {
    copyFileSync(fileURLToPath(new URL("../frontend/src/activities/wire.generated.ts", here)), join(out, "wire.ts"));
    const lines = [
      'import type { ActivityManifest, ActivityCommand, AuthorizedView } from "./wire";',
      `const manifest: ActivityManifest = ${JSON.stringify(fixture.manifest)};`,
      `const command: ActivityCommand = ${JSON.stringify(fixture.command)};`,
      `const view: AuthorizedView = ${JSON.stringify(fixture.view)};`,
      ...fixture.invalid_commands.flatMap((data, i) => [
        "// @ts-expect-error: fixture deliberately violates the shared structural contract",
        `const invalid${i}: ActivityCommand = ${JSON.stringify(data)};`,
      ]),
    ];
    writeFileSync(join(out, "fixture.ts"), lines.join("\n") + "\n");
    const tsc = process.env.SAMEPLACE_TEST_TSC || requireFromHost.resolve("typescript/bin/tsc");
    assert.doesNotThrow(() => execFileSync(process.execPath, [tsc, "--strict", "--noEmit", "--target", "ES2020", "--module", "commonjs", join(out, "fixture.ts")], { stdio: "inherit" }));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
