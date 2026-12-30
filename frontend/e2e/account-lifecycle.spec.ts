import { expect, test } from "@playwright/test";
import { lifecycleSnapshot, nextLifecycle, parseLifecycleChange } from "../lib/portfolio-lab/account-lifecycle";
import { directoryStatus } from "../lib/portfolio-lab/access-directory";
import { labAdmissionDecision } from "../lib/portfolio-lab/admission-policy";
import { auditEvent } from "../lib/portfolio-lab/access-audit";

const uid = "member";
const owner = "owner";
const now = 1_800_000_000_500;
const active = { schema_version: 1, uid, status: "active", password_state: "user_set" };
const suspend = { uid, action: "suspend", revision: 0, confirmed: true } as const;

test("lifecycle input and snapshot protect Owner, invitations, reset and external restrictions", () => {
  expect(parseLifecycleChange(suspend)).toEqual(suspend);
  for (const invalid of [{ ...suspend, uid: "a/b" }, { ...suspend, confirmed: false }, { ...suspend, extra: true },
    { ...suspend, revision: -1 }, { ...suspend, action: "delete" }]) expect(parseLifecycleChange(invalid)).toBeNull();
  expect(lifecycleSnapshot(uid, owner, false, active)).toEqual({ status: "active", revision: 0, sessionsRevokedAt: null });
  for (const record of [{ ...active, status: "invited" }, { ...active, status: "suspended" },
    { ...active, password_state: "reset_pending" }, { ...active, admin_suspended: false }, { ...active, uid: "other" }]) {
    expect(lifecycleSnapshot(uid, owner, false, record)).toBeNull();
  }
  expect(lifecycleSnapshot(uid, owner, true, active)).toBeNull();
  expect(lifecycleSnapshot(owner, owner, false, { ...active, uid: owner })).toBeNull();
});

test("suspension, restoration and session invalidation preserve monotonic fences", () => {
  const initial = lifecycleSnapshot(uid, owner, false, active)!;
  const suspended = nextLifecycle(initial, suspend, now)!;
  expect(suspended).toEqual({ status: "suspended", revision: 1, sessionsRevokedAt: now });
  expect(nextLifecycle(suspended, suspend, now)).toBeNull();
  expect(nextLifecycle(initial, { ...suspend, action: "restore" }, now)).toBeNull();
  const record = { ...active, status: "suspended", admin_lifecycle_revision: 1, admin_suspended: true, admin_sessions_revoked_at_ms: now };
  expect(directoryStatus(uid, owner, false, record)).toBe("Suspended");
  expect(lifecycleSnapshot(uid, owner, false, record)).toEqual(suspended);
  const restored = nextLifecycle(suspended, { ...suspend, action: "restore", revision: 1 }, now - 1)!;
  expect(restored).toEqual({ status: "active", revision: 2, sessionsRevokedAt: now });
  const revoked = nextLifecycle(restored, { ...suspend, action: "revoke_sessions", revision: 2 }, now + 1000)!;
  expect(revoked).toEqual({ status: "active", revision: 3, sessionsRevokedAt: now + 1000 });
  const current = { ...record, status: "active", admin_lifecycle_revision: 2, admin_suspended: false };
  expect(labAdmissionDecision(uid, owner, "password", current, now + 1000, Math.floor(now / 1000))).toBe("denied");
  expect(labAdmissionDecision(uid, owner, "password", current, now + 1000, Math.floor(now / 1000) + 1)).toBe("allowed");
  expect(auditEvent("event", "organization", { schema_version: 1, uid, actor_uid: owner,
    action: "account_lifecycle_updated", operation: "restore", created_at_ms: now, after: restored })).toMatchObject({ action: "Account restored", revision: 2 });
});
