import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID, webcrypto } from "node:crypto";
import { PROVISION_KEY, STATE_KEY, signMessage } from "./admission.mjs";
import worker, { OBJECT_NAME, PilotAdmissionObject } from "./pilot_worker.mjs";

if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: webcrypto });
const secret = "ab".repeat(32);
const bootstrapKey = "cd".repeat(32);
const host = "platform-storage-admission-dev.synthetic-account.workers.dev";
const hash = s => createHash("sha256").update(s).digest("hex");
const nonce = () => randomUUID().replaceAll("-", "");

function fixture() {
  const now = Date.now();
  const policy = ["pfs-policy-v1", "12345678123442349234123456789abc", "dev", 1, "day-fixture",
    now - 10000, now + 60000, 20, 10, 2, 2, 1, 1, 10, 2];
  const fingerprint = () => hash(JSON.stringify(policy));
  const data = new Map();
  let tx = null, fail = "", calls = 0, transactions = 0;
  const names = [];
  const storage = {
    kv: {
      get: k => structuredClone(tx.get(k)),
      put: (k, v) => tx.set(k, structuredClone(v)),
    },
    transactionSync(fn) {
      transactions++;
      tx = new Map(data);
      try {
        const result = fn();
        if (fail === "rollback") throw Error("commit failed");
        data.clear();
        for (const [k, v] of tx) data.set(k, v);
        return result;
      } finally { tx = null; }
    },
    async sync() { if (fail === "lost") throw Error("lost reply"); },
  };
  const env = {
    PFS_AUTHORITY_ENABLED: "true",
    PFS_PILOT_HOST: host,
    PFS_PILOT_MODE: "bootstrap",
    PFS_AUTHORITY_POLICY: JSON.stringify(policy),
    PFS_AUTHORITY_SECRET: secret,
    PFS_BOOTSTRAP_SECRET: bootstrapKey,
    PFS_AUTHORITY: {
      idFromName(name) { names.push(name); return name; },
      get(id) {
        assert.equal(id, OBJECT_NAME);
        calls++;
        return new PilotAdmissionObject({ storage }, env);
      },
    },
  };
  const request = (mode, message, headers = {}, method = "POST") => new Request(
    "https://" + host + "/v1/" + mode,
    { method, headers: { "content-type": "text/plain", ...headers }, body: method === "POST" ? message : undefined },
  );
  const send = (mode, message, headers, method) => worker.fetch(request(mode, message, headers, method), env);
  const init = (key = bootstrapKey, issued = Date.now()) => signMessage(key,
    ["pfs-bootstrap-v1", policy[1], fingerprint(), nonce(), "initialize", issued]);
  const permit = (action = "consume", reads = 1, writes = 1, emergency = false, id = nonce()) => signMessage(secret,
    ["pfs-admission-v1", policy[1], fingerprint(), id, "request", action, reads, writes, emergency, Date.now()]);
  async function provision() {
    const response = await send("bootstrap", await init());
    assert.equal(response.status, 200);
    env.PFS_PILOT_MODE = "admit";
    delete env.PFS_BOOTSTRAP_SECRET;
  }
  return { policy, fingerprint, data, env, storage, request, send, init, permit, provision, names,
    calls: () => calls, transactions: () => transactions, fail: value => { fail = value; } };
}

test("disabled, wrong auth, wrong mode and malformed ingress never touch DO", async () => {
  const f = fixture();
  f.env.PFS_AUTHORITY_ENABLED = "false";
  assert.equal((await f.send("bootstrap", await f.init())).status, 403);
  f.env.PFS_AUTHORITY_ENABLED = "true";
  for (const response of [
    await f.send("bootstrap", await f.init(secret)),
    await f.send("bootstrap", "x".repeat(1025)),
    await f.send("bootstrap", await f.init(), { "content-length": "1025" }),
    await f.send("bootstrap", await f.init(), { "content-length": "1" }),
    await f.send("bootstrap", await f.init(), { "content-encoding": "gzip" }),
    await f.send("bootstrap?reset=1", await f.init()),
    await f.send("bootstrap", await f.init(), {}, "GET"),
    await f.send("admit", await f.permit()),
  ]) assert.equal(response.status, 403);
  assert.equal((await worker.fetch(new Request("https://wrong.invalid/v1/bootstrap", {
    method: "POST", headers: { "content-type": "text/plain" }, body: await f.init(),
  }), f.env)).status, 403);
  assert.equal(f.calls(), 0);
  assert.equal(f.transactions(), 0);
});

