import { NextRequest, NextResponse } from "next/server";
import { getLabAdminAuth, getOwnerUid, isLabEnabled, LAB_SESSION_COOKIE } from "../../../../lib/portfolio-lab/firebase-server";
import { hasLabJsonContent, readLabJson } from "../../../../lib/portfolio-lab/request-json";
import { hasSameOrigin } from "../../../../lib/portfolio-lab/session-origin";
import { isMatchingRecentLogin, isRecentLabLogin } from "../../../../lib/portfolio-lab/session-policy";
import { getLabAdmissionDecision } from "../../../../lib/portfolio-lab/lab-admission-server";
import { buildMergePreview } from "../../../../lib/portfolio-lab/account-merge-preview-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (status: number, data: object = {}) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

/** Read-only acceptance endpoint, intentionally unavailable in production until all adapters pass. */
export async function POST(request: NextRequest) {
  if (!isLabEnabled() || process.env.VERCEL || !process.env.FIREBASE_PROJECT_ID?.startsWith("demo-") ||
    !/^127\.0\.0\.1:\d{1,5}$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "") ||
    !/^127\.0\.0\.1:\d{1,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? "")) return reply(404);
  if (!hasSameOrigin(request) || !hasLabJsonContent(request)) return reply(403);
  const cookie = request.cookies.get(LAB_SESSION_COOKIE)?.value;
  if (!cookie) return reply(401);
  const ownerUid = getOwnerUid();
  if (!ownerUid) return reply(503);
  const body = await readLabJson(request, 18_000);
  if (body === "too_large") return reply(413);
  if (!body || Object.keys(body).length !== 2 || typeof body.primaryToken !== "string" || typeof body.secondaryToken !== "string" ||
    !body.primaryToken || !body.secondaryToken || body.primaryToken.length > 8192 || body.secondaryToken.length > 8192) return reply(400);
  const auth = await getLabAdminAuth().catch(() => null);
  if (!auth) return reply(503);
  let proofs;
  try {
    proofs = await Promise.all([auth.verifySessionCookie(cookie, true), auth.verifyIdToken(body.primaryToken, true), auth.verifyIdToken(body.secondaryToken, true)]);
  } catch { return reply(401); }
  const [session, primary, secondary] = proofs;
  if (!isMatchingRecentLogin(session, primary) || !isRecentLabLogin(secondary.auth_time) || primary.uid === secondary.uid) return reply(403);
  try {
    const admission = await Promise.all([getLabAdmissionDecision(session), getLabAdmissionDecision(primary), getLabAdmissionDecision(secondary)]);
    if (admission.some(decision => decision !== "allowed")) return reply(403);
    const preview = await buildMergePreview(auth, ownerUid, primary, secondary);
    return preview ? reply(200, preview) : reply(409);
  } catch { return reply(503); }
}
