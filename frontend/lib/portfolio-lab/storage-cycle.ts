import { retrievePortrait, storageOriginForSite } from "./storage-direct-delivery";
import { syntheticSmokeBytes } from "./storage-smoke";

const portraitDigest = "19116e747d188589c34e7acfd01c3875b0fa58dec5db5889be78680ea7865905";

/** No implicit start, polling, retries, or continuation after an uncertain result. */
export async function ownerCycle(storage: string, site: string, started: (id: string) => void) {
  if (!storageOriginForSite(site, storage)) throw Error("Invalid origin");
  const id = crypto.randomUUID().replaceAll("-", "");
  let grant = "";
  async function call(op: string) {
    const params = new URLSearchParams({ op });
    if (op === "read" || op === "delete") params.set("asset", id);
    if (op === "read") params.set("variant", "portrait");
    const res = await fetch("/settings/storage/operation?" + params, {
      method: "POST", cache: "no-store", redirect: "error",
      headers: {
        ...(grant ? { "X-PFS-Cycle": grant } : {}),
        ...(op === "upload" ? { "Content-Type": "image/png", "Idempotency-Key": id } : {}),
      },
      body: op === "upload" ? syntheticSmokeBytes() : undefined,
    });
    if (res.status !== (op === "upload" ? 201 : 200)) throw Error("Operation unavailable");
    return res.json();
  }
  const { expires_ms: expiry, grant: token } = await call("owner-ready");
  if (!Number.isSafeInteger(expiry) || expiry - Date.now() < 120_000) throw Error("Window unavailable");
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) throw Error("Invalid cycle");
  grant = token;
  started(id);
  const upload = await call("upload");
  if (upload.asset_id !== id || upload.state !== "ready") throw Error("Upload unverified");
  const blob = await retrievePortrait(storage, site, await call("read"));
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  if (Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("") !== portraitDigest)
    throw Error("Unexpected portrait");
  const deleted = await call("delete");
  if (deleted.asset_id !== id || deleted.state !== "deleted") throw Error("Deletion unverified");
  const result = await call("usage");
  if (result.stopped !== true || result.expires_ms !== expiry || result.usage?.r2_a !== 8 ||
      result.usage?.r2_b !== 4 || result.usage?.calls !== 3 || result.usage?.emergency !== 1)
    throw Error("Usage unverified");
  return result;
}
