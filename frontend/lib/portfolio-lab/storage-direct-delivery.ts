// The storage domain is configured by the operator, never by a permit or query parameter.
export function storageOriginForSite(site: string, storage: string): string | null {
  try {
    const url = new URL(storage);
    const siteUrl = new URL(site);
    if (site !== siteUrl.origin || storage !== url.origin || url.protocol !== "https:" ||
        siteUrl.protocol !== "https:" || siteUrl.port || url.port ||
        url.hostname !== "storage." + siteUrl.hostname ||
        !/^storage\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(url.hostname) ||
        /\.(workers\.dev|pages\.dev|vercel\.app|onrender\.com)$/.test(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}

export function validDeliveryPermit(value: unknown): value is { body: string; time: string; nonce: string; signature: string } {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== "body,nonce,signature,time") return false;
  const permit = value as Record<string, unknown>;
  return typeof permit.body === "string" && permit.body.length <= 2048 &&
    typeof permit.time === "string" && /^\d{13}$/.test(permit.time) &&
    typeof permit.nonce === "string" && /^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/.test(permit.nonce) &&
    typeof permit.signature === "string" && /^[0-9a-f]{64}$/.test(permit.signature);
}

export async function retrievePortrait(storage: string, site: string, permit: unknown): Promise<Blob> {
  const origin = storageOriginForSite(site, storage);
  if (!origin || !validDeliveryPermit(permit)) throw new Error("Invalid delivery permit");
  // Simple credentialed POST; the Access cookie stays on the dedicated hostname.
  // Never send Firebase credentials or service secrets to this origin.
  const result = await fetch(origin + "/v2/delivery", {
    method: "POST", body: JSON.stringify(permit), credentials: "include",
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  if (!result.ok || result.headers.get("content-type") !== "image/webp" || !result.body)
    throw new Error("Storage unavailable");
  const reader = result.body.getReader();
  const max = 250 * 1024;
  const bytes = new Uint8Array(max);
  let total = 0;
  try {
    for (let count = 0; ; count++) {
      const { done, value } = await reader.read();
      if (done) break;
      if (count >= 1024 || value.byteLength > max - total) throw new Error("Image too large");
      bytes.set(value, total); total += value.byteLength;
    }
    if (total < 20) throw new Error("Invalid image");
    return new Blob([bytes.slice(0, total)], { type: "image/webp" });
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
