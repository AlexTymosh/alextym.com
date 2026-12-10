import { NextRequest, NextResponse } from "next/server";
import { getOwnerUid, isLabEnabled, LAB_SESSION_COOKIE } from "../../../../lib/portfolio-lab/firebase-server";
import { labSession } from "../../../../lib/portfolio-lab/project-access-server";
import { hasSameOrigin } from "../../../../lib/portfolio-lab/session-origin";
import { hasLabJsonContent, readLabJson } from "../../../../lib/portfolio-lab/request-json";
import { getLabUserDetail } from "../../../../lib/portfolio-lab/owner-access-server";
import { validDirectoryUid } from "../../../../lib/portfolio-lab/access-directory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (status: number, data: object = {}) => NextResponse.json(data, { status,
  headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });

// Read-only POST keeps the selected UID out of URLs and uses the existing origin guard.
export async function POST(request: NextRequest) {
  if (!isLabEnabled()) return reply(404);
  if (!hasSameOrigin(request) || !hasLabJsonContent(request)) return reply(403);
  try {
    const session = await labSession(request.cookies.get(LAB_SESSION_COOKIE)?.value);
    if (!session) return reply(401);
    if (session.uid !== getOwnerUid()) return reply(403);
    const body = await readLabJson(request, 1024);
    if (body === "too_large") return reply(413);
    if (!body || Object.keys(body).length !== 1 || !validDirectoryUid(body.uid)) return reply(400);
    const detail = await getLabUserDetail(body.uid);
    return detail ? reply(200, detail) : reply(404);
  } catch { return reply(503); }
}
