import assert from "node:assert/strict";
import { test } from "node:test";
import { webcrypto, createHash, randomUUID } from "node:crypto";
import { AdmissionObject, STATE_KEY, exchange, signMessage, validatePolicy } from "./admission.mjs";

// Node 20 CI and Node 22 local both use the same WebCrypto implementation.
if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: webcrypto });
const secret = "ab".repeat(32);
const policy = ["pfs-policy-v1", "12345678123442349234123456789abc", "dev", 1, "day-fixture", 1000, 20000, 1000, 250, 2, 2, 1, 1, 1000, 4];
const hash = (s) => createHash("sha256").update(s).digest("hex");
const nonce = () => randomUUID().replaceAll("-", "");

function fake(values = policy) {
  const data = new Map([[STATE_KEY, { fingerprint: hash(JSON.stringify(values)), reads: 0, writes: 0, er: 0, ew: 0, calls: 0, ec: 0, stopped: false, last: values[5] }]]);
  let transactions = 0;
  let now = 2000;
  let fail = "";
  const makeStorage = () => {
    let working = null;
    return {
      kv: {
        get: key => structuredClone(working.get(key)),
        put: (key, val) => working.set(key, structuredClone(val)),
      },
      transactionSync(callback) {
        transactions++;
        working = new Map(data);
        try {
          const result = callback();
          if (fail === "before-commit") throw Error("rollback");
          data.clear();
          for (const [key, value] of working) data.set(key, value);
          return result;
        } finally { working = null; }
      },
      async sync() { if (fail === "lost-reply") throw Error("ambiguous"); },
    };
  };
  const request = async (action = "consume", reads = 6, writes = 5, emergency = false, id = nonce(), issued = now) => signMessage(secret, ["pfs-admission-v1", values[1], hash(JSON.stringify(values)), id, "request", action, reads, writes, emergency, issued]);
  const send = (message, storage = makeStorage()) => exchange(storage, values, secret, message, () => now);
  return { data, state: () => data.get(STATE_KEY), makeStorage, request, send, transactions: () => transactions,
    time: v => { now = v; }, fail: v => { fail = v; } };
}

test("cross-language golden request and reply binding", async () => {
  const f = fake();
  assert.equal(hash(JSON.stringify(policy)), "a74718d3e169c2a16edc57343a75dcd1ca3180bc3ddf01c049163c144dff7af3");
  const message = await f.request("consume", 6, 5, false, "aaaaaaaaaaaa4aaa8aaaaaaaaaaaaaaa");
  assert.equal(message.split("\n")[1], "0faf675c016f849b60d3206ea1eb70e95a80486483fc7b8cd1411f218064057a");
  const reply = await f.send(message);
  assert.equal(reply, await signMessage(secret, ["pfs-admission-v1", policy[1], hash(JSON.stringify(policy)), "aaaaaaaaaaaa4aaa8aaaaaaaaaaaaaaa", "response", hash(message), "allow", 2000, 7000]));
  assert.equal(f.state().reads, 6);
  assert.equal(f.state().writes, 5);
});

test("parallel callers share a fixed hard stop, no replay grant", async () => {
  const f = fake();
  const messages = await Promise.all(Array.from({ length: 60 }, () => f.request()));
  const results = await Promise.allSettled(messages.map(m => f.send(m)));
  assert.equal(results.filter(r => r.status === "fulfilled").length, 44);
  assert.equal(f.state().writes, 220); // 225 hard stop less two emergency writes.
  assert.equal(f.state().calls, 60);
  await assert.rejects(f.send(messages[0]));
  assert.equal(f.state().calls, 60);
});

test("independent authority calls and nonce records are bounded; emergency remains", async () => {
  const f = fake([...policy.slice(0, 13), 10, 2]);
  for (let i = 0; i < 7; i++) await f.send(await f.request("active", 0, 0));
  await assert.rejects(f.send(await f.request("active", 0, 0)));
  await f.send(await f.request("consume", 1, 1, true));
  await f.send(await f.request("consume", 1, 1, true));
  await assert.rejects(f.send(await f.request("consume", 1, 1, true)));
  assert.equal(f.data.size, 10); // 9 admitted nonce rows + singleton state.
  assert.equal(f.state().stopped, true);
  assert.equal(f.state().ew, 2);
});

