import { projectGrantRole, projectRoles, type ProjectRole } from "./project-grants";
import { validDirectoryUid } from "./access-directory";

/** Planning model only. Do not persist this schedule as a schema-v1 grant. */
export type GrantWindow = { role: ProjectRole; expiresAt: number | null };
export type MergeGrantInput = { uid: string; record: Record<string, unknown> | undefined };
export type MergeIdentity = { uid: string; providers: readonly { provider: string; subject: string; approved: boolean }[] };
export type ProviderConflict = { provider: string; reason: "multiple_subjects" | "unapproved_binding" | "unsupported_provider" };
const upperTime = 8_640_000_000_000_000;
const timeValid = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < upperTime;
const end = (window: GrantWindow) => window.expiresAt ?? Infinity;
const roleIndex = (role: ProjectRole) => projectRoles.indexOf(role);

/** Keep the pinned Owner UID regardless of the account from which the operation starts. */
export function mergeAccountOrder(primaryUid: string, secondaryUid: string, ownerUid: string): { targetUid: string; sourceUid: string } | null {
  if (!validDirectoryUid(primaryUid) || !validDirectoryUid(secondaryUid) || !validDirectoryUid(ownerUid) || primaryUid === secondaryUid) return null;
  return secondaryUid === ownerUid ? { targetUid: secondaryUid, sourceUid: primaryUid } : { targetUid: primaryUid, sourceUid: secondaryUid };
}

/** Return null for malformed/ambiguous input; [] means no surviving grants. */
export function planMergedGrant(projectId: string, inputs: readonly MergeGrantInput[], now: number): GrantWindow[] | null {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(projectId) || !timeValid(now) || inputs.length !== 2 ||
    !inputs.every(input => validDirectoryUid(input.uid)) || inputs[0].uid === inputs[1].uid) return null;
  const windows: GrantWindow[] = [];
  for (const { uid, record } of inputs) {
    if (record === undefined) continue;
    if (!record || (record.status !== "active" && record.status !== "revoked") ||
      (Object.hasOwn(record, "revision") && (typeof record.revision !== "number" || !Number.isSafeInteger(record.revision) || record.revision < 0 || record.revision >= Number.MAX_SAFE_INTEGER))) return null;
    // Validate the original role/expiry even for expired and revoked historical records.
    const role = projectGrantRole(uid, projectId, { ...record, status: "active" }, 0);
    if (!role) return null;
    const expiresAt = Object.hasOwn(record, "expires_at_ms") ? record.expires_at_ms : null;
    if (expiresAt !== null && !timeValid(expiresAt)) return null;
    if (record.status === "revoked" || (expiresAt !== null && expiresAt <= now)) continue;
    windows.push({ role, expiresAt });
  }
  // A higher/equal role that lasts at least as long dominates a lower/duplicate window.
  const ordered = [...windows].sort((a, b) => roleIndex(b.role) - roleIndex(a.role) || (end(a) === end(b) ? 0 : end(a) < end(b) ? 1 : -1));
  const result: GrantWindow[] = [];
  for (const window of ordered) if (!result.some(kept => roleIndex(kept.role) >= roleIndex(window.role) && end(kept) >= end(window))) result.push(window);
  return result;
}

export function mergedGrantRole(windows: readonly GrantWindow[], now: number): ProjectRole | null {
  if (!timeValid(now) || windows.length > projectRoles.length ||
    windows.some(item => !projectRoles.includes(item.role) || (item.expiresAt !== null && !timeValid(item.expiresAt)))) return null;
  for (const role of [...projectRoles].reverse()) if (windows.some(item => item.role === role && (item.expiresAt === null || item.expiresAt > now))) return role;
  return null;
}

/** Firebase allows one linked identity per provider, and one email/password credential per user. */
export function planProviderConflicts(identities: readonly MergeIdentity[]): ProviderConflict[] {
  const allowed = new Set(["password", "google.com", "microsoft.com", "github.com", "facebook.com"]);
  const conflicts: ProviderConflict[] = [];
  const providers = new Map<string, Set<string>>();
  const add = (provider: string, reason: ProviderConflict["reason"]) => {
    if (!conflicts.some(item => item.provider === provider && item.reason === reason)) conflicts.push({ provider, reason });
  };
  for (const identity of identities) for (const item of identity.providers) {
    if (!allowed.has(item.provider)) { add(item.provider, "unsupported_provider"); continue; }
    if (!item.approved || !item.subject) add(item.provider, "unapproved_binding");
    const subjects = providers.get(item.provider) ?? new Set<string>();
    // Passwords are never read or compared; two password identities always require a user choice.
    subjects.add(item.provider === "password" ? identity.uid : item.subject);
    providers.set(item.provider, subjects);
  }
  for (const [provider, subjects] of Array.from(providers)) if (subjects.size > 1) add(provider, "multiple_subjects");
  return conflicts;
}
