import { validDirectoryUid, type DirectoryUser } from "./access-directory";
import { projectGrantRole, WORKFORCE_PROJECT_ID, type ProjectRole } from "./project-grants";

export const MAX_OVERVIEW_USERS = 201;
export const MAX_OVERVIEW_CELLS = 1000;
export type OverviewRequest = { uids: string[]; projectIds: string[] };
export type GrantState = "Owner" | "Assigned" | "Expired" | "Revoked" | "None" | "Invalid";
export type OverviewCell = {
  uid: string; projectId: string; role: ProjectRole | "No Access"; state: GrantState; expiresAt: number | null;
};
export type OverviewSnapshot = { cells: OverviewCell[]; observedAt: number };

export function parseOverviewRequest(input: Record<string, unknown> | null, allowedProjects: readonly string[]): OverviewRequest | null {
  if (!input || Object.keys(input).length !== 2 || !Array.isArray(input.uids) || !Array.isArray(input.projectIds)) return null;
  const { uids, projectIds } = input;
  if (!uids.length || uids.length > MAX_OVERVIEW_USERS || !projectIds.length ||
      uids.length * projectIds.length > MAX_OVERVIEW_CELLS ||
      !uids.every(validDirectoryUid) || !projectIds.every(id => typeof id === "string" && allowedProjects.includes(id)) ||
      new Set(uids).size !== uids.length || new Set(projectIds).size !== projectIds.length) return null;
  return { uids, projectIds };
}

/** Display only. The existing project policy remains authoritative. */
export function overviewCell(uid: string, projectId: string, record: Record<string, unknown> | undefined,
  ownerUid: string, now: number): OverviewCell {
  const base = { uid, projectId, role: "No Access" as const, expiresAt: null };
  if (uid === ownerUid) return { ...base, role: "Admin", state: "Owner" };
  if (!record) return { ...base, state: "None" };
  if (record.schema_version !== 1 || record.uid !== uid || record.project_id !== projectId) return { ...base, state: "Invalid" };
  // Validate historical revoked grants too, including their stored expiry.
  const revoked = record.status === "revoked";
  const assigned = projectGrantRole(uid, projectId, revoked ? { ...record, status: "active" } : record, 0);
  if (!assigned) return { ...base, state: "Invalid" };
  const expiresAt = typeof record.expires_at_ms === "number" ? record.expires_at_ms : null;
  if (revoked) return { ...base, state: "Revoked", expiresAt };
  if (expiresAt !== null && expiresAt <= now) return { ...base, state: "Expired", expiresAt };
  return { ...base, role: assigned, state: "Assigned", expiresAt };
}

export function grantAssessment(user: DirectoryUser, cell: OverviewCell): string {
  if (user.disabled || user.status === "Disabled") return "Account disabled";
  if (user.status === "Invited") return "Invitation pending";
  if (user.status === "Suspended") return "Platform access suspended";
  if (user.status !== "Active" && user.status !== "Owner") return "Identity restricted";
  if (cell.state === "Owner") return "Implicit Owner grant";
  if (cell.state === "Invalid") return "Invalid grant";
  if (cell.state === "Expired") return "Grant expired";
  if (cell.state === "Revoked") return "Grant revoked";
  if (cell.role === "No Access") return "No grant";
  if (cell.projectId === WORKFORCE_PROJECT_ID) return cell.role === "Admin" ? "Meets Admin requirement" : "Admin required";
  if (cell.projectId === "sameplace") return "Room permissions also apply";
  if (cell.role === "View") return "Read-only grant";
  if (cell.role === "Test") return "Test grant";
  return "Project Admin grant";
}

export const overviewKey = (uid: string, projectId: string) => JSON.stringify([uid, projectId]);

/** Never silently convert an incomplete or mismatched response to No Access. */
export function validateOverview(snapshot: OverviewSnapshot, request: OverviewRequest): boolean {
  if (!snapshot || !Array.isArray(snapshot.cells) || !Number.isSafeInteger(snapshot.observedAt) || snapshot.observedAt <= 0 ||
      snapshot.cells.length !== request.uids.length * request.projectIds.length) return false;
  const expected = new Set(request.uids.flatMap(uid => request.projectIds.map(id => overviewKey(uid, id))));
  return snapshot.cells.every(cell => cell && expected.delete(overviewKey(cell.uid, cell.projectId)) &&
    ["Owner", "Assigned", "Expired", "Revoked", "None", "Invalid"].includes(cell.state) &&
    ["No Access", "View", "Test", "Admin"].includes(cell.role) &&
    (cell.expiresAt === null || (Number.isSafeInteger(cell.expiresAt) && cell.expiresAt > 0 && cell.expiresAt < 8_640_000_000_000_000)) &&
    (cell.state === "Owner" ? cell.role === "Admin" : cell.state === "Assigned" ? cell.role !== "No Access" : cell.role === "No Access")) && expected.size === 0;
}
