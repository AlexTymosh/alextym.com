import { NextRequest, NextResponse } from "next/server";
import { getOwnerUid, isLabEnabled, LAB_SESSION_COOKIE } from "../../../../lib/portfolio-lab/firebase-server";
import { labSession } from "../../../../lib/portfolio-lab/project-access-server";
import { hasSameOrigin } from "../../../../lib/portfolio-lab/session-origin";
import { hasLabJsonContent, readLabJson } from "../../../../lib/portfolio-lab/request-json";
import { labProjects } from "../../../../lib/portfolio-lab/project-catalog";
import { parseOverviewRequest } from "../../../../lib/portfolio-lab/access-overview";
import { readAccessOverview } from "../../../../lib/portfolio-lab/access-overview-server";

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
    const body = await readLabJson(request, 65536);
    if (body === "too_large") return reply(413);
    const parsed = parseOverviewRequest(body, labProjects.map(project => project.id));
    if (!parsed) return reply(400);
    return reply(200, await readAccessOverview(parsed));
  } catch { return reply(503); }
}
