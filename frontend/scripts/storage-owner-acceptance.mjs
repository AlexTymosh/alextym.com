// Private operator only. Never read or export the user's login/session data.
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const buttonId = "storage-synthetic-run";
const stateId = "storage-synthetic-state";
const path = "/settings/storage";

export function acceptanceUrl(site) {
  const url = new URL(site);
  if (url.protocol !== "https:" || url.origin !== site || url.hostname === "localhost")
    throw Error("Invalid site");
  return site + path;
}

export async function ready(page, site, timeout) {
  const target = acceptanceUrl(site);
  await page.waitForURL(target, { timeout });
  const button = page.getByTestId(buttonId), status = page.getByTestId(stateId);
  await button.waitFor({ state: "visible", timeout });
  if (page.url() !== target || await button.count() !== 1 || await status.count() !== 1 ||
      !await button.isEnabled() || await status.getAttribute("data-state", { timeout }) !== "idle")
    throw Error("Owner diagnostic not ready");
}

export async function once(page, site, deadline, clock = Date.now) {
  const remaining = () => {
    const ms = deadline - clock();
    if (ms <= 0) throw Error("Diagnostic deadline elapsed");
    return ms;
  };
  if (remaining() < 120_000) throw Error("Insufficient diagnostic time");
  await ready(page, site, Math.min(remaining(), 5000));
  // One UI invocation, no retry, reload, or direct storage requests.
  await page.getByTestId(buttonId).click({ timeout: Math.min(remaining(), 5000) });
  const status = page.locator('[data-testid="storage-synthetic-state"]:is([data-state="done"],[data-state="waiting"],[data-state="failed"])');
  await status.waitFor({ state: "visible", timeout: remaining() });
  if (page.url() !== acceptanceUrl(site) || await status.count() !== 1 ||
      await status.getAttribute("data-state", { timeout: remaining() }) !== "done")
    throw Error("Synthetic lifecycle not verified");
}

async function main() {
  const site = process.argv[2];
  const target = acceptanceUrl(site);
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: false, ...(process.platform === "win32" ? { channel: "msedge" } : {}) });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(target, { waitUntil: "domcontentloaded", timeout: 30_000 });
    // The Owner signs in normally if necessary. No provider lease exists yet.
    await ready(page, site, 600_000);
    process.stdout.write("READY\n");
    // Keep the same authenticated page open. No storage polling.
    const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
    try {
      for await (const line of input) {
        if (line === "CHECK") {
          await ready(page, site, 5000);
          process.stdout.write("READY\n");
          continue;
        }
        const match = /^RUN ([0-9]{13})$/.exec(line);
        if (!match) throw Error("Invalid operator signal");
        const deadline = Number(match[1]);
        if (deadline > Date.now() + 1_800_000) throw Error("Invalid deadline");
        await once(page, site, deadline);
        process.stdout.write("DONE\n");
        return;
      }
      throw Error("Operator session closed");
    } finally { input.close(); }
  } finally { await browser.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => { process.stdout.write("FAILED\n"); process.exitCode = 1; });
