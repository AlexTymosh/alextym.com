import "server-only";

import type { UserRecord } from "firebase-admin/auth";
import { FieldPath, getFirestore } from "firebase-admin/firestore";
import { getLabAdminAuth, getOwnerUid } from "./firebase-server";
import { labProjects } from "./project-catalog";
import { projectGrantRole } from "./project-grants";
import type { GrantChange } from "./grant-change";
import { planGrant } from "./bulk-access";
import { isLabOAuthProvider, labOAuthBindings } from "./admission-policy";
import { labProviderNames } from "./auth-ui";
import { preferansAlias } from "./preferans-alias";
import { firebaseQuota } from "./firestore-quota";
import { storedOrganization } from "./directory-organization";
import { lifecycleSnapshot } from "./account-lifecycle";
import { directoryStatus, identityMatches, validDirectoryUid, type DirectoryBatch,
  type DirectoryDetail, type DirectoryGrant, type DirectoryUser } from "./access-directory";

function grantRef(db: ReturnType<typeof getFirestore>, projectId: string, uid: string) {
  return db.collection("portfolio_lab_projects").doc(projectId).collection("grants").doc(uid);
}

// Bound both Firestore and Auth reads. A continuation is explicit, never a polling loop.
const DIRECTORY_LIMIT = 200;
const PROFILE_FIELDS = ["first_name", "last_name", "preferans_alias", "directory_organization"];
const profileRef = (db: ReturnType<typeof getFirestore>, uid: string) => db.collection("portfolio_lab_profiles").doc(uid);
const identityRef = (db: ReturnType<typeof getFirestore>, uid: string) => db.collection("portfolio_lab_identities").doc(uid);
const dateString = (value: string | undefined) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const profileName = (value: unknown, fallback: string) => typeof value === "string" && value.length <= 80 ? value.trim() : fallback;

function projectUser(account: UserRecord, identity: Record<string, unknown> | undefined,
  profile: Record<string, unknown> | undefined, ownerUid: string): DirectoryUser {
  const [given = "", ...family] = (account.displayName ?? "").trim().split(/\s+/);
  const name = [profileName(profile?.first_name, given), profileName(profile?.last_name, family.join(" "))]
    .filter(Boolean).join(" ") || account.email || "Unnamed account";
  const bindings = identityMatches(account.uid, identity) ? labOAuthBindings(identity ?? {}) : {};
  const linkedAccounts = account.providerData.flatMap(provider => {
    if (provider.providerId === "password") return [{ provider: "password", name: "Email & password", email: provider.email ?? null, approved: true }];
    if (!isLabOAuthProvider(provider.providerId)) return [];
    return [{ provider: provider.providerId, name: labProviderNames[provider.providerId], email: provider.email ?? null,
      approved: bindings[provider.providerId] === provider.uid }];
  });
  return { uid: account.uid, name, email: account.email ?? null, alias: preferansAlias(profile?.preferans_alias) ?? "",
    organization: storedOrganization(profile?.directory_organization),
    status: directoryStatus(account.uid, ownerUid, account.disabled, identity), owner: account.uid === ownerUid,
    disabled: account.disabled, linkedAccounts, createdAt: dateString(account.metadata.creationTime),
    lastSignIn: dateString(account.metadata.lastSignInTime) };
}

/** Owner-only caller. The directory is a bounded snapshot, not an access decision. */
export async function listLabUsers(after?: string): Promise<DirectoryBatch> {
  const auth = await getLabAdminAuth();
  const db = getFirestore(auth.app);
  const ownerUid = getOwnerUid();
  let query = db.collection("portfolio_lab_identities").orderBy(FieldPath.documentId()).limit(DIRECTORY_LIMIT + 1);
  if (after) query = query.startAfter(after);
  const records = await firebaseQuota.run(() => query.get());
  const identities = records.docs.slice(0, DIRECTORY_LIMIT);
  const byUid = new Map<string, Record<string, unknown> | undefined>();
  for (const identity of identities) {
    if (validDirectoryUid(identity.id) && (!after || identity.id !== ownerUid)) byUid.set(identity.id, identity.data());
  }
  // The owner can have implicit access without a directory identity document.
  if (!after && validDirectoryUid(ownerUid) && !byUid.has(ownerUid)) {
    const record = await firebaseQuota.run(() => identityRef(db, ownerUid).get());
    byUid.set(ownerUid, record.data());
  }
  const ids = Array.from(byUid.keys());
  const accounts: UserRecord[] = [];
  for (let start = 0; start < ids.length; start += 100) {
    const result = await auth.getUsers(ids.slice(start, start + 100).map(uid => ({ uid })));
    accounts.push(...result.users);
  }
  const profiles = new Map<string, Record<string, unknown> | undefined>();
  for (let start = 0; start < accounts.length; start += 50) {
    const refs = accounts.slice(start, start + 50).map(account => profileRef(db, account.uid));
    const snapshots = await firebaseQuota.run(() => db.getAll(...refs, { fieldMask: PROFILE_FIELDS }));
    for (const snapshot of snapshots) profiles.set(snapshot.id, snapshot.data());
  }
  return { users: accounts.map(account => projectUser(account, byUid.get(account.uid), profiles.get(account.uid), ownerUid)),
    next: records.size > DIRECTORY_LIMIT ? identities[identities.length - 1].id : null,
    scanned: identities.length, missingAccounts: ids.length - accounts.length };
}

