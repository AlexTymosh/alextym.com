import "server-only";

import { getFirestore } from "firebase-admin/firestore";
import { getLabAdminAuth, getOwnerUid } from "./firebase-server";
import { firebaseQuota } from "./firestore-quota";
import { lifecycleSnapshot, nextLifecycle, parseLifecycleChange, type LifecycleChange, type LifecycleSnapshot } from "./account-lifecycle";

/** Atomic application admission fence and audit. Never changes Firebase Auth credentials or grants. */
export async function changeAccountLifecycle(change: LifecycleChange, actorUid: string): Promise<{ status: number; lifecycle?: LifecycleSnapshot }> {
  const owner = getOwnerUid();
  if (!owner || actorUid !== owner) return { status: 403 };
  const input = parseLifecycleChange(change);
  if (!input) return { status: 400 };
  if (input.uid === owner) return { status: 403 };
  const auth = await getLabAdminAuth();
  const account = await auth.getUser(input.uid).catch((error: unknown) => {
    if ((error as { code?: string })?.code === "auth/user-not-found") return null;
    throw error;
  });
  if (!account || account.uid !== input.uid) return { status: 404 };
  if (account.disabled) return { status: 409 };
  const db = getFirestore(auth.app);
  const identity = db.collection("portfolio_lab_identities").doc(input.uid);
  const event = db.collection("portfolio_lab_directory_events").doc();
  return firebaseQuota.run(() => db.runTransaction(async tx => {
    const record = (await tx.get(identity)).data();
    const before = lifecycleSnapshot(input.uid, owner, account.disabled, record);
    const now = Date.now();
    const after = before && nextLifecycle(before, input, now);
    if (!before || !after) return { status: 409 };
    tx.update(identity, { status: after.status, admin_lifecycle_revision: after.revision,
      admin_suspended: after.status === "suspended", admin_sessions_revoked_at_ms: after.sessionsRevokedAt });
    tx.create(event, { schema_version: 1, uid: input.uid, actor_uid: actorUid,
      action: "account_lifecycle_updated", operation: input.action, before, after, created_at_ms: now });
    return { status: 200, lifecycle: after };
  }));
}
