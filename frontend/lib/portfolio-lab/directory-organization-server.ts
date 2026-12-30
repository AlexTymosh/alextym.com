import "server-only";

import { getFirestore } from "firebase-admin/firestore";
import { getLabAdminAuth, getOwnerUid } from "./firebase-server";
import { firebaseQuota } from "./firestore-quota";
import { identityMatches } from "./access-directory";
import { parseOrganizationChange, sameOrganization, storedOrganization, type DirectoryOrganization, type OrganizationChange } from "./directory-organization";

export async function changeDirectoryOrganization(change: OrganizationChange, actorUid: string): Promise<{ status: number; organization?: DirectoryOrganization }> {
  const owner = getOwnerUid();
  if (!owner || actorUid !== owner) return { status: 403 };
  const input = parseOrganizationChange(change);
  if (!input) return { status: 400 };
  const auth = await getLabAdminAuth();
  const account = await auth.getUser(input.uid).catch((error: unknown) => {
    if ((error as { code?: string })?.code === "auth/user-not-found") return null;
    throw error;
  });
  if (!account || account.uid !== input.uid) return { status: 404 };
  const db = getFirestore(auth.app);
  const identity = db.collection("portfolio_lab_identities").doc(input.uid);
  const profile = db.collection("portfolio_lab_profiles").doc(input.uid);
  const event = db.collection("portfolio_lab_directory_events").doc();
  return firebaseQuota.run(() => db.runTransaction(async transaction => {
    const [identityRecord, profileRecord] = await transaction.getAll(identity, profile);
    if (input.uid !== owner && !identityMatches(input.uid, identityRecord.data())) return { status: 409 };
    const current = storedOrganization(profileRecord.data()?.directory_organization);
    if (!current || current.revision !== input.revision) return { status: 409 };
    if (sameOrganization(current, input)) return { status: 200, organization: current };
    const organization = { groups: input.groups, tags: input.tags, revision: current.revision + 1 };
    transaction.set(profile, { directory_organization: { schema_version: 1, ...organization } }, { merge: true });
    transaction.create(event, { schema_version: 1, action: "directory_organization_updated", uid: input.uid,
      actor_uid: actorUid, before: current, after: organization, created_at_ms: Date.now() });
    return { status: 200, organization };
  }));
}
