import "server-only";

import type { Auth, DecodedIdToken, UserRecord } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { labOAuthBindings, isLabOAuthProvider, labSignInProvider } from "./admission-policy";
import { decideLabAdmission, getLabIdentityDocument, hasCurrentLabOAuthSubject } from "./lab-admission-server";
import { labProjects } from "./project-catalog";
import { mergeAccountOrder, planMergedGrant, planProviderConflicts } from "./account-merge-plan";
import { firebaseQuota } from "./firestore-quota";

/** No writes, no raw token/provider-subject serialization, bounded project/identity reads. */
export async function buildMergePreview(auth: Auth, ownerUid: string, primary: DecodedIdToken, secondary: DecodedIdToken) {
  const order = mergeAccountOrder(primary.uid, secondary.uid, ownerUid);
  if (!order) return null;
  const db = getFirestore(auth.app);
  const uids = [order.targetUid, order.sourceUid];
  const refs = uids.map(uid => getLabIdentityDocument(uid, auth.app));
  const grants = labProjects.flatMap(project => uids.map(uid => db.collection("portfolio_lab_projects").doc(project.id).collection("grants").doc(uid)));
  const [accounts, snapshots] = await Promise.all([
    auth.getUsers(uids.map(uid => ({ uid }))), firebaseQuota.run(() => db.getAll(...refs, ...grants)),
  ]);
  const byUid = new Map(accounts.users.map(user => [user.uid, user]));
  const byPath = new Map(snapshots.map(snapshot => [snapshot.ref.path, snapshot]));
  if (accounts.notFound.length || accounts.users.length !== 2 || [...refs, ...grants].some(ref => !byPath.has(ref.path))) return null;
  const now = Date.now();
  const identities = [];
  for (let index = 0; index < uids.length; index++) {
    const uid = uids[index];
    const account = byUid.get(uid)!;
    const record = byPath.get(refs[index].path)?.data();
    const claims = uid === primary.uid ? primary : secondary;
    const provider = labSignInProvider(claims);
    if (account.disabled || decideLabAdmission(claims, ownerUid, record) !== "allowed" ||
      (provider !== "password" && !hasCurrentLabOAuthSubject(claims, provider, account))) return null;
    const bindings = labOAuthBindings(record ?? {});
    const passwordApproved = uid === ownerUid || record?.password_state === "user_set" || record?.password_state === "initial";
    const providers = account.providerData.map(item => ({ provider: item.providerId, subject: item.uid,
      approved: item.providerId === "password" ? passwordApproved : isLabOAuthProvider(item.providerId) && bindings[item.providerId] === item.uid }));
    // Include enrolled factors and custom claims only as blockers; never migrate or disclose them.
    identities.push({ uid, providers, restricted: Boolean(account.multiFactor?.enrolledFactors.length) || Boolean(Object.keys(account.customClaims ?? {}).length), account });
  }
  const conflicts = planProviderConflicts(identities);
  const projects = labProjects.map((project, index) => {
    const windows = planMergedGrant(project.id, uids.map((uid, i) => ({ uid, record: byPath.get(grants[index * 2 + i].path)?.data() })), now);
    return { projectId: project.id, windows, ownerImplicit: order.targetUid === ownerUid };
  });
  const accountView = (account: UserRecord) => ({ uid: account.uid, providers: account.providerData.map(provider => provider.providerId) });
  return { mode: "preview_only" as const, canApply: false as const, observedAt: now, ...order,
    accounts: identities.map(identity => accountView(identity.account)), conflicts, projects,
    blockers: ["MODULE_DATA_ADAPTERS_REQUIRED", "DURABLE_AUTH_TRANSFER_REQUIRED", "CROSS_HOST_GRANT_SCHEMA_REQUIRED",
      ...(identities.some(identity => identity.restricted) ? ["CUSTOM_CLAIMS_OR_MFA"] : []),
      ...(projects.some(project => project.windows === null) ? ["INVALID_GRANT"] : [])] };
}
