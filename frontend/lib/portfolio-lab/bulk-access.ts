import { validDirectoryUid } from "./access-directory";
import { overviewCell, type OverviewCell } from "./access-overview";
import { projectRoles, type ProjectRole } from "./project-grants";

export const BULK_LIMIT = 20;
export const MAX_TEMPORARY_MS = 365 * 24 * 60 * 60 * 1000;
export type BulkRole = ProjectRole | "No Access";
export type ExpiryMode = "keep" | "permanent" | "until";
export type BulkInput = { projectId: string; uids: string[]; role: BulkRole; expiry: ExpiryMode; expiresAt: number | null };
export type GrantBefore = Pick<OverviewCell, "role" | "state" | "expiresAt"> & { uid: string; revision: number };
export type BulkRow = { before: GrantBefore; after: { role: BulkRole; expiresAt: number | null }; changed: boolean };
export type BulkRequest = { action: "preview"; input: BulkInput } | { action: "apply"; input: BulkInput; expected: GrantBefore[] };
const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const roles = ["No Access", ...projectRoles];
const states = ["Assigned", "Expired", "Revoked", "None"];
const revisionValid = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x < Number.MAX_SAFE_INTEGER;
const timeValid = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x > 0 && x < 8_640_000_000_000_000;
const keys = (x: Record<string, unknown>, expected: string[]) => Object.keys(x).length === expected.length && expected.every(k => Object.hasOwn(x, k));

export function parseBulkRequest(value: unknown, projects: readonly string[], now: number): BulkRequest | null {
  if (!record(value) || !record(value.input) || (value.action !== "preview" && value.action !== "apply")) return null;
  if (!keys(value, value.action === "preview" ? ["action", "input"] : ["action", "input", "expected"])) return null;
  const { projectId, uids, role, expiry, expiresAt } = value.input;
  if (!keys(value.input, ["projectId", "uids", "role", "expiry", "expiresAt"]) || typeof projectId !== "string" || !projects.includes(projectId) ||
    !Array.isArray(uids) || uids.length < 1 || uids.length > BULK_LIMIT || !uids.every(validDirectoryUid) || new Set(uids).size !== uids.length ||
    typeof role !== "string" || !roles.includes(role) || (expiry !== "keep" && expiry !== "permanent" && expiry !== "until")) return null;
  if (role === "No Access" && expiry !== "permanent") return null;
  if (expiry === "until" ? !timeValid(expiresAt) || expiresAt < now + 60_000 || expiresAt > now + MAX_TEMPORARY_MS : expiresAt !== null) return null;
  const input: BulkInput = { projectId, uids, role: role as BulkRole, expiry, expiresAt: expiresAt as number | null };
  if (value.action === "preview") return { action: "preview", input };
  if (!Array.isArray(value.expected) || value.expected.length !== uids.length) return null;
  const remaining = new Set(uids);
  const expected: GrantBefore[] = [];
  for (const item of value.expected) {
    if (!record(item) || !keys(item, ["uid", "role", "state", "expiresAt", "revision"]) || !validDirectoryUid(item.uid) || !remaining.delete(item.uid) ||
      typeof item.role !== "string" || !roles.includes(item.role) || typeof item.state !== "string" || !states.includes(item.state) ||
      !revisionValid(item.revision) || (item.expiresAt !== null && !timeValid(item.expiresAt)) ||
      (item.state === "Assigned" ? item.role === "No Access" : item.role !== "No Access")) return null;
    expected.push({ uid: item.uid, role: item.role as BulkRole, state: item.state as GrantBefore["state"], expiresAt: item.expiresAt as number | null, revision: item.revision });
  }
  return { action: "apply", input, expected };
}

/** Interactive event-time validation. Never call this from a render or memo calculation.
 * The server independently validates against its own clock before every transaction.
 */
export function parseBulkRequestAtCurrentTime(value: unknown, projects: readonly string[]): BulkRequest | null {
  return parseBulkRequest(value, projects, Date.now());
}

/** Reject malformed records rather than replacing them with new grants. */
export function planGrant(uid: string, input: BulkInput, previous: Record<string, unknown> | undefined, owner: string, now: number): BulkRow | null {
  if (uid === owner) return null;
  const cell = overviewCell(uid, input.projectId, previous, owner, now);
  if (cell.state === "Invalid" || cell.state === "Owner") return null;
  const revision = previous === undefined ? 0 : previous.revision;
  if (!revisionValid(revision) || revision >= Number.MAX_SAFE_INTEGER - 1) return null;
  const before: GrantBefore = { uid, revision, role: cell.role, state: cell.state, expiresAt: cell.expiresAt };
  // Revoked records may retain historical expiry. Preserve it in the reviewed plan.
  if (previous && (!projectRoles.some(role => role === previous.role) ||
    (Object.hasOwn(previous, "expires_at_ms") && !timeValid(previous.expires_at_ms)))) return null;
  // Never silently convert an expired temporary grant into a permanent grant.
  if (input.role !== "No Access" && input.expiry === "keep" && cell.expiresAt !== null && cell.expiresAt <= now) return null;
  const expiresAt = input.role === "No Access" ? null : input.expiry === "until" ? input.expiresAt :
    input.expiry === "keep" ? cell.expiresAt : null;
  const after = { role: input.role, expiresAt };
  const changed = input.role === "No Access" ? cell.state === "Assigned" || cell.state === "Expired" :
    cell.state !== "Assigned" || cell.role !== after.role || cell.expiresAt !== after.expiresAt;
  return { before, after, changed };
}

export function sameBefore(a: GrantBefore, b: GrantBefore): boolean {
  return a.uid === b.uid && a.revision === b.revision && a.role === b.role && a.state === b.state && a.expiresAt === b.expiresAt;
}