test("restarted adapter reads durable state, missing or corrupt state never initializes", async () => {
  const f = fake();
  await f.send(await f.request(), f.makeStorage());
  await f.send(await f.request(), f.makeStorage());
  assert.equal(f.state().reads, 12);
  f.data.delete(STATE_KEY);
  await assert.rejects(f.send(await f.request()));
  assert.equal(f.data.has(STATE_KEY), false);
  f.data.set(STATE_KEY, { stopped: false });
  await assert.rejects(f.send(await f.request()));
});

test("lost confirmed reply cannot be replayed; failed commit cannot grant", async () => {
  const f = fake();
  const m = await f.request();
  f.fail("before-commit");
  await assert.rejects(f.send(m));
  assert.equal(f.state().reads, 0);
  f.fail("lost-reply");
  await assert.rejects(f.send(m));
  assert.equal(f.state().reads, 6);
  f.fail("");
  await assert.rejects(f.send(m));
  await f.send(await f.request());
  assert.equal(f.state().reads, 12);
});

test("stop shared by clients and restart; finite emergency path", async () => {
  const f = fake();
  await f.send(await f.request("consume", 1, 1, true));
  await assert.rejects(f.send(await f.request()));
  await assert.rejects(f.send(await f.request("active", 0, 0)));
  await f.send(await f.request("consume", 1, 1, true));
  await assert.rejects(f.send(await f.request("consume", 1, 1, true)));
  assert.equal(f.state().stopped, true);
});

test("wrong signature, scope, policy, operation and oversized body do not read state", async () => {
  const f = fake();
  const good = await f.request();
  const values = JSON.parse(good.split("\n")[0]);
  for (const [index, value] of [[1, "b".repeat(32)], [2, "0".repeat(64)], [4, "response"], [5, "reset"], [6, 7], [7, 6], [8, 1]]) {
    const bad = [...values]; bad[index] = value;
    await assert.rejects(f.send(await signMessage(secret, bad)));
  }
  await assert.rejects(f.send(good.slice(0, -64) + "0".repeat(64)));
  await assert.rejects(f.send("x".repeat(1025)));
  assert.equal(f.transactions(), 0);
});

test("expiry and backwards time latch without resetting counters", async () => {
  for (const time of [1999, 20000]) {
    const f = fake();
    await f.send(await f.request());
    const message = await f.request();
    f.time(time);
    await assert.rejects(f.send(message));
    assert.equal(f.state().stopped, true);
    assert.equal(f.state().reads, 6);
    f.time(2100);
    await assert.rejects(f.send(await f.request()));
  }
});

test("expired request and reply after sync deny; spent counters persist", async () => {
  const f = fake();
  const m = await f.request();
  f.time(7000);
  await assert.rejects(f.send(m));
  assert.equal(f.state().reads, 0);
  const storage = f.makeStorage();
  storage.sync = async () => f.time(12000);
  await assert.rejects(f.send(await f.request(), storage));
  assert.equal(f.state().reads, 6);
});

test("policy prevents additive Firestore partition and excessive authority budget", () => {
  for (const [index, value] of [[7, 1001], [8, 251], [13, 2001], [14, 900], [6, 100000000], [11, 17]]) {
    const bad = [...policy]; bad[index] = value;
    assert.throws(() => validatePolicy(bad));
  }
});

test("candidate DO adapter default disabled, rejects unknown path and bounded body", async () => {
  const f = fake();
  const env = { PFS_AUTHORITY_POLICY: JSON.stringify(policy), PFS_AUTHORITY_SECRET: secret };
  const obj = new AdmissionObject({ storage: f.makeStorage() }, env);
  const req = (path, body) => new Request(`https://offline.invalid${path}`, { method: "POST", headers: { "content-type": "text/plain" }, body });
  assert.equal((await obj.fetch(req("/v1/admit", await f.request()))).status, 403);
  env.PFS_AUTHORITY_ENABLED = "true";
  assert.equal((await obj.fetch(req("/v1/reset", "x"))).status, 403);
  assert.equal((await obj.fetch(req("/v1/admit", "x".repeat(1025)))).status, 403);
  assert.equal(f.transactions(), 0);
});
