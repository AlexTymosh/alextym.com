import "server-only";
import { getFirestore } from "firebase-admin/firestore";
import { getLabAdminAuth, getOwnerUid } from "./firebase-server";
import { firebaseQuota } from "./firestore-quota";
import { auditEvent, AUDIT_LIMIT, type AuditEvent } from "./access-audit";

export async function readAccessAudit(actorUid: string): Promise<{ events: AuditEvent[]; omitted: number; limited: boolean }> {
  if (!actorUid || actorUid !== getOwnerUid()) throw new Error("Owner required");
  const auth = await getLabAdminAuth();
  const db = getFirestore(auth.app);
  const sources = [["portfolio_lab_grant_events", "grant"], ["portfolio_lab_directory_events", "organization"]] as const;
  const events: AuditEvent[] = [];
  let omitted = 0;
  let limited = false;
  for (const [collection, kind] of sources) {
    const snapshot = await firebaseQuota.run(() => db.collection(collection).orderBy("created_at_ms", "desc").limit(AUDIT_LIMIT + 1).get());
    limited ||= snapshot.size > AUDIT_LIMIT;
    for (const doc of snapshot.docs.slice(0, AUDIT_LIMIT)) {
      const event = auditEvent(doc.id, kind, doc.data());
      if (event) events.push(event); else omitted++;
    }
  }
  limited ||= events.length > AUDIT_LIMIT;
  return { events: events.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id)).slice(0, AUDIT_LIMIT), omitted, limited };
}
