import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import { test } from "node:test";
import worker, { ManagedController, ManagedObjectAdapter } from "./managed_worker.mjs";
import { NAME, SMOKE_NAME, SMOKE_CAPS, objectName, policy, sign } from "./managed_protocol.mjs";
if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: webcrypto });

const id = () => randomUUID().replaceAll("-", "");
const fixture = "UklGRjoAAABXRUJQVlA4IC4AAACQAQCdASoCAAIAAUAmJaACdLoAA5gA/vtV4/+lwf/S4P/pcH/pcH8bss4bpAAA";
const variants = { avatar: fixture, portrait: fixture };
const owner = "ab".repeat(32);
const other = "cd".repeat(32);
const host = "storage.synthetic.example";
export const samplePolicy = () => {
  const now = Date.now();
  return {
    v: 3, actors: [owner, other], epoch: id(), account_scope: "ef".repeat(32), observed_ms: now - 1000,
    expires_ms: now + 300_000, allocation: { r2_bytes: 500_000, r2_a: 3, r2_b: 2, calls: 100 },
    stop: { r2_bytes: 450_000, r2_a: 2, r2_b: 1, calls: 90 }, a_multiplier: 1, b_multiplier: 1,
  };
};
class Storage {
  data = new Map();
  syncs = 0;
  kv = { get: k => structuredClone(this.data.get(k)), put: (k, v) => this.data.set(k, structuredClone(v)),
    list: ({ limit }) => [...this.data.entries()].slice(0, limit).map(([k, v]) => [k, structuredClone(v)]) };
  transactionSync(fn) {
    const backup = structuredClone(this.data);
    try { return fn(); } catch (err) { this.data = backup; throw err; }
  }
  async sync() { this.syncs++; }
}
class Bucket {
  data = new Map();
  attempts = [];
  fail = false;
  constructor(storage) { this.storage = storage; }
  async put(k, bytes, options) {
    assert.ok(this.storage.syncs > 0);
    assert.ok(this.storage.data.get("state").usage.r2_a >= 2);
    this.attempts.push("put");
    if (this.fail) throw Error("Lost provider response");
    if (this.data.has(k)) return null;
    assert.equal(options.onlyIf.get("if-none-match"), "*");
    this.data.set(k, { bytes, ...options });
    return { size: bytes.length };
  }
  async get(k) {
    this.attempts.push("get");
    const value = this.data.get(k);
    return value && { size: value.bytes.length, body: new Response(value.bytes).body,
      customMetadata: value.customMetadata, httpMetadata: value.httpMetadata };
  }
  async delete(k) { this.attempts.push("delete"); this.data.delete(k); }
}
function harness(p = samplePolicy()) {
  const storage = new Storage(), bucket = new Bucket(storage);
  const invoke = (msg, nonce = id()) => new ManagedController(storage, bucket).execute({
    p, nonce, now: Date.now(), msg: { epoch: p.epoch, ...msg },
  });
  async function call(action, fields = {}, actor = owner) {
    const a = await invoke({ action: "admit", operation: action });
    if (a.status !== 200) return a;
    const { ticket } = await a.json();
    return invoke({ action, ticket, owner: actor, ...fields });
  }
  return { p, storage, bucket, invoke, call };
}
test("managed policy rejects inflated or forged hard stop", () => {
  const p = samplePolicy();
  assert.deepEqual(policy({ PFS_MANAGED_PLAN: JSON.stringify(p) }), p);
  p.stop.r2_a++;
  assert.throws(() => policy({ PFS_MANAGED_PLAN: JSON.stringify(p) }));
});
test("no virgin auto-provision; bootstrap exactly once; no provider requests", async () => {
  const h = harness();
  assert.equal((await h.call("upload", { asset: id(), variants })).status, 403);
  assert.equal((await h.invoke({ action: "bootstrap" })).status, 200);
  assert.equal((await h.invoke({ action: "bootstrap" })).status, 403);
  assert.equal(h.bucket.attempts.length, 0);
});
test("strict budget and durable stop survive adapter recreation; emergency within 90", async () => {
  const h = harness(), asset = id();
  await h.invoke({ action: "bootstrap" });
  assert.equal((await h.call("upload", { asset, variants })).status, 201);
  assert.deepEqual(h.bucket.attempts, ["put", "put"]);
  assert.equal(h.storage.data.get("state").usage.r2_a, 2);
  assert.equal((await h.call("upload", { asset: id(), variants })).status, 429);
  assert.equal((await h.call("stop")).status, 200);
  const usage = await h.call("usage");
  assert.equal(usage.status, 200);
  assert.equal((await usage.json()).stopped, true);
  assert.equal((await h.call("stop")).status, 429);
  assert.deepEqual(h.bucket.attempts, ["put", "put"]);
});
function roomy() {
  const p = samplePolicy();
  p.allocation.r2_a = 20; p.stop.r2_a = 18;
  p.allocation.r2_b = 20; p.stop.r2_b = 18;
  return p;
}
test("private lifecycle, ownership, duplicate upload and ticket replay", async () => {
  const h = harness(roomy()), asset = id(), nonce = id();
  await h.invoke({ action: "bootstrap" });
  const a = await h.invoke({ action: "admit", operation: "upload" }, nonce);
  assert.equal(a.status, 200);
  assert.equal((await h.invoke({ action: "admit", operation: "upload" }, nonce)).status, 403);
  const upload = { action: "upload", ticket: nonce, owner, asset, variants };
  assert.equal((await h.invoke(upload)).status, 201);
  assert.equal((await h.invoke(upload)).status, 403);
  assert.equal((await h.call("upload", { asset, variants })).status, 409);
  assert.equal((await h.call("read", { asset, variant: "portrait" }, other)).status, 404);
  assert.equal(h.bucket.attempts.length, 2);
  const read = await h.call("read", { asset, variant: "portrait" });
  assert.equal(read.status, 200);
  assert.equal(Buffer.from(await read.arrayBuffer()).toString("base64"), fixture);
  const reserved = h.storage.data.get("state").usage.r2_bytes;
  assert.equal((await h.call("delete", { asset })).status, 200);
  assert.equal((await h.call("read", { asset, variant: "portrait" })).status, 404);
  assert.equal(h.storage.data.get("state").usage.r2_bytes, reserved);
  assert.equal(h.bucket.data.size, 0);
  assert.deepEqual(h.bucket.attempts, ["put", "put", "get", "delete", "delete"]);
});
test("ambiguous PUT burns full reservation and stops; no repeated call", async () => {
  const h = harness(roomy()), asset = id();
  await h.invoke({ action: "bootstrap" });
  h.bucket.fail = true;
  assert.equal((await h.call("upload", { asset, variants })).status, 503);
  assert.equal(h.storage.data.get("asset:" + asset).state, "uncertain");
  assert.equal(h.storage.data.get("state").usage.r2_a, 2);
  assert.equal((await h.call("upload", { asset, variants })).status, 429);
  assert.deepEqual(h.bucket.attempts, ["put"]);
});
test("forged ingress never creates DO stub", async () => {
  const p = roomy();
  let calls = 0;
  const env = { PFS_MANAGED_HOST: host, PFS_SITE_ORIGIN: "https://synthetic.example", PFS_MANAGED_MODE: "serve", PFS_MANAGED_PLAN: JSON.stringify(p),
    PFS_MANAGED_KEY: "aa".repeat(32), PFS_MANAGED_DO: { jurisdiction() { calls++; throw Error("Unexpected"); } } };
  const body = new TextEncoder().encode(JSON.stringify({ epoch: p.epoch, action: "admit", operation: "upload" }));
  const nonce = id(), timestamp = String(Date.now());
  const sig = await sign("bb".repeat(32), timestamp, nonce, body);
  const response = await worker.fetch(new Request("https://" + host + "/v3/service/managed", { method: "POST",
    headers: { "content-type": "application/json", "x-pfs-time": timestamp, "x-pfs-nonce": nonce, "x-pfs-signature": sig }, body }), env);
  assert.equal(response.status, 403); assert.equal(calls, 0);
});
test("88 ordinary plus two emergency tickets: no 91st admission", async () => {
  const h = harness(roomy());
  await h.invoke({ action: "bootstrap" });
  for (let i = 0; i < 88; i++) assert.equal((await h.invoke({ action: "admit", operation: "status" })).status, 200);
  assert.equal((await h.invoke({ action: "admit", operation: "status" })).status, 429);
  for (let i = 0; i < 2; i++) assert.equal((await h.invoke({ action: "admit", operation: "stop" })).status, 200);
  assert.equal((await h.invoke({ action: "admit", operation: "stop" })).status, 429);
  assert.equal(h.storage.data.get("state").usage.calls + h.storage.data.get("state").emergency, 90);
});
test("review extension retains charges and refuses rollback to old review", async () => {
  const h = harness(roomy()), asset = id();
  await h.invoke({ action: "bootstrap" });
  assert.equal((await h.call("upload", { asset, variants })).status, 201);
  const old = structuredClone(h.p);
  h.p.observed_ms += 1;
  h.p.expires_ms += 1000;
  assert.equal((await h.call("usage")).status, 200);
  assert.equal(h.storage.data.get("state").usage.r2_a, 2);
  const rollback = await new ManagedController(h.storage, h.bucket).execute({
    p: old, nonce: id(), now: Date.now(), msg: { epoch: old.epoch, action: "admit", operation: "usage" },
  });
  assert.equal(rollback.status, 403);
});

