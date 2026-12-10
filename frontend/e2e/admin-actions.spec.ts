import { expect, test } from "@playwright/test";
import { parseBulkRequest, planGrant, sameBefore, type BulkInput } from "../lib/portfolio-lab/bulk-access";
import { auditEvent } from "../lib/portfolio-lab/access-audit";

const now = 1_800_000_000_000;
const projects = ["fleet_hub", "sameplace"];
const input: BulkInput = { projectId: "fleet_hub", uids: ["a", "b"], role: "Test", expiry: "until", expiresAt: now + 3600000 };
const grant = (extra = {}) => ({ schema_version: 1, uid: "a", project_id: "fleet_hub", role: "View", status: "active", revision: 1, ...extra });

test("bulk input is bounded, exact, and rejects invalid dates and duplicate recipients", () => {
  expect(parseBulkRequest({ action: "preview", input }, projects, now)).toEqual({ action: "preview", input });
  for (const bad of [{ ...input, uids: ["a", "a"] }, { ...input, uids: ["a/b"] }, { ...input, uids: Array.from({ length: 21 }, (_, i) => `uid${i}`) },
    { ...input, projectId: "unknown" }, { ...input, expiresAt: now }, { ...input, expiresAt: now + 366 * 86400000 },
    { ...input, expiry: "permanent" }, { ...input, role: "No Access" }, { ...input, extra: true }]) {
    expect(parseBulkRequest({ action: "preview", input: bad }, projects, now)).toBeNull();
  }
  expect(parseBulkRequest({ action: ["preview"], input }, projects, now)).toBeNull();
  const rows = [planGrant("a", input, undefined, "owner", now)!, planGrant("b", input, undefined, "owner", now)!];
  expect(parseBulkRequest({ action: "apply", input, expected: rows.map(row => row.before) }, projects, now)).not.toBeNull();
  expect(parseBulkRequest({ action: "apply", input, expected: [rows[0].before, rows[0].before] }, projects, now)).toBeNull();
});

test("bulk planning preserves expiry, requires explicit renewal and protects invalid records and Owner", () => {
  const future = now + 7200000;
  const keep: BulkInput = { ...input, expiry: "keep", expiresAt: null };
  const row = planGrant("a", keep, grant({ expires_at_ms: future }), "owner", now)!;
  expect(row.after).toEqual({ role: "Test", expiresAt: future });
  expect(row.changed).toBe(true);
  expect(planGrant("a", { ...keep, role: "View" }, grant({ expires_at_ms: future }), "owner", now)?.changed).toBe(false);
  expect(planGrant("a", keep, grant({ expires_at_ms: now - 1 }), "owner", now)).toBeNull();
  expect(planGrant("a", keep, grant({ status: "revoked", expires_at_ms: now - 1 }), "owner", now)).toBeNull();
  expect(planGrant("a", keep, grant({ status: "revoked", expires_at_ms: future }), "owner", now)?.after.expiresAt).toBe(future);
  expect(planGrant("a", { ...keep, expiry: "permanent" }, grant({ status: "revoked", expires_at_ms: now - 1 }), "owner", now)?.after.expiresAt).toBeNull();
  expect(planGrant("a", keep, grant({ revision: Number.MAX_SAFE_INTEGER - 1 }), "owner", now)).toBeNull();
  expect(planGrant("a", input, grant({ expires_at_ms: now - 1 }), "owner", now)?.after.expiresAt).toBe(input.expiresAt);
  expect(planGrant("owner", input, undefined, "owner", now)).toBeNull();
  expect(planGrant("a", input, grant({ uid: "wrong" }), "owner", now)).toBeNull();
  expect(planGrant("a", input, grant({ revision: "1" }), "owner", now)).toBeNull();
  const revoke: BulkInput = { ...keep, role: "No Access", expiry: "permanent" };
  expect(planGrant("a", revoke, undefined, "owner", now)?.changed).toBe(false);
  expect(planGrant("a", revoke, grant({ status: "revoked" }), "owner", now)?.changed).toBe(false);
  expect(planGrant("a", revoke, grant(), "owner", now)?.after).toEqual({ role: "No Access", expiresAt: null });
  expect(sameBefore(row.before, { ...row.before, revision: 2 })).toBe(false);
  expect(sameBefore(row.before, { ...row.before, expiresAt: future + 1 })).toBe(false);
});

test("audit projects known events without returning arbitrary fields", () => {
  const event = auditEvent("id", "grant", { schema_version: 1, uid: "a", actor_uid: "owner", created_at_ms: now,
    action: "project_grant_updated", project_id: "fleet_hub", role: "Test", revision: 2, source: "bulk_access",
    after: { expiresAt: now + 100000 }, secret: "do not serialize" });
  expect(event).toMatchObject({ uid: "a", source: "Bulk", role: "Test", expiresAt: now + 100000, revision: 2 });
  expect(event).not.toHaveProperty("secret");
  expect(auditEvent("id", "grant", { schema_version: 1, uid: "a", actor_uid: "owner", created_at_ms: now, action: "unknown" })).toBeNull();
  expect(auditEvent("id", "organization", { schema_version: 1, uid: "a", actor_uid: "owner", created_at_ms: now,
    action: "directory_organization_updated", after: { revision: 3, groups: ["Friends"] } })).toMatchObject({ action: "Groups and tags", revision: 3 });
});
