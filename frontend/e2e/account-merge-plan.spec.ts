import { expect, test } from "@playwright/test";
import { mergeAccountOrder, mergedGrantRole, planMergedGrant, planProviderConflicts } from "../lib/portfolio-lab/account-merge-plan";
import type { ProjectRole } from "../lib/portfolio-lab/project-grants";

const project = "sameplace";
const now = 10_000;
function grant(uid: string, role: ProjectRole, expiresAt: number | null = null, status = "active") {
  return { schema_version: 1, uid, project_id: project, role, status, revision: 1, ...(expiresAt === null ? {} : { expires_at_ms: expiresAt }) };
}

test("temporary Admin falls back to permanent View at expiry, independently of merge direction", () => {
  const inputs = [{ uid: "a", record: grant("a", "View") }, { uid: "b", record: grant("b", "Admin", now + 100) }];
  const windows = planMergedGrant(project, inputs, now)!;
  expect(windows).toEqual([{ role: "Admin", expiresAt: now + 100 }, { role: "View", expiresAt: null }]);
  expect(planMergedGrant(project, [...inputs].reverse(), now)).toEqual(windows);
  expect(mergedGrantRole(windows, now + 99)).toBe("Admin");
  expect(mergedGrantRole(windows, now + 100)).toBe("View");
});

test("permanent higher role dominates lower temporary roles; revoked and expired roles never revive", () => {
  expect(planMergedGrant(project, [{ uid: "a", record: grant("a", "Admin") }, { uid: "b", record: grant("b", "View", now + 100) }], now)).toEqual([{ role: "Admin", expiresAt: null }]);
  expect(planMergedGrant(project, [{ uid: "a", record: grant("a", "Admin", null, "revoked") }, { uid: "b", record: grant("b", "Test", now) }], now)).toEqual([]);
  expect(planMergedGrant(project, [{ uid: "a", record: grant("a", "View", now + 20) }, { uid: "b", record: grant("b", "View", now + 100) }], now)).toEqual([{ role: "View", expiresAt: now + 100 }]);
});

test("malformed grant, UID mismatch, unsupported role and invalid time fail closed", () => {
  const input = (record: Record<string, unknown>) => [{ uid: "a", record }, { uid: "b", record: undefined }];
  for (const record of [grant("b", "Admin"), { ...grant("a", "Admin"), expires_at_ms: null }, { ...grant("a", "Admin"), status: "unknown" }, { ...grant("a", "Admin"), role: "Owner" }, { ...grant("a", "Admin"), revision: -1 }, { ...grant("a", "Admin"), project_id: "other" }]) {
    expect(planMergedGrant(project, input(record), now)).toBeNull();
  }
  expect(planMergedGrant(project, input(grant("a", "Admin")), NaN)).toBeNull();
  expect(mergedGrantRole([{ role: "Admin", expiresAt: NaN }], now)).toBeNull();
});

test("Owner always survives and identical or invalid UIDs are rejected", () => {
  expect(mergeAccountOrder("a", "owner", "owner")).toEqual({ targetUid: "owner", sourceUid: "a" });
  expect(mergeAccountOrder("owner", "a", "owner")).toEqual({ targetUid: "owner", sourceUid: "a" });
  expect(mergeAccountOrder("a", "a", "owner")).toBeNull();
  expect(mergeAccountOrder("a/b", "c", "owner")).toBeNull();
});

test("provider conflicts require a user decision; unapproved providers are not silently admitted", () => {
  const a = { uid: "a", providers: [{ provider: "password", subject: "a", approved: true }, { provider: "google.com", subject: "g1", approved: true }] };
  const b = { uid: "b", providers: [{ provider: "password", subject: "b", approved: true }, { provider: "google.com", subject: "g2", approved: true }, { provider: "github.com", subject: "gh", approved: false }] };
  expect(planProviderConflicts([a, b])).toEqual(expect.arrayContaining([{ provider: "password", reason: "multiple_subjects" }, { provider: "google.com", reason: "multiple_subjects" }, { provider: "github.com", reason: "unapproved_binding" }]));
  expect(planProviderConflicts([a, { uid: "b", providers: [{ provider: "microsoft.com", subject: "m1", approved: true }] }])).toEqual([]);
});