test("production adapter requires both EU jurisdiction and fixed namespace identity", async () => {
  const p = roomy(), storage = new Storage();
  const fixed = { name: NAME };
  const env = { PFS_MANAGED_HOST: host, PFS_SITE_ORIGIN: "https://synthetic.example", PFS_MANAGED_MODE: "bootstrap", PFS_MANAGED_PLAN: JSON.stringify(p),
    PFS_MANAGED_KEY: "aa".repeat(32), PFS_MANAGED_BOOTSTRAP_KEY: "bb".repeat(32),
    PFS_MANAGED_DO: { jurisdiction(region) {
      assert.equal(region, "eu");
      return { idFromName(name) { assert.equal(name, NAME); return fixed; } };
    } } };
  async function attempt(jurisdiction, match) {
    const body = new TextEncoder().encode(JSON.stringify({ epoch: p.epoch, action: "bootstrap" }));
    const nonce = id(), timestamp = String(Date.now());
    const sig = await sign(env.PFS_MANAGED_BOOTSTRAP_KEY, timestamp, nonce, body);
    const ctx = { storage, id: { jurisdiction, equals: value => match && value === fixed } };
    return new ManagedObjectAdapter(ctx, env).fetch(new Request("https://managed.invalid/v1/managed", {
      method: "POST", headers: { "content-type": "application/json", "x-pfs-time": timestamp,
        "x-pfs-nonce": nonce, "x-pfs-signature": sig }, body,
    }));
  }
  assert.equal((await attempt(undefined, true)).status, 403);
  assert.equal((await attempt("us", true)).status, 403);
  assert.equal((await attempt("eu", false)).status, 403);
  assert.equal(storage.data.size, 0);
  assert.equal((await attempt("eu", true)).status, 200);
  assert.equal((await attempt("eu", true)).status, 403);
});

