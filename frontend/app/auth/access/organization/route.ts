import { NextRequest, NextResponse } from "next/server";
import { getOwnerUid, isLabEnabled, LAB_SESSION_COOKIE } from "../../../../lib/portfolio-lab/firebase-server";
import { labSession } from "../../../../lib/portfolio-lab/project-access-server";
import { isRecentLabLogin } from "../../../../lib/portfolio-lab/session-policy";
import { hasSameOrigin } from "../../../../lib/portfolio-lab/session-origin";
import { hasLabJsonContent, readLabJson } from "../../../../lib/portfolio-lab/request-json";
import { parseOrganizationChange } from "../../../../lib/portfolio-lab/directory-organization";
import { changeDirectoryOrganization } from "../../../../lib/portfolio-lab/directory-organization-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (status: number, data: object = {}) => NextResponse.json(data, { status,
  headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });

export async function POST(request: NextRequest) {
  if (!isLabEnabled()) return reply(404);
  if (!hasSameOrigin(request) || !hasLabJsonContent(request)) return reply(403);
  try {
    const session = await labSession(request.cookies.get(LAB_SESSION_COOKIE)?.value);
    if (!session) return reply(401);
    if (session.uid !== getOwnerUid()) return reply(403);
    if (!isRecentLabLogin(session.auth_time)) return reply(403, { code: "RECENT_LOGIN_REQUIRED" });
    const body = await readLabJson(request, 8192);
    if (body === "too_large") return reply(413);
    const change = parseOrganizationChange(body);
    if (!change) return reply(400);
    const result = await changeDirectoryOrganization(change, session.uid);
    return reply(result.status, result.organization ? { organization: result.organization } : {});
  } catch { return reply(503); }
}
