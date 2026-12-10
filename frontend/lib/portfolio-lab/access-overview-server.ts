import "server-only";
import { getFirestore } from "firebase-admin/firestore";
import { getLabAdminAuth, getOwnerUid } from "./firebase-server";
import { firebaseQuota } from "./firestore-quota";
import { labProjects } from "./project-catalog";
import { overviewCell, parseOverviewRequest, type OverviewRequest, type OverviewSnapshot } from "./access-overview";

const grantFields = ["schema_version", "uid", "project_id", "status", "role", "expires_at_ms"];

/** Caller must verify Owner session. Bounded, read-only and never used for authorization. */
export async function readAccessOverview(request: OverviewRequest): Promise<OverviewSnapshot> {
  const input = parseOverviewRequest(request, labProjects.map(project => project.id));
  const ownerUid = getOwnerUid();
  if (!input || !ownerUid) throw new Error("Invalid overview request");
  const auth = await getLabAdminAuth();
  const db = getFirestore(auth.app);
  const pairs = input.uids.flatMap(uid => input.projectIds.map(projectId => ({ uid, projectId,
    ref: db.collection("portfolio_lab_projects").doc(projectId).collection("grants").doc(uid) })));
  const refs = pairs.filter(pair => pair.uid !== ownerUid).map(pair => pair.ref);
  const records = new Map<string, Record<string, unknown> | undefined>();
  for (let start = 0; start < refs.length; start += 50) {
    const part = refs.slice(start, start + 50);
    const snapshots = await firebaseQuota.run(() => db.getAll(...part, { fieldMask: grantFields }));
    for (const snapshot of snapshots) records.set(snapshot.ref.path, snapshot.data());
    if (part.some(ref => !records.has(ref.path))) throw new Error("Incomplete grant read");
  }
  const observedAt = Date.now();
  return { observedAt, cells: pairs.map(({ uid, projectId, ref }) =>
    overviewCell(uid, projectId, records.get(ref.path), ownerUid, observedAt)) };
}