test("service Access and cookie-free delivery enforce exact origin, signed read and one-use ticket", async () => {
  const h = harness(roomy()), asset = id();
  await h.invoke({ action: "bootstrap" });
  assert.equal((await h.call("upload", { asset, variants })).status, 201);
  const ticket = (await (await h.invoke({ action: "admit", operation: "read" })).json()).ticket;
  const site = "https://synthetic.example", aud = "12".repeat(32), secret = "aa".repeat(32);
  const env = { PFS_MANAGED_HOST: host, PFS_SITE_ORIGIN: site, PFS_ACCESS_AUD: aud,
    PFS_MANAGED_MODE: "serve", PFS_MANAGED_PLAN: JSON.stringify(h.p), PFS_MANAGED_KEY: secret };
  let dispatched = 0;
  const fixed = { name: NAME };
  env.PFS_MANAGED_DO = { jurisdiction(region) {
    assert.equal(region, "eu");
    return { idFromName(name) { assert.equal(name, NAME); return fixed; }, get(object, options) {
      assert.equal(object, fixed); assert.equal(options.retry.maxRetries, 0);
      return { fetch(request) {
        dispatched++;
        assert.equal(request.headers.has("cookie"), false);
        assert.equal(request.headers.has("cf-access-jwt-assertion"), false);
        return new ManagedObjectAdapter({ id: { jurisdiction: "eu", equals: other => other === fixed }, storage: h.storage },
          { ...env, PFS_MEDIA: h.bucket }).fetch(request);
      } };
    } };
  } };
  const ctx = (_unused = "", audience = aud) => ({ access: { aud: audience } });
  const body = JSON.stringify({ epoch: h.p.epoch, action: "read", ticket, owner, asset, variant: "portrait" });
  const time = String(Date.now()), nonce = id();
  const signature = await sign(secret, time, nonce, new TextEncoder().encode(body));
  const permit = { body, time, nonce, signature };
  const direct = (origin = site, envelope = permit) => new Request("https://" + host + "/v3/delivery", {
    method: "POST", headers: { "content-type": "text/plain;charset=UTF-8", origin, cookie: "synthetic",
      "cf-access-jwt-assertion": "synthetic" }, body: JSON.stringify(envelope),
  });
  const badOrigin = await worker.fetch(direct("https://other.example"), env, ctx());
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.headers.has("access-control-allow-origin"), false);
  assert.equal((await worker.fetch(direct(site, { ...permit, body: body.replace("portrait", "avatar") }), env, ctx())).status, 403);
  assert.equal((await worker.fetch(direct(site, { ...permit, signature: "00".repeat(32) }), env, ctx())).status, 403);
  const wrongBody = JSON.stringify({ epoch: h.p.epoch, action: "admit", operation: "read" });
  const wrongSignature = await sign(secret, time, nonce, new TextEncoder().encode(wrongBody));
  assert.equal((await worker.fetch(direct(site, { ...permit, body: wrongBody, signature: wrongSignature }), env, ctx())).status, 403);
  const unknownActorBody = JSON.stringify({ epoch: h.p.epoch, action: "read", ticket, owner: "00".repeat(32), asset, variant: "portrait" });
  const unknownActorSig = await sign(secret, time, nonce, new TextEncoder().encode(unknownActorBody));
  assert.equal((await worker.fetch(direct(site, { ...permit, body: unknownActorBody, signature: unknownActorSig }), env)).status, 403);
  const expired = String(Date.now() - 31_000);
  const expiredSignature = await sign(secret, expired, nonce, new TextEncoder().encode(body));
  assert.equal((await worker.fetch(direct(site, { ...permit, time: expired, signature: expiredSignature }), env, ctx())).status, 403);
  const old = new Request("https://" + host + "/v3/service/managed", { method: "POST",
    headers: { "content-type": "application/json", "x-pfs-time": time, "x-pfs-nonce": nonce, "x-pfs-signature": signature }, body });
  assert.equal((await worker.fetch(old, env, ctx())).status, 403);
  assert.equal(dispatched, 0);
  assert.equal((await worker.fetch(direct(), { ...env, PFS_ACCESS_AUD: "" })).status, 403);
  const response = await worker.fetch(direct(), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), site);
  assert.equal(response.headers.has("access-control-allow-credentials"), false);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(Buffer.from(await response.arrayBuffer()).toString("base64"), fixture);
  assert.equal((await worker.fetch(direct(), env)).status, 403);
  assert.equal(h.bucket.attempts.filter(x => x === "get").length, 1);
  assert.equal(dispatched, 2);
  assert.equal((await worker.fetch(direct(), { ...env, PFS_MANAGED_MODE: "probe" }, ctx())).status, 403);
  const probeEnv = { ...env, PFS_MANAGED_MODE: "probe" };
  const probe = () => new Request("https://" + host + "/v3/service/probe", { headers: { "cf-access-jwt-assertion": "forged" } });
  assert.equal((await worker.fetch(probe(), probeEnv)).status, 403);
  assert.equal((await worker.fetch(probe(), probeEnv, ctx("any", "34".repeat(32)))).status, 403);
  assert.equal((await worker.fetch(probe(), probeEnv, ctx())).status, 200);
  assert.equal((await worker.fetch(new Request("https://" + host + "/v2/session"), env, ctx())).status, 403);
  assert.equal(dispatched, 2);
});

