// Separate finite account pilot. The old signed local microtest remains retired.
export const NAME = "platform-storage-managed-v1";
// Separate fixed object in the SAME reviewed namespace; no runtime reset,
// replacement, arbitrary name or provisioning of the account-pilot object.
export const SMOKE_NAME = "platform-storage-owner-smoke-v1";
export const SMOKE_CAPS = { r2_bytes: 16 * 1024, r2_a: 20, r2_b: 20, calls: 10 };
export const SMOKE_DIGESTS = {
  avatar: "187db55200e6250531aecb296df49f486e745db1dafe44967275b02a6cc5d52f",
  portrait: "19116e747d188589c34e7acfd01c3875b0fa58dec5db5889be78680ea7865905",
};
export const isSmoke = p => p?.v === 4 || p?.v === 5;
export const objectName = p => isSmoke(p) ? SMOKE_NAME : NAME;
export const MAX_BODY = 500_000;
export const HEADERS = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const hex = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
export const digest = async bytes => hex(await crypto.subtle.digest("SHA-256", bytes));
export const uuid = s => typeof s === "string" && /^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/.test(s);
export const hash = s => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
export const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...HEADERS, "content-type": "application/json" },
});
export const deny = (status = 403) => json({ error: "Storage unavailable or denied" }, status);
export function exact(obj, keys) {
  return !!obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).sort().join(",") === [...keys].sort().join(",");
}
const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
export function validActors(actors) {
  return Array.isArray(actors) && actors.length >= 1 && actors.length <= 8 &&
    actors.every(hash) && new Set(actors).size === actors.length &&
    actors.slice(1).join(",") === actors.slice(1).sort().join(",");
}
export function policy(env) {
  const p = JSON.parse(env.PFS_MANAGED_PLAN);
  const smoke = isSmoke(p);
  const caps = smoke ? SMOKE_CAPS : { r2_bytes: 16 * 1024 * 1024, r2_a: 200, r2_b: 500, calls: 100 };
  if (!exact(p, ["v", "epoch", "account_scope", "observed_ms", "expires_ms", "allocation", "stop", "a_multiplier", "b_multiplier", "actors"]) ||
      (!smoke && p.v !== 3) || !validActors(p.actors) || (smoke && p.actors.length !== 1) || !uuid(p.epoch) || !hash(p.account_scope) ||
      !integer(p.observed_ms, 1, Number.MAX_SAFE_INTEGER) ||
      !integer(p.expires_ms, p.observed_ms + 1, p.observed_ms + (smoke ? 1_800_000 : 86_400_000)) ||
      !integer(p.a_multiplier, 1, 100) || !integer(p.b_multiplier, 1, 100) ||
      !exact(p.allocation, Object.keys(caps)) || !exact(p.stop, Object.keys(caps))) throw Error("Invalid policy");
  for (const k of Object.keys(caps)) {
    if (!integer(p.allocation[k], 1, caps[k]) || p.stop[k] !== Math.floor(p.allocation[k] * 90 / 100))
      throw Error("Invalid allocation");
  }
  if (smoke) {
    if (Object.keys(caps).some(k => p.allocation[k] !== caps[k]) ||
        p.a_multiplier !== 4 || p.b_multiplier !== 4) throw Error("Invalid synthetic smoke caps");
  } else if (p.stop.calls !== 90 || p.stop.r2_bytes < 330 * 1024 ||
      p.stop.r2_a < 2 * p.a_multiplier || p.stop.r2_b < p.b_multiplier) throw Error("Insufficient plan");
  return p;
}
export async function bounded(request, maximum = MAX_BODY) {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^[1-9][0-9]{0,6}$/.test(length) || Number(length) > maximum))
    throw Error("Body too large");
  if (!request.body) throw Error("Missing body");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (let count = 0; ; count++) {
      const { done, value } = await reader.read();
      if (done) break;
      if (count >= 1024 || value.byteLength > maximum - total) throw Error("Body too large");
      total += value.byteLength;
      chunks.push(value);
    }
    if (!total || (length !== null && Number(length) !== total)) throw Error("Invalid length");
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } finally {
    // Cancel incomplete streams; no extra provider operations.
    try { await reader.cancel(); } catch { /* fail closed */ }
    reader.releaseLock();
  }
}
export async function sign(key, timestamp, nonce, body) {
  if (!hash(key) || !uuid(nonce)) throw Error("Invalid signing inputs");
  const raw = Uint8Array.from(key.match(/../g), n => parseInt(n, 16));
  const k = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, encoder.encode(
    "pfs-managed-v3\n" + timestamp + "\n" + nonce + "\n" + await digest(body)
  )));
}
const equal = (a, b) => {
  if (!hash(a) || !hash(b)) return false;
  let result = 0;
  for (let i = 0; i < 64; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
};
export function validOrigin(env) {
  const host = env.PFS_MANAGED_HOST ?? "";
  const site = env.PFS_SITE_ORIGIN ?? "";
  return /^storage\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host) &&
    site === "https://" + host.slice(8) &&
    !/\.(workers\.dev|pages\.dev|vercel\.app|onrender\.com)$/.test(host);
}
export async function authenticate(request, env, internal = false) {
  const url = new URL(request.url);
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.search ||
      url.hostname !== (internal ? "managed.invalid" : env.PFS_MANAGED_HOST) ||
      !validOrigin(env) ||
      url.pathname !== (internal ? "/v1/managed" : "/v3/service/managed") || request.method !== "POST" ||
      request.headers.get("content-type") !== "application/json" || request.headers.has("content-encoding"))
    throw Error("Invalid ingress");
  const mode = env.PFS_MANAGED_MODE;
  const control = mode === "bootstrap" || mode === "handoff";
  if (!control && mode !== "serve") throw Error("Disabled");
  const p = policy(env);
  const now = Date.now();
  if (now < p.observed_ms || (isSmoke(p) && now >= p.expires_ms) ||
      (control && (now >= p.expires_ms || now - p.observed_ms > 900_000)))
    throw Error("Review expired");
  const ts = request.headers.get("x-pfs-time");
  const nonce = request.headers.get("x-pfs-nonce");
  const sig = request.headers.get("x-pfs-signature");
  if (!/^\d{13}$/.test(ts ?? "") || Math.abs(now - Number(ts)) > 30_000 || !uuid(nonce) || !hash(sig))
    throw Error("Invalid request");
  if (!hash(env.PFS_MANAGED_KEY) || (control &&
      (!hash(env.PFS_MANAGED_BOOTSTRAP_KEY) || env.PFS_MANAGED_KEY === env.PFS_MANAGED_BOOTSTRAP_KEY)))
    throw Error("Invalid keys");
  const bytes = await bounded(request);
  const key = control ? env.PFS_MANAGED_BOOTSTRAP_KEY : env.PFS_MANAGED_KEY;
  if (!equal(sig, await sign(key, ts, nonce, bytes))) throw Error("Signature denied");
  const msg = JSON.parse(decoder.decode(bytes));
  if (!msg || msg.epoch !== p.epoch || (mode === "bootstrap") !== (msg.action === "bootstrap") ||
      (mode === "handoff") !== (msg.action === "handoff" || msg.action === "final-handoff") ||
      (mode === "handoff" && (p.v !== 5 || env.PFS_MEDIA)))
    throw Error("Release mismatch");
  return { p, now, nonce, msg, bytes };
}
