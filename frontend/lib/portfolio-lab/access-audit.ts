import { validDirectoryUid } from "./access-directory";
import { projectRoles } from "./project-grants";

export const AUDIT_LIMIT = 50;
export type AuditEvent = { id: string; action: "Project grant" | "Groups and tags" | "Account suspended" | "Account restored" | "Sessions revoked"; uid: string; actorUid: string; at: number;
  projectId: string | null; role: string | null; revision: number | null; source: "Bulk" | "Individual" | null; expiresAt: number | null };
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const timestamp = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x > 0 && x < 8_640_000_000_000_000;
export function auditEvent(id: string, kind: "grant" | "organization", value: unknown): AuditEvent | null {
  if (!object(value) || value.schema_version !== 1 || !validDirectoryUid(value.uid) || !validDirectoryUid(value.actor_uid) || !timestamp(value.created_at_ms)) return null;
  const base = { id: kind + ":" + id, uid: value.uid, actorUid: value.actor_uid, at: value.created_at_ms };
  if (kind === "grant") {
    if (value.action !== "project_grant_updated" || typeof value.project_id !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(value.project_id) ||
      !["No Access", ...projectRoles].some(role => role === value.role)) return null;
    const after = object(value.after) ? value.after : null;
    return { ...base, action: "Project grant", projectId: value.project_id, role: value.role as string,
      revision: typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision >= 0 ? value.revision : null,
      source: value.source === "bulk_access" ? "Bulk" : "Individual", expiresAt: timestamp(after?.expiresAt) ? after.expiresAt : null };
  }
  if (value.action === "account_lifecycle_updated") {
    const action = value.operation === "suspend" ? "Account suspended" : value.operation === "restore" ? "Account restored"
      : value.operation === "revoke_sessions" ? "Sessions revoked" : null;
    const after = object(value.after) ? value.after : null;
    if (!action || !after || after.status !== (value.operation === "suspend" ? "suspended" : "active") ||
        !timestamp(after.sessionsRevokedAt) || typeof after.revision !== "number" || !Number.isSafeInteger(after.revision) || after.revision <= 0) return null;
    return { ...base, action, projectId: null, role: null, source: null, expiresAt: null, revision: after.revision };
  }
  if (value.action !== "directory_organization_updated") return null;
  const after = object(value.after) ? value.after : null;
  return { ...base, action: "Groups and tags", projectId: null, role: null, source: null, expiresAt: null,
    revision: typeof after?.revision === "number" && Number.isSafeInteger(after.revision) && after.revision >= 0 ? after.revision : null };
}