test("finite member cohort isolates assets and refuses member administration", async () => {
  const h = harness(roomy()), first = id(), second = id(), outsider = "01".repeat(32);
  await h.invoke({ action: "bootstrap" });
  assert.equal((await h.call("upload", { asset: first, variants })).status, 201);
  assert.equal((await h.call("upload", { asset: second, variants }, other)).status, 201);
  for (const action of ["status", "read", "delete"]) {
    const fields = action === "read" ? { asset: first, variant: "avatar" } : { asset: first };
    assert.equal((await h.call(action, fields, other)).status, 404);
  }
  assert.equal((await h.call("read", { asset: second, variant: "avatar" }, owner)).status, 404);
  assert.equal((await h.call("read", { asset: second, variant: "avatar" }, other)).status, 200);
  assert.equal((await h.call("upload", { asset: id(), variants }, outsider)).status, 404);
  assert.equal((await h.call("usage", {}, other)).status, 404);
  assert.equal((await h.call("stop", {}, other)).status, 404);
  assert.equal(h.storage.data.get("state").stopped, false);
  assert.equal((await h.call("status", { asset: second }, other)).status, 200);
  assert.deepEqual(h.bucket.attempts, ["put", "put", "put", "put", "get"]);
  h.p.actors = [owner, outsider];
  assert.equal((await h.call("status", { asset: first })).status, 403);
});

