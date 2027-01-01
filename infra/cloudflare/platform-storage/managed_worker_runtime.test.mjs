// Real local workerd + simulated R2 binding. No remote bindings or cloud account.
import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { SMOKE_CAPS, sign } from "./managed_protocol.mjs";

if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: webcrypto });
const version = "5.20261217.1";
const id = () => randomUUID().replaceAll("-", "");
const root = dirname(fileURLToPath(import.meta.url));
const host = "storage.synthetic.example";
const secret = "ab".repeat(32), bootstrap = "cd".repeat(32), owner = "ef".repeat(32);
const image = "UklGRjoAAABXRUJQVlA4IC4AAACQAQCdASoCAAIAAUAmJaACdLoAA5gA/vtV4/+lwf/S4P/pcH/pcH8bss4bpAAA";

const smokeVariants = { avatar: "UklGRroAAABXRUJQVlA4IK4AAABwEQCdASoAAQABPlEokkcjoqGhICgAcAoJaW7hd2Ee3AfgAAAYYRcnIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D3pAAO3//8lNf425av//4s7ulnXQAAAAAAAAAAA=", portrait: "UklGRjgAAABXRUJQVlA4ICwAAADwAQCdASoCAAIAAQAcJaACdLoB+AAFQIAAm//PTNeYP8nP/nYNiXa8AAAAAA==" };

