// PFS02B3B2: offline-testable Durable Object admission core. No Worker entry
// point, binding, provisioning endpoint, deployment configuration or R2 access.
// All authenticated requests use a fixed policy and one pre-provisioned row.
export const STATE_KEY = "admission-v1";
export const PROVISION_KEY = "provisioned-v1";
const PROTOCOL = "pfs-admission-v1";
const MAX_MESSAGE = 1024;
const TTL = 5000;
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });
const hex = (bytes) => Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
const unhex = (s) => Uint8Array.from(s.match(/../g), x => parseInt(x, 16));
const integer = (n, lo, hi) => Number.isSafeInteger(n) && lo <= n && n <= hi;
const uuid4 = (s) => typeof s === "string" && /^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/.test(s);
const canonical = (v) => JSON.stringify(v);
const stop = (n) => Math.floor(n * 9 / 10);
const digest = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));

export function validatePolicy(v) {
  if (!Array.isArray(v) || v.length !== 15) throw Error("Invalid policy");
  const [version, id, environment, generation, period, start, end, reads, writes, er, ew, rm, wm, calls, ec] = v;
  if (version !== "pfs-policy-v1" || !uuid4(id) || !["dev", "prod"].includes(environment) ||
      !integer(generation, 1, Number.MAX_SAFE_INTEGER) || typeof period !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(period) || !integer(start, 0, Number.MAX_SAFE_INTEGER) ||
      !integer(end, start + 1, Math.min(start + 86400000, Number.MAX_SAFE_INTEGER)) ||
      !integer(reads, 1, 1000) || !integer(writes, 1, 250) || !integer(rm, 1, 16) ||
      !integer(wm, 1, 16) || !integer(er, rm, stop(reads)) || !integer(ew, wm, stop(writes)) ||
      !integer(calls, 10, 2000) || !integer(ec, 1, stop(calls) - 1)) throw Error("Invalid policy");
  return Object.freeze({ id, environment, generation, period, start, end, reads: stop(reads) - er,
    writes: stop(writes) - ew, er, ew, rm, wm, calls: stop(calls) - ec, ec });
}