test("v2 plan and invalid or unbounded cohorts are refused", () => {
  const p = roomy();
  for (const invalid of [{ ...p, v: 2 }, { ...p, actors: [] }, { ...p, actors: [owner, owner] },
    { ...p, actors: [owner, "bad"] }, { ...p, actors: Array.from({ length: 9 }, (_, i) => String(i).repeat(64)) }]) {
    assert.throws(() => policy({ PFS_MANAGED_PLAN: JSON.stringify(invalid) }));
  }
});

test("valid service signatures cannot substitute for provider Access", async () => {
  const p = roomy(), site = "https://synthetic.example", aud = "12".repeat(32);
  const env = { PFS_MANAGED_HOST: host, PFS_SITE_ORIGIN: site, PFS_ACCESS_AUD: aud,
    PFS_MANAGED_MODE: "serve", PFS_MANAGED_PLAN: JSON.stringify(p), PFS_MANAGED_KEY: "aa".repeat(32) };
  let dispatch = 0;
  env.PFS_MANAGED_DO = { jurisdiction() {
    return { idFromName: () => NAME, get: () => ({ fetch: () => { dispatch++; return new Response("{}", { headers: { "content-type": "application/json" } }); } }) };
  } };
  const body = JSON.stringify({ epoch: p.epoch, action: "admit", operation: "status" });
  const time = String(Date.now()), nonce = id();
  const sig = await sign(env.PFS_MANAGED_KEY, time, nonce, new TextEncoder().encode(body));
  const req = (path = "/v3/service/managed") => new Request("https://" + host + path, {
    method: "POST", headers: { "content-type": "application/json", "x-pfs-time": time,
      "x-pfs-nonce": nonce, "x-pfs-signature": sig, "cf-access-jwt-assertion": "forged" }, body,
  });
  assert.equal((await worker.fetch(req(), env)).status, 403);
  assert.equal((await worker.fetch(req(), env, { access: { aud: "34".repeat(32) } })).status, 403);
  assert.equal((await worker.fetch(req("/v1/managed"), env, { access: { aud } })).status, 403);
  assert.equal(dispatch, 0);
  assert.equal((await worker.fetch(req(), env, { access: { aud } })).status, 200);
  assert.equal(dispatch, 1);
});

const smokeVariants = { avatar: "UklGRroAAABXRUJQVlA4IK4AAABwEQCdASoAAQABPlEokkcjoqGhICgAcAoJaW7hd2Ee3AfgAAAYYRcnIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D3pAAO3//8lNf425av//4s7ulnXQAAAAAAAAAAA=", portrait: "UklGRjgAAABXRUJQVlA4ICwAAADwAQCdASoCAAIAAQAcJaACdLoB+AAFQIAAm//PTNeYP8nP/nYNiXa8AAAAAA==" };

