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
