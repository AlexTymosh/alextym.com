import { identityMatches, validDirectoryUid } from "./access-directory";

export const lifecycleActions = ["suspend", "restore", "revoke_sessions"] as const;
export type LifecycleAction = typeof lifecycleActions[number];
export type LifecycleSnapshot = { status: "active" | "suspended"; revision: number; sessionsRevokedAt: number | null };
export type LifecycleChange = { uid: string; action: LifecycleAction; revision: number; confirmed: true };
const timestamp = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < 8_640_000_000_000_000;
const revision = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;

export function parseLifecycleChange(value: unknown): LifecycleChange | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).length !== 4 || !validDirectoryUid(v.uid) || !revision(v.revision) ||
      v.confirmed !== true || !lifecycleActions.some(action => action === v.action)) return null;
  return { uid: v.uid, action: v.action as LifecycleAction, revision: v.revision, confirmed: true };
}

/** Only existing, enabled, admitted non-Owner identities or our own suspended identities. */
export function lifecycleSnapshot(uid: string, ownerUid: string, disabled: boolean,
  record: Record<string, unknown> | undefined): LifecycleSnapshot | null {
  if (!ownerUid || uid === ownerUid || disabled || !identityMatches(uid, record) || !record) return null;
  // Do not interrupt an in-flight password reset or turn an invitation into admission.
  if (!["initial", "user_set", "none"].some(state => state === record.password_state)) return null;
  if (record.status !== "active" && record.status !== "suspended") return null;
  const fields = ["admin_lifecycle_revision", "admin_suspended", "admin_sessions_revoked_at_ms"];
  if (fields.every(field => !Object.hasOwn(record, field))) {
    return record.status === "active" ? { status: "active", revision: 0, sessionsRevokedAt: null } : null;
  }
  if (!revision(record.admin_lifecycle_revision) || record.admin_lifecycle_revision === 0 ||
      !timestamp(record.admin_sessions_revoked_at_ms) || record.admin_suspended !== (record.status === "suspended")) return null;
  return { status: record.status, revision: record.admin_lifecycle_revision, sessionsRevokedAt: record.admin_sessions_revoked_at_ms };
}

export function nextLifecycle(current: LifecycleSnapshot, change: LifecycleChange, now: number): LifecycleSnapshot | null {
  if (!timestamp(now) || current.revision !== change.revision || current.revision >= Number.MAX_SAFE_INTEGER - 1) return null;
  if (current.status === "suspended" ? change.action !== "restore" : change.action === "restore") return null;
  return { status: change.action === "suspend" ? "suspended" : "active", revision: current.revision + 1,
    sessionsRevokedAt: Math.max(now, current.sessionsRevokedAt ?? 0) };
}