function smokePolicy() {
  const p = samplePolicy();
  return { ...p, v: 4, actors: [owner], allocation: { ...SMOKE_CAPS },
    stop: Object.fromEntries(Object.entries(SMOKE_CAPS).map(([k, n]) => [k, Math.floor(n * 90 / 100)])),
    a_multiplier: 4, b_multiplier: 4 };
}
test("synthetic smoke is a separate fixed object with fixed short caps", () => {
  const p = smokePolicy();
  assert.equal(objectName(samplePolicy()), NAME);
  assert.equal(objectName(policy({ PFS_MANAGED_PLAN: JSON.stringify(p) })), SMOKE_NAME);
  assert.notEqual(SMOKE_NAME, NAME);
  const bad = [
    { ...p, v: 3 }, { ...p, actors: [owner, other] },
    { ...p, expires_ms: p.observed_ms + 1_800_001 },
    { ...p, b_multiplier: 1 },
    { ...p, allocation: { ...p.allocation, calls: 11 } },
  ];
  for (const invalid of bad) assert.throws(() => policy({ PFS_MANAGED_PLAN: JSON.stringify(invalid) }));
});
test("synthetic diagnostic admits one lifecycle, stops after delete, never renews", async () => {
  const p = smokePolicy(), h = harness(p), asset = id();
  assert.equal((await h.invoke({ action: "bootstrap" })).status, 200);
  assert.equal((await h.call("upload", { asset, variants: smokeVariants })).status, 201);
  assert.equal((await h.call("upload", { asset: id(), variants: smokeVariants })).status, 429);
  assert.ok([...h.bucket.data.keys()].every(key => key.startsWith("smoke/")));
  const get = await h.call("read", { asset, variant: "portrait" });
  assert.equal(get.status, 200);
  assert.equal(Buffer.from(await get.arrayBuffer()).toString("base64"), smokeVariants.portrait);
  assert.equal((await h.call("read", { asset, variant: "portrait" })).status, 429);
  assert.equal((await h.call("delete", { asset })).status, 200);
  assert.equal(h.bucket.data.size, 0);
  assert.equal((await h.call("delete", { asset })).status, 429);
  const usage = await (await h.call("usage")).json();
  assert.equal(usage.stopped, true);
  assert.equal(usage.usage.r2_a, 8);
  assert.equal(usage.usage.r2_b, 4);
  assert.deepEqual(h.bucket.attempts, ["put", "put", "get", "delete", "delete"]);
  const renewal = { ...p, observed_ms: p.observed_ms + 5, expires_ms: p.expires_ms + 5 };
  assert.equal((await new ManagedController(h.storage, h.bucket).execute({
    p: renewal, nonce: id(), now: Date.now(), msg: { epoch: p.epoch, action: "admit", operation: "usage" },
  })).status, 403);
  assert.equal((await h.invoke({ action: "bootstrap" })).status, 403);
});
test("synthetic smoke rejects other images before R2 and cannot re-admit upload", async () => {
  const h = harness(smokePolicy());
  await h.invoke({ action: "bootstrap" });
  assert.equal((await h.call("upload", { asset: id(), variants })).status, 403);
  assert.equal((await h.call("upload", { asset: id(), variants: smokeVariants })).status, 429);
  assert.deepEqual(h.bucket.attempts, []);
});
test("synthetic smoke cannot read the avatar instead of the portrait", async () => {
  const h = harness(smokePolicy()), asset = id();
  await h.invoke({ action: "bootstrap" });
  assert.equal((await h.call("upload", { asset, variants: smokeVariants })).status, 201);
  assert.equal((await h.call("read", { asset, variant: "avatar" })).status, 404);
  assert.equal((await h.call("delete", { asset })).status, 200);
  assert.deepEqual(h.bucket.attempts, ["put", "put", "delete", "delete"]);
});


