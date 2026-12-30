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

/** Server only. A prepared host cannot also serve an ordinary release. */
export function preparedOwner(env: NodeJS.ProcessEnv) {
  const owner = env.PORTFOLIO_LAB_OWNER_UID?.trim() || "";
  return env.PFS_PREPARE_OWNER_SMOKE === "true" && env.VERCEL_ENV === "production" &&
    /^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA || "") &&
    env.PLATFORM_STORAGE_ACCOUNT_SMOKE_UI === "false" &&
    env.PLATFORM_STORAGE_ACCOUNT_PILOT_UI === "false" &&
    !!env.PFS_SITE_ORIGIN && env.PFS_SITE_ORIGIN === env.PORTFOLIO_LAB_ORIGIN &&
    storagePilotRole(owner, owner, env.PFS_MANAGED_ACTORS, true) === "owner";
}

export function preparedBinding(env: NodeJS.ProcessEnv, command: string) {
  if (!preparedOwner(env) ||
      !/^(check|open)\.\d{13}\.[0-9a-f]{64}\.(0|\d{13})\.(0|\d{13})\.(0|[0-9a-f]{64})$/.test(command))
    return null;
  return createHash("sha256").update([
    env.VERCEL_GIT_COMMIT_SHA, env.PFS_MANAGED_ACTORS, env.PFS_SITE_ORIGIN,
    env.PLATFORM_STORAGE_ACCOUNT_PILOT_ORIGIN, command.split(".")[2],
  ].join("\n")).digest("hex");
}
