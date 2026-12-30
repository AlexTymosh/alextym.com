import "server-only";

import { getFirestore } from "firebase-admin/firestore";
import { getLabAdminAuth, getOwnerUid } from "./firebase-server";
import { firebaseQuota } from "./firestore-quota";
import { labProjects } from "./project-catalog";
import { identityMatches } from "./access-directory";
import { parseBulkRequest, planGrant, sameBefore, type BulkRequest, type BulkRow } from "./bulk-access";

export type BulkResult = { status: number; code?: string; rows?: BulkRow[]; changed?: number };

/** A single-project, all-or-nothing operation. The caller also requires recent Owner login. */
export async function runBulkAccess(request: BulkRequest, actorUid: string): Promise<BulkResult> {
  const owner = getOwnerUid();
  if (!owner || actorUid !== owner) return { status: 403 };
  const parsed = parseBulkRequest(request, labProjects.map(project => project.id), Date.now());
  if (!parsed) return { status: 400 };
  const { input } = parsed;
  if (input.uids.includes(owner)) return { status: 403 };
  const auth = await getLabAdminAuth();
  const accounts = await auth.getUsers(input.uids.map(uid => ({ uid })));
  const active = new Set(accounts.users.filter(user => !user.disabled).map(user => user.uid));
  if (input.uids.some(uid => !active.has(uid))) return { status: 409, code: "ACCOUNT_UNAVAILABLE" };
  const db = getFirestore(auth.app);
  const pairs = input.uids.map(uid => ({ uid, identity: db.collection("portfolio_lab_identities").doc(uid),
    grant: db.collection("portfolio_lab_projects").doc(input.projectId).collection("grants").doc(uid),
    event: db.collection("portfolio_lab_grant_events").doc() }));
  const refs = pairs.flatMap(pair => [pair.identity, pair.grant]);
  return firebaseQuota.run(() => db.runTransaction(async tx => {
    const snapshots = await tx.getAll(...refs);
    const byPath = new Map(snapshots.map(snapshot => [snapshot.ref.path, snapshot]));
    if (refs.some(ref => !byPath.has(ref.path))) throw new Error("Incomplete bulk read");
    const now = Date.now();
    // Re-evaluate expiry during transaction retries as well as initial request validation.
    if (!parseBulkRequest(parsed, labProjects.map(project => project.id), now)) return { status: 409, code: "PLAN_EXPIRED" };
    const rows: BulkRow[] = [];
    for (const pair of pairs) {
      const identity = byPath.get(pair.identity.path)?.data();
      if (!identityMatches(pair.uid, identity) || identity?.status !== "active") return { status: 409, code: "ACCOUNT_UNAVAILABLE" };
      const previous = byPath.get(pair.grant.path)?.data();
      const row = planGrant(pair.uid, input, previous, owner, now);
      if (!row) return { status: 409, code: "GRANT_REVIEW_REQUIRED" };
      rows.push(row);
    }
    if (parsed.action === "preview") return { status: 200, rows };
    // Validate the complete reviewed plan before any write is queued.
    if (rows.some(row => !parsed.expected.some(expected => sameBefore(expected, row.before)))) return { status: 409, code: "STALE_PLAN" };
    let changed = 0;
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (!row.changed) continue;
      const pair = pairs[index];
      const revision = row.before.revision + 1;
      const grant = { schema_version: 1, uid: pair.uid, project_id: input.projectId,
        status: row.after.role === "No Access" ? "revoked" : "active",
        role: row.after.role === "No Access" ? "View" : row.after.role,
        ...(row.after.expiresAt !== null ? { expires_at_ms: row.after.expiresAt } : {}), revision, updated_at_ms: now };
      tx.set(pair.grant, grant);
      tx.create(pair.event, { schema_version: 1, uid: pair.uid, project_id: input.projectId, actor_uid: actorUid,
        action: "project_grant_updated", role: row.after.role, revision, created_at_ms: now,
        before: row.before, after: row.after, source: "bulk_access" });
      changed++;
    }
    return { status: 200, changed };
  }));
}