function recoveryFixture() {
  const now = Date.now();
  const previous = { ...smokePolicy(), observed_ms: now - 60_000, expires_ms: now - 1 };
  const h = harness(previous);
  const fresh = { ...smokePolicy(), v: 5, actors: [other], observed_ms: now, expires_ms: now + 300_000 };
  const invoke = (p, at, msg) => new ManagedController(h.storage, h.bucket).execute({
    p, now: at, nonce: id(), msg: { epoch: p.epoch, ...msg },
  });
  return { ...h, previous, fresh, now, invoke };
}
test("pristine expired v4 can recover once in the same object, preserving its journal", async () => {
  const h = recoveryFixture();
  const bootstrap = { action: "bootstrap" };
  assert.equal(objectName(policy({ PFS_MANAGED_PLAN: JSON.stringify(h.fresh) })), SMOKE_NAME);
  assert.equal((await h.invoke(h.fresh, h.now, bootstrap)).status, 403); // no old object
  assert.equal((await h.invoke(h.previous, h.previous.observed_ms, bootstrap)).status, 200);
  const prior = structuredClone(h.storage.data.get("state"));
  const priorHash = h.storage.data.get("provisioned");
  assert.equal((await h.invoke(h.fresh, h.now, bootstrap)).status, 200);
  assert.deepEqual(h.storage.data.get("smoke-recovery-history"), { version: 4, state: prior, provisioned: priorHash });
  assert.equal((await h.invoke(h.fresh, h.now, bootstrap)).status, 403);
  assert.equal((await h.invoke(h.previous, h.now, bootstrap)).status, 403);
  assert.equal((await h.invoke(h.previous, h.previous.observed_ms, { action: "admit", operation: "upload" })).status, 403);
  const admission = await h.invoke(h.fresh, h.now, { action: "admit", operation: "upload" });
  assert.equal(admission.status, 200);
  const { ticket } = await admission.json();
  const asset = id();
  assert.equal((await h.invoke(h.fresh, h.now, { action: "upload", ticket, owner: other, asset, variants: smokeVariants })).status, 201);
  assert.equal((await h.invoke(h.fresh, h.now, { action: "admit", operation: "upload" })).status, 429);
  assert.deepEqual(h.bucket.attempts, ["put", "put"]);
  assert.ok([...h.bucket.data.keys()].every(key => key.startsWith("smoke/")));
});
test("recovery denies any previous admission, orphan metadata, stop, invalid clock or nonzero usage", async () => {
  for (const alter of [
    h => h.storage.data.set("ticket:orphan", {}),
    h => h.storage.data.set("asset:orphan", {}),
    h => h.storage.data.set("smoke-recovery-history", {}),
    h => { h.storage.data.get("state").usage.calls = 1; },
    h => { h.storage.data.get("state").usage.r2_a = 1; },
    h => { h.storage.data.get("state").smokeAdmissions.usage = 1; },
    h => { h.storage.data.get("state").emergency = 1; },
    h => { h.storage.data.get("state").stopped = true; },
    h => { h.storage.data.get("state").expiry = h.now + 1; },
    h => { h.storage.data.get("state").last = h.now; },
    h => { h.storage.data.get("state").review = 0; },
    h => { h.storage.data.set("provisioned", "invalid"); },
  ]) {
    const h = recoveryFixture(), bootstrap = { action: "bootstrap" };
    assert.equal((await h.invoke(h.previous, h.previous.observed_ms, bootstrap)).status, 200);
    alter(h);
    const before = structuredClone(h.storage.data);
    assert.equal((await h.invoke(h.fresh, h.now, bootstrap)).status, 403);
    assert.deepEqual(h.storage.data, before);
    assert.equal(h.bucket.attempts.length, 0);
  }
  const h = recoveryFixture();
  await h.invoke(h.previous, h.previous.observed_ms, { action: "bootstrap" });
  assert.equal((await h.invoke(h.previous, h.previous.observed_ms, { action: "admit", operation: "usage" })).status, 200);
  assert.equal((await h.invoke(h.fresh, h.now, { action: "bootstrap" })).status, 403);
});

async function stagedFixture() {
  const h = recoveryFixture();
  const expired = { ...h.fresh, expires_ms: h.now + 100 };
  assert.equal((await h.invoke(h.previous, h.previous.observed_ms, { action: "bootstrap" })).status, 200);
  assert.equal((await h.invoke(expired, h.now, { action: "bootstrap" })).status, 200);
  const plan = { ...expired, observed_ms: h.now + 101, expires_ms: h.now + 600_000 };
  const msg = { action: "handoff", epoch: expired.epoch, review: expired.observed_ms, expiry: expired.expires_ms };
  const handoff = (p = plan, message = msg, bucket) =>
    new ManagedController(h.storage, bucket).execute({ p, now: p.observed_ms, nonce: id(), msg: message });
  return { ...h, plan, msg, handoff, expired };
}

test("one atomic host handoff preserves both journals and cannot be repeated", async () => {
  const h = await stagedFixture(), before = structuredClone(h.storage.data);
  const results = await Promise.all([h.handoff(), h.handoff()]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 403]);
  assert.deepEqual(h.storage.data.get("smoke-host-handoff"), { version: 5, state: before.get("state") });
  for (const key of ["smoke-recovery-history", "provisioned"]) assert.deepEqual(h.storage.data.get(key), before.get(key));
  assert.deepEqual(h.bucket.attempts, []);
  const admit = { action: "admit", operation: "upload" };
  assert.equal((await h.invoke(h.expired, h.now, admit)).status, 403);
  assert.equal((await h.invoke(h.plan, h.plan.observed_ms, admit)).status, 200);
  assert.equal((await h.invoke(h.plan, h.plan.observed_ms, admit)).status, 429);
});