test("managed native local SQLite and R2: private lifecycle and stop survive restart", {
  skip: process.env.PFS_RUN_MANAGED_LOCAL !== "1", timeout: 120_000,
}, async () => {
  const prefix = process.env.PFS_MINIFLARE_PREFIX, report = process.env.PFS_MANAGED_LOCAL_REPORT;
  assert.ok(prefix && isAbsolute(prefix) && report && isAbsolute(report));
  assert.equal(process.env.MINIFLARE_WORKERD_PATH, undefined);
  assert.equal(JSON.parse(await readFile(join(prefix, "node_modules/miniflare/package.json"), "utf8")).version, version);
  const { Miniflare, convertV4MiniflareOptions } = await import(pathToFileURL(createRequire(join(prefix, "package.json")).resolve("miniflare")).href);
  const persist = await mkdtemp(join(tmpdir(), "pfs-managed-local-"));
  const now = Date.now();
  let policy = { v: 3, actors: [owner, secret], epoch: id(), account_scope: "ab".repeat(32), observed_ms: now - 1000, expires_ms: now + 300_000,
    allocation: { r2_bytes: 500_000, r2_a: 20, r2_b: 20, calls: 100 },
    stop: { r2_bytes: 450_000, r2_a: 18, r2_b: 18, calls: 90 }, a_multiplier: 1, b_multiplier: 1 };
  const deployment = "managed_worker_entry.mjs";
  const fixture = "managed_worker_local_fixture.mjs";
  const template = await readFile(join(root, "wrangler.managed.example.toml"), "utf8");
  assert.match(template, /^main = "managed_worker_entry\.mjs"\r?$/m);
  assert.match(template, /^workers_dev = false\r?$/m);
  const namesFor = entry => [entry, "managed_worker.mjs", "managed_protocol.mjs"];
  let mf, mode;
  async function restart(next, entry = fixture) {
    if (mf) await mf.dispose();
    mf = undefined; mode = next;
    const names = namesFor(entry);
    const options = convertV4MiniflareOptions({
      name: "pfs-local-managed", modules: names.map(name => ({ type: "ESModule", path: join(root, name) })),
      modulesRoot: root, compatibilityDate: "2026-12-15", host: "127.0.0.1", port: 0,
      cf: false, telemetry: { enabled: false }, unsafeRegisterWorker: false,
      resourcePersistencePath: persist,
      durableObjects: { PFS_MANAGED_DO: { className: "ManagedStorageObject", useSQLite: true } },
      ...(mode === "serve" ? { r2Buckets: ["PFS_MEDIA"] } : {}),
      outboundService: () => { throw Error("External network forbidden"); },
      bindings: { PFS_MANAGED_MODE: mode, PFS_MANAGED_HOST: host, PFS_SITE_ORIGIN: "https://synthetic.example",
        PFS_ACCESS_AUD: "12".repeat(32),
        PFS_MANAGED_PLAN: JSON.stringify(policy),
        PFS_MANAGED_KEY: secret, ...(["bootstrap", "handoff"].includes(mode) ? { PFS_MANAGED_BOOTSTRAP_KEY: bootstrap } : {}) },
    });
    assert.equal(options.host, "127.0.0.1"); assert.equal(options.cf, false);
    assert.equal(options.enableDevRegistry, false); assert.equal(options.telemetry.enabled, false);
    assert.equal(options.resourcePersistencePath, persist); assert.equal(options.workers.length, 1);
    const [{ config, dev }] = options.workers;
    assert.equal(config.manifest.mainModule, names[0]);
    assert.deepEqual(Object.keys(config.manifest.modules).sort(), [...names].sort());
    assert.equal(config.exports.ManagedStorageObject.storage, "sqlite");
    assert.equal(config.env.PFS_MANAGED_DO.type, "durable-object");
    assert.equal(Boolean(config.env.PFS_MEDIA), mode === "serve");
    assert.equal(dev.unsafeRegisterWorker, false);
    assert.equal(dev.outboundService.type, "fetcher");
    console.info("[managed workerd] start " + entry + " / " + mode);
    mf = new Miniflare(options); await mf.ready;
    console.info("[managed workerd] ready " + mode);
  }
  async function send(message, nonce = id(), key = ["bootstrap", "handoff"].includes(mode) ? bootstrap : secret) {
    const body = new TextEncoder().encode(JSON.stringify({ epoch: policy.epoch, ...message }));
    const timestamp = String(Date.now()), signature = await sign(key, timestamp, nonce, body);
    if (message.action === "read") return mf.dispatchFetch("https://" + host + "/v3/delivery", {
      method: "POST", redirect: "manual", headers: { "content-type": "text/plain;charset=UTF-8", origin: "https://synthetic.example" },
      body: JSON.stringify({ body: new TextDecoder().decode(body), time: timestamp, nonce, signature }),
    });
    return mf.dispatchFetch("https://" + host + "/v3/service/managed", {
      method: "POST", redirect: "manual", headers: { "content-type": "application/json",
        "x-pfs-time": timestamp, "x-pfs-nonce": nonce, "x-pfs-signature": signature }, body,
    });
  }
  async function call(action, fields = {}, actor = owner) {
    const a = await send({ action: "admit", operation: action });
    if (a.status !== 200) return a;
    const { ticket } = await a.json();
    return send({ action, owner: actor, ticket, ...fields });
  }
  const asset = id();
  try {
    // Actual deploy entrypoint must fail closed in local workerd, which
    // has neither provider Access context nor geographical jurisdiction. Never claim either is verified.
    await restart("bootstrap", deployment);
    assert.equal((await send({ action: "bootstrap" })).status, 403);
    await restart("serve", deployment);
    // Public delivery does not depend on Access, but must still fail closed
    // when the provider cannot select the canonical EU namespace.
    assert.equal((await send({ action: "read", owner, ticket: id(), asset: id(), variant: "portrait" })).status, 403);
    await restart("probe");
    const probe = await mf.dispatchFetch("https://" + host + "/v3/service/probe");
    assert.equal(probe.status, 200);
    assert.deepEqual(await probe.json(), { authenticated: true, mode: "probe" });
    await restart("serve");
    assert.equal((await call("usage")).status, 403);
    await restart("bootstrap");
    assert.equal((await send({ action: "bootstrap" })).status, 200);
    assert.equal((await send({ action: "bootstrap" })).status, 403);
    await restart("serve");
    assert.equal((await call("upload", { asset, variants: { avatar: image, portrait: image } })).status, 201);
    await restart("serve");
    assert.equal((await call("read", { asset, variant: "portrait" }, secret)).status, 404);
    const memberAsset = id();
    assert.equal((await call("upload", { asset: memberAsset, variants: { avatar: image, portrait: image } }, secret)).status, 201);
    assert.equal((await call("read", { asset: memberAsset, variant: "portrait" }, secret)).status, 200);
    assert.equal((await call("delete", { asset: memberAsset }, secret)).status, 200);
    assert.equal((await call("usage", {}, secret)).status, 404);
    const read = await call("read", { asset, variant: "portrait" });
    assert.equal(read.status, 200);
    assert.equal(read.headers.get("access-control-allow-origin"), "https://synthetic.example");
    assert.equal(read.headers.has("access-control-allow-credentials"), false);
    assert.equal(Buffer.from(await read.arrayBuffer()).toString("base64"), image);
    assert.equal((await call("delete", { asset })).status, 200);
    await restart("serve");
    assert.equal((await call("read", { asset, variant: "portrait" })).status, 404);
    const usage = await call("usage");
    assert.equal(usage.status, 200);
    const counters = (await usage.json()).usage;
    assert.equal(counters.r2_a, 4); assert.equal(counters.r2_b, 2); assert.ok(counters.r2_bytes > 0);
    assert.equal((await call("stop")).status, 200);
    await restart("serve");
    assert.equal((await call("upload", { asset: id(), variants: { avatar: image, portrait: image } })).status, 429);
    // Same namespace persistence; fixed smoke object is distinct from
    // the stopped account object, and cannot be replenished by restart.
    const priorPolicy = policy;
    const smokeNow = Date.now();
    policy = { v: 4, actors: [owner], epoch: id(), account_scope: priorPolicy.account_scope,
      observed_ms: smokeNow - 1000, expires_ms: smokeNow + 15_000,
      allocation: { ...SMOKE_CAPS },
      stop: Object.fromEntries(Object.entries(SMOKE_CAPS).map(([k, n]) => [k, Math.floor(n * 90 / 100)])),
      a_multiplier: 4, b_multiplier: 4 };
    const diagnosticAsset = id();
    await restart("bootstrap");
    assert.equal((await send({ action: "bootstrap" })).status, 200);
    // No admission or R2 request occurred under v4. Wait for its immutable
    // deadline, then exercise the real synchronous SQLite KV list path.
    await new Promise(resolve => setTimeout(resolve, Math.max(0, policy.expires_ms - Date.now() + 20)));
    const recoveryNow = Date.now();
    policy = { ...policy, v: 5, epoch: id(), observed_ms: recoveryNow, expires_ms: recoveryNow + 15_000 };
    await restart("bootstrap");
    assert.equal((await send({ action: "bootstrap" })).status, 200);
    assert.equal((await send({ action: "bootstrap" })).status, 403);
    const handoff = { action: "handoff", review: policy.observed_ms, expiry: policy.expires_ms };
    await new Promise(resolve => setTimeout(resolve, Math.max(0, policy.expires_ms - Date.now() + 20)));
    const fresh = Date.now();
    policy = { ...policy, observed_ms: fresh, expires_ms: fresh + 15_000 };
    await restart("handoff");
    assert.equal((await send(handoff, id(), secret)).status, 403);
    assert.equal((await send({ action: "bootstrap" })).status, 403);
    assert.equal((await send(handoff)).status, 200);
    assert.equal((await send(handoff)).status, 403);
    const final = { action: "final-handoff", review: policy.observed_ms, expiry: policy.expires_ms };
    assert.equal((await send(final)).status, 403);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, policy.expires_ms - Date.now() + 20)));
    const finalNow = Date.now();
    policy = { ...policy, observed_ms: finalNow, expires_ms: finalNow + 300_000 };
    await restart("handoff");
    assert.equal((await send(final, id(), secret)).status, 403);
    assert.equal((await send(final)).status, 200);
    assert.equal((await send(final)).status, 403);
    await restart("serve");
    assert.equal((await send(handoff)).status, 403);
    assert.equal((await send(final)).status, 403);
    assert.equal((await call("upload", { asset: diagnosticAsset, variants: smokeVariants })).status, 201);
    assert.equal((await call("upload", { asset: id(), variants: smokeVariants })).status, 429);
    const portrait = await call("read", { asset: diagnosticAsset, variant: "portrait" });
    assert.equal(portrait.status, 200);
    assert.equal(Buffer.from(await portrait.arrayBuffer()).toString("base64"), smokeVariants.portrait);
    assert.equal((await call("read", { asset: diagnosticAsset, variant: "portrait" })).status, 429);
    assert.equal((await call("delete", { asset: diagnosticAsset })).status, 200);
    await restart("serve");
    const smokeUsage = await (await call("usage")).json();
    assert.equal(smokeUsage.stopped, true);
    assert.equal(smokeUsage.usage.r2_a, 8); assert.equal(smokeUsage.usage.r2_b, 4);
    assert.equal((await call("upload", { asset: id(), variants: smokeVariants })).status, 429);
    await restart("bootstrap");
    assert.equal((await send({ action: "bootstrap" })).status, 403);
    policy = priorPolicy;
    await restart("serve");
    assert.equal((await call("upload", { asset: id(), variants: { avatar: image, portrait: image } })).status, 429);
    await mf.dispose(); mf = undefined;
  } finally {
    try { if (mf) await mf.dispose(); } finally { await rm(persist, { recursive: true, force: true }); }
  }
  await writeFile(report, JSON.stringify({ version, lifecycle: true, authorization: true, durable_stop: true, provider_io_enabled: false, deployment_fails_closed: true, jurisdiction_verified: false, direct_delivery: true, cookie_free_delivery: true, account_isolation: true, synthetic_smoke: true, synthetic_stop: true, pristine_recovery: true, provider_access_verified: false }) + "\n", { flag: "wx" });
});
