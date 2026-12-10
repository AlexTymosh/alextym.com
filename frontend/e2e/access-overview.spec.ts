import { expect, test } from "@playwright/test";
import { grantAssessment, overviewCell, parseOverviewRequest, validateOverview } from "../lib/portfolio-lab/access-overview";
import type { DirectoryUser } from "../lib/portfolio-lab/access-directory";

const uid = "member";
const projectId = "fleet_hub";
const owner = "owner";
const now = 1000;
const record = { schema_version: 1, uid, project_id: projectId, status: "active", role: "View" };
const user: DirectoryUser = { uid, name: "Member", email: null, alias: "", status: "Active", owner: false,
  disabled: false, linkedAccounts: [], lastSignIn: null, createdAt: null };

test("overview rejects invalid scope and bounded duplicates", () => {
  const valid = { uids: [uid, owner], projectIds: [projectId] };
  expect(parseOverviewRequest(valid, [projectId])).toEqual(valid);
  for (const invalid of [{ ...valid, uids: [uid, uid] }, { ...valid, uids: ["a/b"] }, { ...valid, projectIds: ["other"] },
    { ...valid, projectIds: [projectId, projectId] }, { ...valid, extra: true }, { ...valid, uids: [] },
    { ...valid, uids: Array.from({ length: 202 }, (_, i) => String(i)) }]) {
    expect(parseOverviewRequest(invalid, [projectId])).toBeNull();
  }
});

test("grant projection separates absent, invalid, revoked, expired and implicit Owner", () => {
  const cell = (value?: Record<string, unknown>) => overviewCell(uid, projectId, value, owner, now);
  expect(cell().state).toBe("None");
  expect(cell(record)).toMatchObject({ role: "View", state: "Assigned" });
  expect(cell({ ...record, expires_at_ms: now })).toMatchObject({ role: "No Access", state: "Expired", expiresAt: now });
  expect(cell({ ...record, status: "revoked" }).state).toBe("Revoked");
  expect(cell({ ...record, status: "revoked", expires_at_ms: now - 1 })).toMatchObject({ state: "Revoked", expiresAt: now - 1 });
  expect(cell({ ...record, status: "revoked", expires_at_ms: -1 }).state).toBe("Invalid");
  expect(cell({ ...record, status: "revoked", role: "Unknown" }).state).toBe("Invalid");
  expect(cell({ ...record, uid: "wrong" }).state).toBe("Invalid");
  expect(cell({ ...record, expires_at_ms: -1 }).state).toBe("Invalid");
  expect(overviewCell(owner, projectId, undefined, owner, now)).toMatchObject({ state: "Owner", role: "Admin" });
});

test("grant assessment does not imply current admission or room access", () => {
  const cell = overviewCell(uid, projectId, record, owner, now);
  expect(grantAssessment(user, cell)).toBe("Read-only grant");
  expect(grantAssessment({ ...user, disabled: true }, cell)).toBe("Account disabled");
  expect(grantAssessment({ ...user, status: "Invited" }, cell)).toBe("Invitation pending");
  expect(grantAssessment(user, { ...cell, projectId: "workforce_intelligence" })).toBe("Read-only grant");
  expect(grantAssessment(user, { ...cell, projectId: "workforce_intelligence", role: "Test" })).toBe("Test grant");
  expect(grantAssessment(user, { ...cell, projectId: "workforce_intelligence", role: "Admin" })).toBe("Project Admin grant");
  expect(grantAssessment(user, { ...cell, projectId: "sameplace" })).toBe("Room permissions also apply");
});

test("overview rejects incomplete and duplicate cells instead of showing false denial", () => {
  const request = { uids: [uid, owner], projectIds: [projectId] };
  const cells = [overviewCell(uid, projectId, record, owner, now), overviewCell(owner, projectId, undefined, owner, now)];
  expect(validateOverview({ cells, observedAt: now }, request)).toBe(true);
  expect(validateOverview({ cells: cells.slice(0, 1), observedAt: now }, request)).toBe(false);
  expect(validateOverview({ cells: [cells[0], cells[0]], observedAt: now }, request)).toBe(false);
  expect(validateOverview({ cells: [{ ...cells[0], role: "No Access" }, cells[1]], observedAt: now }, request)).toBe(false);
});