/** Fresh detail reads on explicit selection. No shared or cross-request authorization cache. */
export async function getLabUserDetail(uid: string): Promise<DirectoryDetail | null> {
  if (!validDirectoryUid(uid)) return null;
  const ownerUid = getOwnerUid();
  const auth = await getLabAdminAuth();
  const db = getFirestore(auth.app);
  const identity = await firebaseQuota.run(() => identityRef(db, uid).get());
  if (!identity.exists && uid !== ownerUid) return null;
  const account = await auth.getUser(uid).catch((error: unknown) => {
    if ((error as { code?: string })?.code === "auth/user-not-found") return null;
    throw error;
  });
  if (!account) return null;
  const profile = await firebaseQuota.run(() => db.getAll(profileRef(db, uid), { fieldMask: PROFILE_FIELDS }));
  const user = projectUser(account, identity.data(), profile[0]?.data(), ownerUid);
  const snapshots = await firebaseQuota.run(() => db.getAll(...labProjects.map(project => grantRef(db, project.id, uid))));
  const now = Date.now();
  const recordsByPath = new Map(snapshots.map(snapshot => [snapshot.ref.path, snapshot.data()]));
  const grants: DirectoryGrant[] = labProjects.map(project => {
    const record = recordsByPath.get(grantRef(db, project.id, uid).path);
    const rawRevision = record?.revision ?? 0;
    const validRevision = typeof rawRevision === "number" && Number.isSafeInteger(rawRevision) && rawRevision >= 0;
    const canReview = planGrant(uid, { projectId: project.id, uids: [uid], role: "No Access", expiry: "permanent", expiresAt: null }, record, ownerUid, now) !== null;
    const expiresAt = typeof record?.expires_at_ms === "number" && Number.isSafeInteger(record.expires_at_ms) &&
      record.expires_at_ms > 0 && record.expires_at_ms < 8_640_000_000_000_000 ? record.expires_at_ms : null;
    return { projectId: project.id, role: user.owner ? "Admin" : projectGrantRole(uid, project.id, record, now) ?? "No Access",
      revision: validRevision ? rawRevision : 0, expired: expiresAt !== null && expiresAt <= now,
      expiresAt, editable: !user.owner && user.status === "Active" && validRevision && canReview && (expiresAt === null || expiresAt > now) };
  });
  return { ...user, grants, canEditAlias: !user.disabled && (user.owner || user.status === "Active"),
    canEditOrganization: Boolean(user.organization) && (user.owner || identityMatches(uid, identity.data())),
    lifecycle: lifecycleSnapshot(uid, ownerUid, account.disabled, identity.data()) };
}

export async function changeLabGrant(change: GrantChange, actorUid: string): Promise<{ status: number; revision?: number; expiresAt?: number | null; code?: string }> {
  if (!actorUid || actorUid !== getOwnerUid() || change.uid === actorUid) return { status: 403 };
  const auth = await getLabAdminAuth();
  const account = await auth.getUser(change.uid);
  if (account.disabled) return { status: 409 };
  const db = getFirestore(auth.app);
  const identity = db.collection("portfolio_lab_identities").doc(change.uid);
  const grant = grantRef(db, change.projectId, change.uid);
  const event = db.collection("portfolio_lab_grant_events").doc();
  return db.runTransaction(async (transaction) => {
    const [identityRecord, grantRecord] = await transaction.getAll(identity, grant);
    const user = identityRecord.data();
    const previous = grantRecord.data();
    if (user?.schema_version !== 1 || user.uid !== change.uid || user.status !== "active") return { status: 409 };
    if ((previous?.revision ?? 0) !== change.revision) return { status: 409 };
    const now = Date.now();
    const input = { projectId: change.projectId, uids: [change.uid], role: change.role,
      expiry: change.role === "No Access" ? "permanent" as const : "keep" as const, expiresAt: null };
    const row = planGrant(change.uid, input, previous, actorUid, now);
    if (!row) return { status: 409, code: "GRANT_REVIEW_REQUIRED" };
    if (!row.changed) return { status: 200, revision: row.before.revision, expiresAt: row.after.expiresAt };
    const revision = row.before.revision + 1;
    const record: Record<string, unknown> = {
      schema_version: 1, uid: change.uid, project_id: change.projectId,
      status: change.role === "No Access" ? "revoked" : "active",
      role: change.role === "No Access" ? "View" : change.role,
      revision, updated_at_ms: now,
    };
    if (row.after.expiresAt !== null) record.expires_at_ms = row.after.expiresAt;
    transaction.set(grant, record);
    transaction.create(event, {
      schema_version: 1, uid: change.uid, project_id: change.projectId,
      actor_uid: actorUid, action: "project_grant_updated",
      role: change.role, revision, created_at_ms: now, before: row.before, after: row.after,
    });
    return { status: 200, revision, expiresAt: row.after.expiresAt };
  });
}
