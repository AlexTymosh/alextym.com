// One non-resettable, bounded EU data plane. No public bucket, raw keys or S3 credentials.
// The portable controller is exercised using the same interface in local tests.
import { HEADERS, SMOKE_DIGESTS, authenticate, bounded, deny, digest, exact, hash, isSmoke, json, objectName, policy, uuid, validOrigin } from "./managed_protocol.mjs";
const ACTIONS = ["upload", "status", "read", "delete", "usage", "stop"];
const LIMITS = { avatar: 80 * 1024, portrait: 250 * 1024 };
const empty = () => ({ r2_bytes: 0, r2_a: 0, r2_b: 0, calls: 0 });
const key = (p, id, variant) => (isSmoke(p) ? "smoke/" : "account/") + id + "/" + id + "/" + variant + ".webp";
const receipt = a => ({ asset_id: a.id, state: a.state, revision: a.revision });

function decodeVariant(name, data) {
  if (typeof data !== "string" || data.length > Math.ceil(LIMITS[name] / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw Error("Invalid image");
  const raw = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  if (raw.length < 20 || raw.length > LIMITS[name] ||
      String.fromCharCode(...raw.slice(0, 4)) !== "RIFF" ||
      String.fromCharCode(...raw.slice(8, 12)) !== "WEBP" ||
      new DataView(raw.buffer).getUint32(4, true) + 8 !== raw.length) throw Error("Invalid WebP");
  return raw;
}

// A missing journal field or any earlier admission disqualifies the object.
function pristine(state, provisioned, before) {
  return hash(provisioned) &&
    exact(state, ["policyHash", "usage", "emergency", "stopped", "last", "review", "expiry", "smokeAdmissions"]) &&
    state.policyHash === provisioned && exact(state.usage, Object.keys(empty())) &&
    Object.values(state.usage).every(value => value === 0) && state.emergency === 0 &&
    state.stopped === false && exact(state.smokeAdmissions, []) &&
    [state.last, state.review, state.expiry].every(Number.isSafeInteger) &&
    state.review > 0 && state.last >= state.review && state.last < state.expiry &&
    state.expiry <= state.review + 1_800_000 && state.expiry <= before;
}

export class ManagedController {
  constructor(storage, bucket) { this.storage = storage; this.bucket = bucket; }
  // Synchronous SQLite transaction commits before any external await.
  tx(fn) { return this.storage.transactionSync(() => fn(this.storage.kv)); }
  async sync() { await this.storage.sync(); }
  async execute({ p, msg, nonce, now }) {
    const smoke = isSmoke(p);
    // The immutable cap/identity survives a separately reviewed lease extension.
    // The persisted review timestamp prevents rolling back to an older plan.
    const policyHash = await digest(new TextEncoder().encode(JSON.stringify([
      p.v, p.epoch, p.account_scope, p.a_multiplier, p.b_multiplier, p.actors,
      ...["r2_bytes", "r2_a", "r2_b", "calls"].map(k => p.allocation[k]),
    ])));
    if (msg.action === "handoff" || msg.action === "final-handoff") {
      const final = msg.action === "final-handoff";
      // No reset or new epoch. All prior journals must be intact. Never
      // carry an admission, asset, ambiguous attempt or stop into a new window.
      if (p.v !== 5 || this.bucket || !exact(msg, ["epoch", "action", "review", "expiry"]) ||
          msg.epoch !== p.epoch || now < p.observed_ms || now >= p.expires_ms ||
          now - p.observed_ms > 900_000) return deny();
      const response = this.tx(s => {
        const entries = new Map(s.list({ limit: 5 }));
        const state = entries.get("state"), history = entries.get("smoke-recovery-history");
        const earlier = entries.get("smoke-host-handoff");
        if (entries.size !== (final ? 4 : 3) || entries.get("provisioned") !== policyHash ||
            !pristine(state, policyHash, p.observed_ms) || state.review !== msg.review ||
            state.expiry !== msg.expiry || !exact(history, ["version", "state", "provisioned"]) ||
            history.version !== 4 || history.provisioned === policyHash ||
            (final && (!exact(earlier, ["version", "state"]) || earlier.version !== 5 ||
              !pristine(earlier.state, policyHash, state.review))) ||
            !pristine(history.state, history.provisioned, final ? earlier.state.review : state.review)) return deny();
        // One additional window is available only after an entirely unused,
        // expired handoff. An extra/unknown key permanently denies another.
        s.put(final ? "smoke-final-handoff" : "smoke-host-handoff", { version: 5, state });
        s.put("state", { ...state, review: p.observed_ms, expiry: p.expires_ms, last: now });
        return json({ handed_off: true, expires_ms: p.expires_ms });
      });
      await this.sync();
      return response;
    }
    if (msg.action === "bootstrap") {
      if (!exact(msg, ["epoch", "action"])) return deny();
      const response = this.tx(s => {
        if (p.v === 5) {
          // Recovery is not a retry or namespace reset: only the expired,
          // bootstrap-only v4 state is eligible. Enumerate at most three keys
          // to reject any ticket, asset or previous recovery, even if counters
          // are inconsistent. Preserve the complete old journal permanently.
          const entries = new Map(s.list({ limit: 3 }));
          const prior = entries.get("state"), priorHash = entries.get("provisioned");
          if (entries.size !== 2 || priorHash === policyHash ||
              !pristine(prior, priorHash, p.observed_ms) || now < p.observed_ms) return deny();
          s.put("smoke-recovery-history", { version: 4, provisioned: priorHash, state: prior });
        } else if (s.get("provisioned") !== undefined || s.get("state") !== undefined ||
            s.get("smoke-recovery-history") !== undefined) return deny();
        s.put("provisioned", policyHash);
        s.put("state", { policyHash, usage: empty(), emergency: 0, stopped: false, last: now, review: p.observed_ms, expiry: p.expires_ms,
          ...(smoke ? { smokeAdmissions: {} } : {}) });
        return json({ initialized: true });
      });
      await this.sync();
      return response;
    }
    // Prepare bounded image bytes + digests before the reservation, without R2.
    let objects = null;
    if (msg.action === "upload") {
      if (!exact(msg, ["epoch", "action", "ticket", "owner", "asset", "variants"]) ||
          !exact(msg.variants, Object.keys(LIMITS))) return deny();
      objects = [];
      for (const name of Object.keys(LIMITS)) {
        const bytes = decodeVariant(name, msg.variants[name]);
        const sha = await digest(bytes);
        if (smoke && (bytes.length > 4096 || sha !== SMOKE_DIGESTS[name])) return deny();
        objects.push({ name, bytes, size: bytes.length, digest: sha });
      }
    }
    const plan = this.tx(s => {
      const state = s.get("state");
      if (!state || s.get("provisioned") !== policyHash || state.policyHash !== policyHash ||
          (p.v === 5 && s.get("smoke-recovery-history")?.version !== 4)) return { response: deny() };
      if (p.observed_ms < state.review || p.expires_ms < state.expiry) return { response: deny() };
      if (p.observed_ms !== state.review) {
        if (smoke || now - p.observed_ms > 900_000 || state.stopped || p.expires_ms <= state.expiry) return { response: deny() };
        state.review = p.observed_ms; state.expiry = p.expires_ms;
        s.put("state", state);
      } else if (p.expires_ms !== state.expiry) return { response: deny() };
      if (now < state.last || now >= p.expires_ms) {
        if (!state.stopped) { state.stopped = true; s.put("state", state); }
        // A trusted operator may still latch a stop externally by disabling the binding.
        return { response: deny() };
      }
      state.last = now;
      if (msg.action === "admit") {
        if (!exact(msg, ["epoch", "action", "operation"]) || !ACTIONS.includes(msg.operation) ||
            s.get("ticket:" + nonce) !== undefined) return { response: deny() };
        // Every smoke operation is one-attempt, including a failed identity,
        // with a second usage inspection allowed only after durable stop.
        if (smoke) {
          const prior = state.smokeAdmissions?.[msg.operation] ?? 0;
          if (prior >= 1 && !(msg.operation === "usage" && prior === 1 && state.stopped))
            return { response: deny(429) };
        }
        if (msg.operation === "stop" || (msg.operation === "usage" && (state.stopped || state.usage.calls >= p.stop.calls - 2 || ["r2_bytes", "r2_a", "r2_b"].some(k => state.usage[k] >= p.stop[k])))) {
          if (state.emergency >= 2) return { response: deny(429) };
          state.emergency++;
        } else {
          if (state.stopped || state.usage.calls >= p.stop.calls - 2 ||
              ["r2_bytes", "r2_a", "r2_b"].some(k => state.usage[k] >= p.stop[k])) return { response: deny(429) };
          state.usage.calls++;
        }
        if (smoke) state.smokeAdmissions[msg.operation] = (state.smokeAdmissions[msg.operation] ?? 0) + 1;
        s.put("ticket:" + nonce, { operation: msg.operation, expires: Math.min(now + 120_000, p.expires_ms), consumed: false });
        s.put("state", state);
        return { response: json({ ticket: nonce }) };
      }
      if (!ACTIONS.includes(msg.action) || !uuid(msg.ticket) || !hash(msg.owner) ||
          (msg.action !== "upload" && !exact(msg, msg.action === "read" ?
            ["epoch", "action", "ticket", "owner", "asset", "variant"] :
            ["epoch", "action", "ticket", "owner", ...(["status", "delete"].includes(msg.action) ? ["asset"] : [])])))
        return { response: deny() };
      const ticket = s.get("ticket:" + msg.ticket);
      if (!ticket || ticket.consumed || ticket.operation !== msg.action || now >= ticket.expires)
        return { response: deny() };
      // One admitted authentication/operation, never refunded even on denial.
      s.put("ticket:" + msg.ticket, { ...ticket, consumed: true });
      s.put("state", state);
      // Every actor is authenticated by the host and must be in the immutable reviewed cohort.
      // The first hash is the pinned Owner; no other actor can see usage or stop the plane.
      if (!p.actors.includes(msg.owner) ||
          (["usage", "stop"].includes(msg.action) && msg.owner !== p.actors[0])) return { response: deny(404) };
      if (msg.action === "stop") {
        state.stopped = true; s.put("state", state);
        return { response: json({ stopped: true }) };
      }
      if (msg.action === "usage") return { response: json({ usage: { ...state.usage, emergency: state.emergency }, stop: p.stop, stopped: state.stopped, expires_ms: p.expires_ms }) };
      if (state.stopped) return { response: deny() };
      if (["upload", "read", "delete"].includes(msg.action) &&
          ["r2_bytes", "r2_a", "r2_b"].some(k => state.usage[k] >= p.stop[k])) return { response: deny(429) };
      if (!uuid(msg.asset)) return { response: deny() };
      const assetKey = "asset:" + msg.asset;
      const asset = s.get(assetKey);
      if (asset && asset.owner !== msg.owner) return { response: deny(404) };
      if (msg.action === "status") return { response: asset ? json(receipt(asset)) : deny(404) };
      const cost = empty();
      let next = asset;
      if (msg.action === "upload") {
        if (asset) return { response: deny(409) }; // never repeat an ambiguous attempt
        cost.r2_a = objects.length * p.a_multiplier;
        cost.r2_bytes = objects.reduce((sum, object) => sum + object.size, 0);
        next = { id: msg.asset, owner: msg.owner, revision: 0, state: "processing",
          variants: objects.map(({ name, size, digest }) => ({ name, size, digest })) };
      } else if (msg.action === "read") {
        if (!asset || asset.state !== "ready" || !Object.hasOwn(LIMITS, msg.variant) || (smoke && msg.variant !== "portrait")) return { response: deny(404) };
        cost.r2_b = p.b_multiplier;
      } else if (msg.action === "delete") {
        if (!asset || !["ready", "uncertain"].includes(asset.state)) return { response: deny(404) };
        // R2 deletion is free. Ordinary calls remain bounded; no automatic retry or release of bytes.
        next = { ...asset, state: "deleting", revision: asset.revision + 1 };
      }
      for (const metric of ["r2_bytes", "r2_a", "r2_b"]) {
        if (state.usage[metric] + cost[metric] > p.stop[metric]) {
          state.stopped = true; s.put("state", state);
          return { response: deny(429) };
        }
      }
      for (const metric of ["r2_bytes", "r2_a", "r2_b"]) state.usage[metric] += cost[metric];
      s.put("state", state);
      if (msg.action !== "read") s.put(assetKey, next);
      return { assetKey, asset: next };
    });
    await this.sync();
    if (plan.response) return plan.response;
    const assertActive = () => {
      // Stop between operations; an already dispatched provider call may finish.
      const s = this.storage.kv.get("state");
      if (!s || s.stopped || s.review !== p.observed_ms || Date.now() >= p.expires_ms || Date.now() < s.last) throw Error("Stopped");
    };
    try {
      if (msg.action === "upload") {
        for (const object of objects) {
          assertActive();
          const result = await this.bucket.put(key(p, msg.asset, object.name), object.bytes, {
            onlyIf: new Headers({ "if-none-match": "*" }), storageClass: "Standard",
            httpMetadata: { contentType: "image/webp" },
            customMetadata: { sha256: object.digest },
          });
          if (!result || result.size !== object.size) throw Error("Unknown write result");
        }
        assertActive();
        const ready = { ...plan.asset, state: "ready", revision: 1 };
        this.tx(s => s.put(plan.assetKey, ready));
        await this.sync();
        return json(receipt(ready), 201);
      }
      if (msg.action === "read") {
        assertActive();
        const variant = plan.asset.variants.find(v => v.name === msg.variant);
        const result = await this.bucket.get(key(p, msg.asset, msg.variant));
        if (!result || result.size !== variant.size || result.customMetadata?.sha256 !== variant.digest ||
            result.httpMetadata?.contentType !== "image/webp") {
          if (result?.body) await result.body.cancel().catch(() => {});
          throw Error("Invalid read");
        }
        const bytes = await bounded(new Response(result.body), variant.size);
        if (bytes.length !== variant.size || await digest(bytes) !== variant.digest) throw Error("Invalid read digest");
        assertActive();
        // A concurrent revoke must not serve an already-read object.
        if (this.storage.kv.get(plan.assetKey)?.state !== "ready") return deny(404);
        return new Response(bytes, { headers: { ...HEADERS, "content-type": "image/webp" } });
      }
      for (const variant of plan.asset.variants) {
        assertActive();
        await this.bucket.delete(key(p, msg.asset, variant.name));
      }
      const deleted = { ...plan.asset, state: "deleted", revision: plan.asset.revision + 1 };
      this.tx(s => {
        s.put(plan.assetKey, deleted);
        if (smoke) {
          const state = s.get("state");
          state.stopped = true;
          s.put("state", state);
        }
      });
      await this.sync();
      return json(receipt(deleted));
    } catch {
      // Unknown upload or deletion outcome is quarantined. No automatic replay.
      if (msg.action !== "read") this.tx(s => s.put(plan.assetKey, {
        ...plan.asset, state: msg.action === "delete" ? "delete-uncertain" : "uncertain", revision: plan.asset.revision + 1,
      }));
      // Freeze globally on unexpected provider response.
      this.tx(s => { const state = s.get("state"); state.stopped = true; s.put("state", state); });
      await this.sync();
      return deny(503);
    }
  }
}

// Cloud uses the actual EU namespace and the canonical fixed object identity.
// Local workerd deliberately cannot provide jurisdiction, so tests use a
// separate test-only entrypoint with isolated synthetic namespace selection.
export const euNamespace = env => env.PFS_MANAGED_DO.jurisdiction("eu");
export const matchesEuObject = (ctx, env) =>
  ctx.id.jurisdiction === "eu" && ctx.id.equals(euNamespace(env).idFromName(objectName(policy(env))));

function cors(response, env) {
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", env.PFS_SITE_ORIGIN);
  headers.set("vary", "Origin");
  headers.set("referrer-policy", "no-referrer");
  return new Response(response.body, { status: response.status, headers });
}

export function createManagedWorker(selectNamespace, accessContext = ctx => ctx?.access) {
  return {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      const direct = url.pathname === "/v3/delivery" && request.headers.get("origin") === env.PFS_SITE_ORIGIN;
      try {
        if (!hash(env.PFS_ACCESS_AUD) || !validOrigin(env) || url.origin !== "https://" + env.PFS_MANAGED_HOST || url.search ||
            !["probe", "bootstrap", "handoff", "serve"].includes(env.PFS_MANAGED_MODE)) return deny();
        // The service hostname is behind Access except one exact public path. Browser delivery
        // has no Access login/cookie; it accepts a short-lived signed read permit.
        if (!direct) {
          if (!["/v3/service/probe", "/v3/service/managed"].includes(url.pathname)) return deny();
          const access = accessContext(ctx, env);
          if (access?.aud !== env.PFS_ACCESS_AUD) return deny();
          if (env.PFS_MANAGED_MODE === "probe" && url.pathname === "/v3/service/probe" && request.method === "GET")
            return json({ authenticated: true, mode: "probe" });
          if (url.pathname !== "/v3/service/managed") return deny();
        }
        if (env.PFS_MANAGED_MODE === "probe") return direct ? cors(deny(), env) : deny();
        let canonical = request;
        if (direct) {
          // No Firebase credentials, cookies, URL parameters, service secrets or
          // arbitrary file locator. Origin is a browser guard, not authentication.
          if (env.PFS_MANAGED_MODE !== "serve" || request.method !== "POST" ||
              request.headers.get("content-type")?.toLowerCase() !== "text/plain;charset=utf-8" ||
              request.headers.has("content-encoding")) return cors(deny(), env);
          const envelope = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await bounded(request, 4096)));
          if (!exact(envelope, ["body", "time", "nonce", "signature"]) ||
              !Object.values(envelope).every(value => typeof value === "string")) return cors(deny(), env);
          canonical = new Request("https://" + env.PFS_MANAGED_HOST + "/v3/service/managed", {
            method: "POST", headers: { "content-type": "application/json", "x-pfs-time": envelope.time,
              "x-pfs-nonce": envelope.nonce, "x-pfs-signature": envelope.signature }, body: envelope.body,
          });
        }
        const { bytes, msg, p, now } = await authenticate(canonical, env);
        // Reject invalid public requests before any DO invocation. All valid
        // replays still count as ingress; the DO consumes each ticket just once.
        if ((msg.action === "read") !== direct) return direct ? cors(deny(), env) : deny();
        if (direct && (now >= p.expires_ms || !exact(msg, ["epoch", "action", "ticket", "owner", "asset", "variant"]) ||
            !uuid(msg.ticket) || !uuid(msg.asset) || !p.actors.includes(msg.owner) || !Object.hasOwn(LIMITS, msg.variant) ||
            (isSmoke(p) && msg.variant !== "portrait")))
          return cors(deny(), env);
        const ns = selectNamespace(env);
        const stub = ns.get(ns.idFromName(objectName(p)), { retry: { maxRetries: 0 } });
        const headers = new Headers({ "content-type": "application/json" });
        for (const name of ["x-pfs-time", "x-pfs-nonce", "x-pfs-signature"])
          headers.set(name, canonical.headers.get(name));
        const response = await stub.fetch(new Request("https://managed.invalid/v1/managed", {
          method: "POST", headers, body: bytes,
        }));
        if (direct) return cors(response, env);
        if (response.headers.get("content-type") !== "application/json") {
          await response.body?.cancel();
          return deny();
        }
        return response;
      } catch { return direct ? cors(deny(), env) : deny(); }
    },
  };
}

export default createManagedWorker(euNamespace);

export class ManagedObjectAdapter {
  constructor(ctx, env, matchesObject = matchesEuObject) {
    this.ctx = ctx; this.env = env; this.matchesObject = matchesObject;
  }
  async fetch(request) {
    try {
      if (!this.matchesObject(this.ctx, this.env)) return deny();
      const input = await authenticate(request, this.env, true);
      if (input.p.v === 5 && input.msg.action === "bootstrap" && this.env.PFS_MEDIA)
        return deny();
      return await new ManagedController(this.ctx.storage, this.env.PFS_MEDIA).execute(input);
    } catch { return deny(); }
  }
}
