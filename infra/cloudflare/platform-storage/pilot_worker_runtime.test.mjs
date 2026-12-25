// Explicit local acceptance with a pinned official workerd / Miniflare.
// No cloud bindings, deployment, credentials, remote fetch or simulator registry.
import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID, webcrypto } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { signMessage } from "./admission.mjs";

const version = "5.20261217.1";
const secret = "ab".repeat(32);
const bootstrapKey = "cd".repeat(32);
const host = "platform-storage-admission-dev.synthetic-account.workers.dev";
const root = dirname(fileURLToPath(import.meta.url));
const entrypoint = "pilot_worker_entry.mjs";
const modules = [entrypoint, "pilot_worker.mjs", "admission.mjs"];
const nonce = () => randomUUID().replaceAll("-", "");
const hash = text => createHash("sha256").update(text).digest("hex");
if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: webcrypto });

test("local SQLite DO: single provision, parallel quota, replay and durable stop across restarts", {
  skip: process.env.PFS_RUN_LOCAL_DO !== "1",
  timeout: 120_000,
}, async () => {
  const prefix = process.env.PFS_MINIFLARE_PREFIX;
  const report = process.env.PFS_LOCAL_DO_REPORT;
  assert.ok(prefix && isAbsolute(prefix), "absolute isolated Miniflare prefix required");
  assert.ok(report && isAbsolute(report), "absolute acceptance report path required");
  assert.equal(
    JSON.parse(await readFile(join(prefix, "node_modules", "miniflare", "package.json"), "utf8")).version,
    version,
  );
  assert.equal(process.env.MINIFLARE_WORKERD_PATH, undefined, "no external workerd override");
  const requireFromPrefix = createRequire(join(prefix, "package.json"));
  const { Miniflare, convertV4MiniflareOptions } =
    await import(pathToFileURL(requireFromPrefix.resolve("miniflare")).href);
  assert.equal(typeof convertV4MiniflareOptions, "function", "pinned Miniflare v5 options converter");
  // The tested entrypoint must be the same one selected by the disabled
  // deployment review template, never a test-only substitute.
  const template = await readFile(join(root, "wrangler.pilot.example.toml"), "utf8");
  assert.match(template, /^main = "pilot_worker_entry\.mjs"\r?$/m);
  assert.match(template, /^class_name = "PilotAdmissionObject"\r?$/m);
  assert.match(template, /^new_sqlite_classes = \["PilotAdmissionObject"\]\r?$/m);
  assert.match(template, /^workers_dev = false\r?$/m);
  assert.match(template, /^preview_urls = false\r?$/m);
  assert.match(template, /^PFS_AUTHORITY_ENABLED = "false"\r?$/m);
  assert.match(template, /^PFS_PILOT_MODE = "off"\r?$/m);
  const persist = await mkdtemp(join(tmpdir(), "pfs-local-do-"));
  let scenarioPath = join(persist, "quota");
  const now = Date.now();
  const policy = ["pfs-policy-v1", "12345678123442349234123456789abc", "dev", 1, "day-fixture",
    now - 30_000, now + 600_000, 20, 10, 2, 2, 1, 1, 10, 2];
  const fingerprint = hash(JSON.stringify(policy));
  let mf;
  async function restart(mode) {
    if (mf) {
      await mf.dispose();
      mf = undefined;
    }
    await mkdir(scenarioPath, { recursive: true });
    // The pinned v5 constructor accepts a workers/config manifest, not the
    // flat v4 options. Its official converter must also receive explicit
    // modules: the modules:true conversion only emits the entry module.
    const options = convertV4MiniflareOptions({
      name: "pfs-local-authority",
      modules: modules.map(name => ({ type: "ESModule", path: join(root, name) })),
      modulesRoot: root,
      compatibilityDate: "2026-12-15",
      host: "127.0.0.1",
      port: 0,
      cf: false,
      telemetry: { enabled: false },
      unsafeRegisterWorker: false,
      resourcePersistencePath: scenarioPath,
      durableObjects: { PFS_AUTHORITY: { className: "PilotAdmissionObject", useSQLite: true } },
      outboundService: () => { throw Error("External network forbidden in local acceptance"); },
      bindings: {
        PFS_AUTHORITY_ENABLED: "true",
        PFS_PILOT_HOST: host,
        PFS_PILOT_MODE: mode,
        PFS_AUTHORITY_POLICY: JSON.stringify(policy),
        PFS_AUTHORITY_SECRET: secret,
        ...(mode === "bootstrap" ? { PFS_BOOTSTRAP_SECRET: bootstrapKey } : {}),
      },
    });
    // Check the conversion before starting the runtime. No fallback to a
    // default public registry, network service, legacy-KV store or missing module.
    assert.equal(options.host, "127.0.0.1");
    assert.equal(options.cf, false);
    assert.equal(options.enableDevRegistry, false);
    assert.equal(options.telemetry.enabled, false);
    assert.equal(options.resourcePersistencePath, scenarioPath);
    assert.equal(options.workers.length, 1);
    const [{ config, dev }] = options.workers;
    assert.equal(config.name, "pfs-local-authority");
    assert.equal(config.manifest.mainModule, entrypoint);
    assert.deepEqual(Object.keys(config.manifest.modules).sort(), [...modules].sort());
    assert.equal(config.env.PFS_AUTHORITY.type, "durable-object");
    assert.equal(config.env.PFS_AUTHORITY.worker, config.name);
    assert.equal(config.exports.PilotAdmissionObject.storage, "sqlite");
    assert.equal(dev.unsafeRegisterWorker, false);
    assert.equal(dev.outboundService.type, "fetcher");
    console.info(`[workerd] start ${basename(scenarioPath)} / ${mode}`);
    mf = new Miniflare(options);
    await mf.ready;
    console.info(`[workerd] ready ${basename(scenarioPath)} / ${mode}`);
  }
  const init = (key = bootstrapKey) => signMessage(key,
    ["pfs-bootstrap-v1", policy[1], fingerprint, nonce(), "initialize", Date.now()]);
  const permit = (emergency = false, action = "consume", id = nonce()) => signMessage(secret,
    ["pfs-admission-v1", policy[1], fingerprint, id, "request", action,
      action === "consume" ? 1 : 0, action === "consume" ? 1 : 0, emergency, Date.now()]);
  async function send(mode, message, origin = host) {
    const response = await mf.dispatchFetch("https://" + origin + "/v1/" + mode, {
      method: "POST", headers: { "content-type": "text/plain" }, body: message, redirect: "manual",
    });
    const body = await response.text();
    assert.ok([200, 403].includes(response.status), "unexpected local runtime status " + response.status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    if (response.status === 200) {
      const parts = body.split("\n");
      assert.equal(parts.length, 2);
      const [payload, signature] = parts;
      const key = mode === "bootstrap" ? bootstrapKey : secret;
      assert.equal(signature, createHmac("sha256", Buffer.from(key, "hex")).update(payload).digest("hex"));
      const request = JSON.parse(message.split("\n")[0]);
      const reply = JSON.parse(payload);
      assert.deepEqual(reply.slice(0, 4), request.slice(0, 4));
      assert.equal(reply[4], mode === "bootstrap" ? "initialized" : "response");
      assert.equal(reply[5], hash(message));
      if (mode === "admit") assert.equal(reply[6], "allow");
    } else {
      assert.equal(body, "Admission denied");
    }
    return response.status;
  }
  try {
    await restart("admit");
    assert.equal(await send("admit", await permit()), 403, "no automatic initialization");
    await restart("bootstrap");
    assert.equal(await send("bootstrap", await init(secret)), 403, "separate bootstrap key");
    assert.equal(await send("bootstrap", await init(), "invalid.example"), 403, "wrong origin");
    const two = await Promise.all([init(), init()]);
    const bootstrapResults = await Promise.all(two.map(m => send("bootstrap", m)));
    assert.deepEqual(bootstrapResults.sort(), [200, 403]);

    await restart("admit");
    const first = await Promise.all(Array.from({ length: 4 }, () => permit()));
    // Treat one returned allow as lost to its client. The authority may not
    // refund it; a retry with the same nonce must not obtain a second permit.
    assert.deepEqual(await Promise.all(first.map(m => send("admit", m))), [200, 200, 200, 200]);
    assert.equal(await send("admit", first[0]), 403);
    await restart("admit");
    // Fresh signature and time, same consumed nonce: tests persisted replay,
    // not merely expiration of the original signed request.
    const usedNonce = JSON.parse(first[0].split("\n")[0])[3];
    assert.equal(await send("admit", await permit(false, "consume", usedNonce)), 403);
    const rest = await Promise.all(Array.from({ length: 8 }, () => permit()));
    const results = await Promise.all(rest.map(m => send("admit", m)));
    assert.equal(results.filter(status => status === 200).length, 3, "ordinary hard stop survives recreation");
    assert.equal(await send("admit", await permit()), 403);
    assert.equal(await send("admit", await permit(true)), 200);
    await restart("admit");
    assert.equal(await send("admit", await permit(false, "active")), 403, "stop survived recreation");
    assert.equal(await send("admit", await permit(true)), 200);
    assert.equal(await send("admit", await permit(true)), 403);
    await restart("bootstrap");
    assert.equal(await send("bootstrap", await init()), 403, "no re-provision");

    // A second isolated synthetic SQLite directory demonstrates stop with
    // ordinary headroom still available (not just the exhausted-call denial).
    scenarioPath = join(persist, "early-stop");
    await restart("bootstrap");
    assert.equal(await send("bootstrap", await init()), 200);
    await restart("admit");
    assert.equal(await send("admit", await permit()), 200);
    assert.equal(await send("admit", await permit(true)), 200);
    await restart("admit");
    assert.equal(await send("admit", await permit()), 403, "durable stop despite unused ordinary quota");
    assert.equal(await send("admit", await permit(true)), 200);
    assert.equal(await send("admit", await permit(true)), 403);
    await mf.dispose();
    mf = undefined;
  } finally {
    try {
      if (mf) await mf.dispose();
    } finally {
      await rm(persist, { recursive: true, force: true });
    }
  }
  // Created only after real runtime assertions and successful local cleanup.
  await writeFile(report, JSON.stringify({
    version, scenarios: 2, quota_bootstrap: 1, quota_ordinary: 7, quota_emergency: 2,
    replay_denied_after_restart: true, stop_with_headroom_after_restart: true,
    rebootstrap_denied: true, provider_io_enabled: false,
  }) + "\n", { flag: "wx" });
});
