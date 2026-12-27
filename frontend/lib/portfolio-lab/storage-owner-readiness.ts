import { createHash } from "node:crypto";

// Server-only use after the existing lab session has been verified. Backend
// and durable authority independently enforce the same immutable plan cohort.
export function storagePilotRole(uid: string, owner: string, actors: string | undefined, smoke = false): "owner" | "member" | null {
  if (!owner || !uid || !actors) return null;
  const list = actors.split(",");
  const hash = (value: string) => createHash("sha256").update("pfs-owner-v1\0" + value).digest("hex");
  if ((smoke && list.length !== 1) || list.length > 8 || list.some(value => !/^[0-9a-f]{64}$/.test(value)) ||
      new Set(list).size !== list.length || list[0] !== hash(owner) ||
      list.slice(1).join(",") !== list.slice(1).sort().join(",")) return null;
  if (uid === owner) return "owner";
  return list.includes(hash(uid)) ? "member" : null;
}

/**
 * Release contract for the deliberately unmounted storage gateway.
 * This describes what this build permits, not live provider/account state.
 * Call only after the host has verified the session; this is not authentication.
 */
export function storageOwnerReadiness(sessionUid: string, pinnedOwnerUid: string) {
  if (!pinnedOwnerUid || sessionUid !== pinnedOwnerUid) return null;
  return {
    availability: "disabled",
    gateway: "not-mounted",
    avatarSource: "legacy-profile",
    policy: { internalFreeSharePercent: 70, hardStopPercent: 90, paidUsage: "forbidden", residualBillingRisk: "separate-approval-required" },
    // No verified counters, timestamps or balance. Unknown must never become zero.
    usage: null,
    providerAccountState: "unverified",
    releaseDecision: "r2-selected-pilot-pending",
    gates: [
      { id: "account-budget", status: "unverified", title: "R2 account-wide budget and billing evidence" },
      { id: "authority", status: "unverified", title: "Independent admission and billing evidence" },
      { id: "lifecycle", status: "unverified", title: "Provider deletion, absence and recovery" },
      { id: "profile", status: "legacy-only", title: "Live profile attachment and delivery" },
    ],
    operations: { usage: false, reconcile: false, stop: false, activate: false, restart: false },
  } as const;
}
