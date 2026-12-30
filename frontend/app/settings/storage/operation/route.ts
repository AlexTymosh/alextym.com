import { preparedBinding, preparedOwner } from "../../../../lib/portfolio-lab/storage-owner-readiness";
import { labSession } from "../../../../lib/portfolio-lab/project-access-server";
import { NextRequest, NextResponse } from "next/server";
import { LAB_SESSION_COOKIE, isLabEnabled, getOwnerUid } from "../../../../lib/portfolio-lab/firebase-server";
import { storageOriginForSite } from "../../../../lib/portfolio-lab/storage-direct-delivery";
import { matchesSyntheticSmoke, storagePilotMode, syntheticSmokeBytes } from "../../../../lib/portfolio-lab/storage-smoke";
import { hasSameOrigin } from "../../../../lib/portfolio-lab/session-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 4 * 1024 * 1024;
const uuid = /^[0-9a-f]{32}$|^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const denied = (status: number) => NextResponse.json({ detail: "Storage request denied or unavailable" }, { status, headers });

async function bounded(body: ReadableStream<Uint8Array> | null, limit: number): Promise<ArrayBuffer> {
  if (!body) throw new Error("Missing body");
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (chunks.length >= 1024 || value.byteLength > limit - total) throw new Error("Body too large");
      chunks.push(value);
      total += value.byteLength;
    }
    const buffer = new ArrayBuffer(total);
    const bytes = new Uint8Array(buffer);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return buffer;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

// No caller-provided backend URL, authorization header, arbitrary path or UID.
// The backend independently verifies current admission, immutable cohort and admin rights.
export async function POST(request: NextRequest) {
  const mode = storagePilotMode(process.env.PLATFORM_STORAGE_ACCOUNT_PILOT_UI, process.env.PLATFORM_STORAGE_ACCOUNT_SMOKE_UI);
  const prepared = preparedOwner(process.env);
  if (!isLabEnabled() || (!prepared && (!mode || (process.env.PFS_PREPARE_OWNER_SMOKE ?? "false") !== "false"))) return denied(404);
  const smoke = prepared || mode === "smoke";
  const maxBody = smoke ? syntheticSmokeBytes().byteLength : MAX_BODY;
  if (!hasSameOrigin(request) || !storageOriginForSite(process.env.PFS_SITE_ORIGIN || "", process.env.PLATFORM_STORAGE_ACCOUNT_PILOT_ORIGIN || "") ||
      request.headers.get("origin") !== process.env.PFS_SITE_ORIGIN) return denied(403);
  const session = request.cookies.get(LAB_SESSION_COOKIE)?.value;
  const op = request.nextUrl.searchParams.get("op");
  const asset = request.nextUrl.searchParams.get("asset") || "";
  const variant = request.nextUrl.searchParams.get("variant");
  let path = "";
  let method = "GET";
  let body: ArrayBuffer | undefined;
  const upstreamHeaders = new Headers();
  try {
    if (prepared && op === "host-check") {
      const command = request.headers.get("x-pfs-command") || "";
      const signature = request.headers.get("x-pfs-proof") || "";
      const binding = preparedBinding(process.env, command);
      if (!binding || !/^[a-f0-9]{64}$/.test(signature) || (request.headers.get("content-length") ?? "0") !== "0" || session) return denied(403);
      upstreamHeaders.set("x-pfs-command", command);
      upstreamHeaders.set("x-pfs-proof", signature);
      upstreamHeaders.set("x-pfs-binding", binding);
    } else {
      if (!session || session.length > 8192 || !/^[\x21-\x7e]+$/.test(session)) return denied(401);
      if (prepared && op === "owner-ready" && (await labSession(session))?.uid !== getOwnerUid()) return denied(403);
      if (prepared && op !== "owner-ready") {
        const grant = request.headers.get("x-pfs-cycle") || "";
        if (!/^[a-f0-9]{64}$/.test(grant)) return denied(403);
        upstreamHeaders.set("x-pfs-cycle", grant);
      }
      upstreamHeaders.set("Authorization", "FirebaseSession " + session);
    }
    if (prepared && (op === "host-check" || op === "owner-ready")) {
      path = "/" + op; method = "POST";
    } else if (op === "upload") {
      const type = request.headers.get("content-type") || "";
      const id = request.headers.get("idempotency-key") || "";
      const length = request.headers.get("content-length");
      if (!["image/webp", "image/png", "image/jpeg"].includes(type) || !uuid.test(id) ||
          request.headers.has("content-encoding") || (length && (!/^\d+$/.test(length) || Number(length) > maxBody))) return denied(422);
      path = "/uploads"; method = "POST";
      upstreamHeaders.set("Content-Type", type);
      upstreamHeaders.set("Idempotency-Key", id);
      body = await bounded(request.body, maxBody);
      if (smoke && (type !== "image/png" || !matchesSyntheticSmoke(body))) return denied(422);
    } else if (op === "usage") {
      path = "/admin/usage";
    } else if (op === "stop") {
      path = "/admin/stop"; method = "POST";
    } else if (uuid.test(asset)) {
      path = "/assets/" + asset;
      if (op === "read" && (variant === "portrait" || (!smoke && variant === "avatar"))) { path += "/variants/" + variant + "/delivery"; method = "POST"; }
      else if (op === "delete") method = "DELETE";
      else if (op !== "status") return denied(422);
    } else return denied(422);
    const origin = new URL(process.env.BACKEND_ORIGIN || "");
    if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash ||
        (origin.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && origin.protocol === "http:" && ["127.0.0.1", "localhost"].includes(origin.hostname)))) return denied(503);
    const upstream = await fetch(origin.origin + "/api/platform/files/v1" + path, {
      method, headers: upstreamHeaders, body, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(25_000),
    });
    if (!upstream.ok) return denied([401, 403, 404, 409, 413, 415, 422, 429].includes(upstream.status) ? upstream.status : 503);
    const media = upstream.headers.get("content-type")?.split(";")[0];
    if (media !== "application/json") return denied(503);
    const data = await bounded(upstream.body, 4096);
    return new NextResponse(data, { status: upstream.status, headers: { ...headers, "Content-Type": media } });
  } catch {
    return denied(503); // no automatic retry or provider error disclosure
  }
}
