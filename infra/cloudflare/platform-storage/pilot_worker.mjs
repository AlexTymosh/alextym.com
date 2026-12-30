// Dev-only control plane candidate. No R2 binding, file data or production route.
// Normal and bootstrap modes are mutually exclusive; neither is enabled by default.
import { bootstrap, boundedText, exchange, validateAdmissionRequest, validateBootstrapRequest, validatePolicy } from "./admission.mjs";

export const OBJECT_NAME = "platform-storage-admission-dev-v1";
const HEADERS = { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" };
const deny = () => new Response("Admission denied", { status: 403, headers: HEADERS });

const workerHost = /^platform-storage-admission-dev\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/;

async function parse(request, env, internal = false) {
  const path = new URL(request.url);
  const mode = env.PFS_PILOT_MODE;
  if (path.protocol !== "https:" || path.port || path.username || path.password ||
      typeof env.PFS_PILOT_HOST !== "string" || !workerHost.test(env.PFS_PILOT_HOST) ||
      path.hostname !== (internal ? "authority.invalid" : env.PFS_PILOT_HOST)) throw Error("Invalid origin");
  if (env.PFS_AUTHORITY_ENABLED !== "true" ||
      !["bootstrap", "admit"].includes(mode) ||
      request.method !== "POST" ||
      path.pathname !== "/v1/" + mode || path.search ||
      request.headers.get("content-type") !== "text/plain" ||
      request.headers.has("content-encoding")) throw Error("Disabled");
  const length = request.headers.get("content-length");
  if (length !== null && (!/^[1-9][0-9]{0,3}$/.test(length) || Number(length) > 1024))
    throw Error("Invalid body length");
  const policy = JSON.parse(env.PFS_AUTHORITY_POLICY);
  if (validatePolicy(policy).environment !== "dev") throw Error("Development only");
  if (typeof env.PFS_AUTHORITY_SECRET !== "string" || !/^[0-9a-f]{64}$/.test(env.PFS_AUTHORITY_SECRET))
    throw Error("Invalid authority key");
  const message = await boundedText(request);
  if (length !== null && Number(length) !== new TextEncoder().encode(message).length)
    throw Error("Invalid body length");
  if (mode === "bootstrap") {
    if (env.PFS_BOOTSTRAP_SECRET === env.PFS_AUTHORITY_SECRET) throw Error("Separate key required");
    await validateBootstrapRequest(policy, env.PFS_BOOTSTRAP_SECRET, message, Date.now());
  } else {
    // The authoritative transaction handles expiry and clock reversal,
    // including its durable stop latch. Do not hide those events at ingress.
    await validateAdmissionRequest(policy, env.PFS_AUTHORITY_SECRET, message);
  }
  return { mode, policy, message };
}

// Always authenticate before creating a DO stub. No request-derived object name,
// external fetch, retry, CORS, or alternative route. Public ingress still consumes
// Worker capacity; valid replay/denials may consume DO capacity.
export default {
  async fetch(request, env) {
    try {
      const { mode, message } = await parse(request, env);
      const id = env.PFS_AUTHORITY.idFromName(OBJECT_NAME);
      const stub = env.PFS_AUTHORITY.get(id);
      return await stub.fetch(new Request("https://authority.invalid/v1/" + mode, {
        method: "POST", headers: { "content-type": "text/plain" }, body: message,
      }));
    } catch {
      return deny();
    }
  },
};

export class PilotAdmissionObject {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
  }

  async fetch(request) {
    try {
      // Verify again inside the authority; the bootstrap key is never accepted
      // for admission. A separate provision marker guards missing state.
      const { mode, policy, message } = await parse(request, this.env, true);
      const reply = mode === "bootstrap"
        ? await bootstrap(this.storage, policy, this.env.PFS_BOOTSTRAP_SECRET, message)
        : await exchange(this.storage, policy, this.env.PFS_AUTHORITY_SECRET, message, Date.now, true);
      return new Response(reply, { status: 200, headers: HEADERS });
    } catch {
      return deny();
    }
  }
}