test("a handoff cannot change policy or reuse uncertain or non-pristine v5 state", async () => {
  for (const alter of [
    h => { h.plan.actors = [owner]; }, h => { h.plan.epoch = h.msg.epoch = id(); },
    h => { h.plan.account_scope = other; }, h => { h.plan.observed_ms = h.now; },
    h => { h.msg.review--; }, h => { h.msg.expiry--; }, h => { h.plan.v = 4; },
    h => { h.storage.data.get("state").usage.calls = 1; },
    h => { h.storage.data.get("state").stopped = true; },
    h => { h.storage.data.get("state").smokeAdmissions.usage = 1; },
    h => { h.storage.data.get("state").emergency = 1; },
    h => { h.storage.data.get("smoke-recovery-history").state.usage.r2_a = 1; },
    h => h.storage.data.delete("smoke-recovery-history"),
    h => h.storage.data.set("asset:unknown", {}), h => h.storage.data.set("ticket:unknown", {}),
    h => h.invoke(h.expired, h.now, { action: "admit", operation: "usage" }),
  ]) {
    const h = await stagedFixture();
    await alter(h);
    const before = structuredClone(h.storage.data);
    assert.equal((await h.handoff()).status, 403);
    assert.deepEqual(h.storage.data, before);
    assert.deepEqual(h.bucket.attempts, []);
  }
  const h = await stagedFixture();
  assert.equal((await h.handoff(h.plan, h.msg, h.bucket)).status, 403);
});

async function finalFixture() {
  const h = await stagedFixture();
  assert.equal((await h.handoff()).status, 200);
  const plan = { ...h.plan, observed_ms: h.plan.expires_ms + 1, expires_ms: h.plan.expires_ms + 600_000 };
  const msg = { ...h.msg, action: "final-handoff", review: h.plan.observed_ms, expiry: h.plan.expires_ms };
  const final = (p = plan, message = msg, bucket) => h.handoff(p, message, bucket);
  return { ...h, final, finalPlan: plan, finalMsg: msg };
}

test("final handoff preserves all three expired journals, once, without storage operations", async () => {
  const h = await finalFixture(), before = structuredClone(h.storage.data);
  const results = await Promise.all([h.final(), h.final()]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 403]);
  for (const key of ["smoke-host-handoff", "smoke-recovery-history", "provisioned"])
    assert.deepEqual(h.storage.data.get(key), before.get(key));
  assert.deepEqual(h.storage.data.get("smoke-final-handoff"), { version: 5, state: before.get("state") });
  assert.deepEqual(h.bucket.attempts, []);
  const admit = { action: "admit", operation: "upload" };
  assert.equal((await h.invoke(h.plan, h.plan.observed_ms, admit)).status, 403);
  assert.equal((await h.invoke(h.finalPlan, h.finalPlan.observed_ms, admit)).status, 200);
  assert.equal((await h.invoke(h.finalPlan, h.finalPlan.observed_ms, admit)).status, 429);
});

test("final handoff refuses any earlier admission, expired evidence mismatch or additional key", async () => {
  for (const alter of [
    h => { h.finalPlan.observed_ms = h.plan.expires_ms - 1; },
    h => { h.finalMsg.review++; },
    h => { h.finalMsg.expiry++; },
    h => { h.finalPlan.account_scope = other; },
    h => { h.storage.data.get("state").usage.calls = 1; },
    h => { h.storage.data.get("state").stopped = true; },
    h => { h.storage.data.get("state").smokeAdmissions.upload = 1; },
    h => { h.storage.data.get("smoke-host-handoff").state.usage.r2_b = 1; },
    h => { h.storage.data.get("smoke-host-handoff").state.expiry = h.plan.observed_ms + 1; },
    h => { h.storage.data.get("smoke-recovery-history").state.emergency = 1; },
    h => { h.storage.data.delete("smoke-host-handoff"); },
    h => { h.storage.data.set("smoke-final-handoff", {}); },
    h => { h.storage.data.set("ticket:unknown", {}); },
    h => h.invoke(h.plan, h.plan.observed_ms, { action: "admit", operation: "usage" }),
  ]) {
    const h = await finalFixture();
    await alter(h);
    const before = structuredClone(h.storage.data);
    assert.equal((await h.final()).status, 403);
    assert.deepEqual(h.storage.data, before);
    assert.deepEqual(h.bucket.attempts, []);
  }
  const h = await finalFixture();
  assert.equal((await h.final(h.finalPlan, h.finalMsg, h.bucket)).status, 403);
});
