import { expect, test } from "@playwright/test";
import { storageOwnerReadiness } from "../lib/portfolio-lab/storage-owner-readiness";

test("only a verified pinned Owner can receive the disabled readiness contract", () => {
  expect(storageOwnerReadiness("member", "owner")).toBeNull();
  expect(storageOwnerReadiness("owner", "")).toBeNull();
  expect(storageOwnerReadiness("", "")).toBeNull();
  expect(storageOwnerReadiness("owner", "owner")).toMatchObject({
    availability: "disabled", gateway: "not-mounted", avatarSource: "legacy-profile",
  });
});

test("unknown usage and account state remain unknown, and no operation is available", () => {
  const status = storageOwnerReadiness("owner", "owner");
  expect(status).not.toBeNull();
  expect(status).toMatchObject({
    policy: { internalFreeSharePercent: 70, hardStopPercent: 90, paidUsage: "forbidden", residualBillingRisk: "accepted" },
    usage: null, providerAccountState: "unverified",
    releaseDecision: "r2-selected-pilot-pending",
    operations: { usage: false, reconcile: false, stop: false, activate: false, restart: false },
  });
  expect(status?.gates.map(gate => gate.status)).toEqual([
    "unverified", "unverified", "unverified", "legacy-only",
  ]);
});