async function keyFor(secret) {
  if (typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret)) throw Error("Invalid key");
  return crypto.subtle.importKey("raw", unhex(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signMessage(secret, values) {
  const body = canonical(values);
  return body + "\n" + hex(await crypto.subtle.sign("HMAC", await keyFor(secret), enc.encode(body)));
}

async function parseMessage(key, text) {
  if (typeof text !== "string" || enc.encode(text).length > MAX_MESSAGE) throw Error("Invalid message");
  const parts = text.split("\n");
  if (parts.length !== 2 || !/^[0-9a-f]{64}$/.test(parts[1]) ||
      !(await crypto.subtle.verify("HMAC", key, unhex(parts[1]), enc.encode(parts[0])))) throw Error("Invalid message");
  const values = JSON.parse(parts[0]);
  if (!Array.isArray(values) || canonical(values) !== parts[0]) throw Error("Invalid message");
  return values;
}

function validateState(s, p, fingerprint) {
  if (!s || Object.keys(s).sort().join(",") !== "calls,ec,er,ew,fingerprint,last,reads,stopped,writes" ||
      s.fingerprint !== fingerprint || typeof s.stopped !== "boolean" ||
      !integer(s.last, p.start, p.end - 1) || !integer(s.reads, 0, p.reads) ||
      !integer(s.writes, 0, p.writes) || !integer(s.er, 0, p.er) || !integer(s.ew, 0, p.ew) ||
      !integer(s.calls, 0, p.calls) || !integer(s.ec, 0, p.ec)) throw Error("Missing or corrupt state");
}

// Called only inside transactionSync. Replay markers and counters commit
// together; at most hard_stop(calls) distinct nonce rows per fixed interval.
function decide(storage, p, fingerprint, request, now, requireProvisioned) {
  return storage.transactionSync(() => {
    const s = storage.kv.get(STATE_KEY);
    validateState(s, p, fingerprint);
    if (requireProvisioned && storage.kv.get(PROVISION_KEY) !== fingerprint) throw Error("Missing provision marker");
    const [, , , nonce, , action, reads, writes, emergency, issued] = request;
    const marker = "nonce:" + nonce;
    if (!integer(now, p.start, p.end - 1) || now < s.last) {
      // No runtime reset. Clock reversal/expiration is terminal; one latch write.
      if (!s.stopped) storage.kv.put(STATE_KEY, { ...s, stopped: true });
      return false;
    }
    if (!integer(issued, p.start, now) || now - issued >= TTL) return false;
    if (storage.kv.get(marker) !== undefined) return false;
    if (emergency ? s.ec >= p.ec : s.stopped || s.calls >= p.calls) return false;
    const next = { ...s, last: now };
    if (emergency) { next.ec++; next.stopped = true; }
    else next.calls++;
    const dr = reads * p.rm, dw = writes * p.wm;
    let allowed;
    if (emergency) {
      allowed = next.er + dr <= p.er && next.ew + dw <= p.ew;
      if (allowed) { next.er += dr; next.ew += dw; }
    } else {
      allowed = next.reads + dr <= p.reads && next.writes + dw <= p.writes;
      if (allowed && action === "consume") { next.reads += dr; next.writes += dw; }
    }
    storage.kv.put(marker, true);
    storage.kv.put(STATE_KEY, next);
    return allowed;
  });
}

// A bounded, signed exchange. Authentication and schema checks happen before
// storage access. No allow reply escapes before storage.sync() resolves.
export async function validateAdmissionRequest(policyValues, secret, message) {
  const p = validatePolicy(policyValues);
  const fingerprint = await digest(canonical(policyValues));
  const key = await keyFor(secret);
  const r = await parseMessage(key, message);
  const [version, authority, hash, nonce, direction, action, reads, writes, emergency, issued] = r;
  if (r.length !== 10 || version !== PROTOCOL || authority !== p.id || hash !== fingerprint || !uuid4(nonce) ||
      direction !== "request" || typeof emergency !== "boolean" ||
      !integer(issued, p.start, p.end - 1) ||
      !(action === "active" && reads === 0 && writes === 0 && !emergency ||
        action === "consume" && integer(reads, 1, 6) && integer(writes, 0, 5) &&
        (!emergency || reads === 1 && writes === 1))) throw Error("Invalid request");
  return { p, fingerprint, r };
}

export async function exchange(storage, policyValues, secret, message, clock = Date.now, requireProvisioned = false) {
  const { p, fingerprint, r } = await validateAdmissionRequest(policyValues, secret, message);
  const [, authority, hash, nonce, , , , , , issued] = r;
  const now = clock();
  const allowed = decide(storage, p, fingerprint, r, now, requireProvisioned);
  await storage.sync();
  if (!allowed) throw Error("Admission denied");
  const expiry = Math.min(issued + TTL, p.end);
  const confirmed = clock();
  if (!integer(confirmed, now, expiry - 1)) throw Error("Admission expired");
  return signMessage(secret, [PROTOCOL, authority, hash, nonce, "response", await digest(message), "allow", now, expiry]);
}

export async function boundedText(request) {
  const reader = request.body?.getReader();
  if (!reader) throw Error("Missing message");
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_MESSAGE || chunks.length >= 32) throw Error("Message too large");
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return dec.decode(bytes);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// Candidate adapter for a future SQLite-backed DO. Deliberately no public
// Worker router or provisioning path; actual DO runtime acceptance is pending.
export class AdmissionObject {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  async fetch(request) {
    const headers = { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" };
    try {
      if (this.env.PFS_AUTHORITY_ENABLED !== "true" || request.method !== "POST" ||
          new URL(request.url).pathname !== "/v1/admit" || new URL(request.url).search ||
          request.headers.get("content-type") !== "text/plain") throw Error("Disabled");
      const message = await boundedText(request);
      const reply = await exchange(this.ctx.storage, JSON.parse(this.env.PFS_AUTHORITY_POLICY), this.env.PFS_AUTHORITY_SECRET, message);
      return new Response(reply, { status: 200, headers });
    } catch {
      return new Response("Admission denied", { status: 403, headers });
    }
  }
}

// Operator bootstrap uses a different key and protocol. It never upgrades,
// resets, rolls over or repairs an existing object. In particular it must not
// be enabled on a previously used/deleted namespace.
export async function validateBootstrapRequest(policyValues, secret, message, now) {
  const p = validatePolicy(policyValues);
  const fingerprint = await digest(canonical(policyValues));
  const r = await parseMessage(await keyFor(secret), message);
  if (p.environment !== "dev" || r.length !== 6 || r[0] !== "pfs-bootstrap-v1" ||
      r[1] !== p.id || r[2] !== fingerprint || !uuid4(r[3]) || r[4] !== "initialize" ||
      !integer(now, p.start, p.end - 1) || !integer(r[5], p.start, now) ||
      now - r[5] >= TTL) throw Error("Invalid bootstrap request");
  return { p, fingerprint, r };
}

export async function bootstrap(storage, policyValues, secret, message, clock = Date.now) {
  const checked = clock();
  const { p, fingerprint, r } = await validateBootstrapRequest(policyValues, secret, message, checked);
  const now = clock();
  if (!integer(now, checked, Math.min(p.end, r[5] + TTL) - 1)) throw Error("Bootstrap expired");
  storage.transactionSync(() => {
    if (storage.kv.get(STATE_KEY) !== undefined || storage.kv.get(PROVISION_KEY) !== undefined)
      throw Error("Already provisioned");
    storage.kv.put(STATE_KEY, { fingerprint, reads: 0, writes: 0, er: 0, ew: 0,
      calls: 0, ec: 0, stopped: false, last: now });
    storage.kv.put(PROVISION_KEY, fingerprint);
  });
  await storage.sync();
  const confirmed = clock();
  const expiry = Math.min(p.end, r[5] + TTL);
  if (!integer(confirmed, now, expiry - 1)) throw Error("Bootstrap expired");
  return signMessage(secret, [...r.slice(0, 4), "initialized", await digest(message), now, expiry]);
}