test("bootstrap uses independent key, fixed namespace and no reset", async () => {
  const f = fixture();
  const initial = await f.init();
  const results = await Promise.all([f.send("bootstrap", initial), f.send("bootstrap", await f.init())]);
  assert.equal(results.filter(r => r.status === 200).length, 1);
  const ack = results.find(r => r.status === 200);
  assert.equal(ack.headers.get("cache-control"), "no-store");
  const reply = JSON.parse((await ack.text()).split("\n")[0]);
  assert.equal(reply[4], "initialized");
  assert.equal(f.data.get(PROVISION_KEY), f.fingerprint());
  assert.equal(f.data.get(STATE_KEY).reads, 0);
  f.env.PFS_PILOT_MODE = "admit";
  const m = await f.permit();
  assert.equal((await f.send("admit", m)).status, 200);
  assert.equal((await f.send("admit", m)).status, 403);
  assert.equal(f.data.get(STATE_KEY).reads, 1);
  f.env.PFS_PILOT_MODE = "bootstrap";
  assert.equal((await f.send("bootstrap", await f.init())).status, 403);
  assert.equal(f.data.get(STATE_KEY).reads, 1);
  assert.ok(f.names.every(name => name === OBJECT_NAME));
});

test("lost bootstrap reply or missing state cannot recreate counters", async () => {
  const f = fixture();
  f.fail("lost");
  assert.equal((await f.send("bootstrap", await f.init())).status, 403);
  assert.equal(f.data.get(PROVISION_KEY), f.fingerprint());
  f.fail("");
  assert.equal((await f.send("bootstrap", await f.init())).status, 403);
  f.env.PFS_PILOT_MODE = "admit";
  assert.equal((await f.send("admit", await f.permit())).status, 200);
  f.data.delete(STATE_KEY);
  assert.equal((await f.send("admit", await f.permit())).status, 403);
  f.env.PFS_PILOT_MODE = "bootstrap";
  assert.equal((await f.send("bootstrap", await f.init())).status, 403);
  assert.equal(f.data.has(STATE_KEY), false);
});

test("rolled back bootstrap leaves no state, missing marker denies serving and provisioning", async () => {
  const f = fixture();
  f.fail("rollback");
  assert.equal((await f.send("bootstrap", await f.init())).status, 403);
  assert.equal(f.data.size, 0);
  f.fail("");
  await f.provision();
  f.data.delete(PROVISION_KEY);
  assert.equal((await f.send("admit", await f.permit())).status, 403);
  f.env.PFS_PILOT_MODE = "bootstrap";
  f.env.PFS_BOOTSTRAP_SECRET = bootstrapKey;
  assert.equal((await f.send("bootstrap", await f.init())).status, 403);
  assert.equal(f.data.has(PROVISION_KEY), false);
});

test("new generation, changed authority identity or prod cannot establish a new namespace", async () => {
  const f = fixture();
  await f.provision();
  f.env.PFS_PILOT_MODE = "bootstrap";
  f.env.PFS_BOOTSTRAP_SECRET = bootstrapKey;
  f.policy[3]++;
  f.policy[1] = nonce();
  f.env.PFS_AUTHORITY_POLICY = JSON.stringify(f.policy);
  assert.equal((await f.send("bootstrap", await f.init())).status, 403);
  assert.ok(f.names.every(name => name === OBJECT_NAME));
  f.policy[2] = "prod";
  f.env.PFS_AUTHORITY_POLICY = JSON.stringify(f.policy);
  const before = f.calls();
  assert.equal((await f.send("bootstrap", await f.init())).status, 403);
  assert.equal(f.calls(), before);
});

test("admission preserves global hard stop and emergency reserve across new adapters", async () => {
  const f = fixture();
  await f.provision();
  const messages = await Promise.all(Array.from({ length: 12 }, () => f.permit()));
  const results = await Promise.all(messages.map(m => f.send("admit", m)));
  assert.equal(results.filter(r => r.status === 200).length, 7);
  assert.equal(f.data.get(STATE_KEY).writes, 7);
  assert.equal((await f.send("admit", await f.permit("consume", 1, 1, true))).status, 200);
  assert.equal((await f.send("admit", await f.permit("active", 0, 0))).status, 403);
  assert.equal(f.data.get(STATE_KEY).stopped, true);
  assert.equal((await f.send("admit", await f.permit("consume", 1, 1, true))).status, 200);
  assert.equal((await f.send("admit", await f.permit("consume", 1, 1, true))).status, 403);
  assert.equal(f.data.get(STATE_KEY).ew, 2);
});

test("direct DO adapter also refuses unauthorized body and missing provision", async () => {
  const f = fixture();
  f.env.PFS_PILOT_MODE = "admit";
  const obj = new PilotAdmissionObject({ storage: f.storage }, f.env);
  const internal = message => new Request("https://authority.invalid/v1/admit", { method: "POST",
    headers: { "content-type": "text/plain" }, body: message });
  assert.equal((await obj.fetch(internal("invalid"))).status, 403);
  assert.equal(f.transactions(), 0);
  assert.equal((await obj.fetch(internal(await f.permit()))).status, 403);
  assert.equal(f.data.size, 0);
});
