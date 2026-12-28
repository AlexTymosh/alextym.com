import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { retrievePortrait, storageOriginForSite, validDeliveryPermit } from "../lib/portfolio-lab/storage-direct-delivery";
import { matchesSyntheticSmoke, storagePilotMode, syntheticSmokeBytes } from "../lib/portfolio-lab/storage-smoke";
import { storageOwnerReadiness, storagePilotRole } from "../lib/portfolio-lab/storage-owner-readiness";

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
    policy: { internalFreeSharePercent: 70, hardStopPercent: 90, paidUsage: "forbidden", residualBillingRisk: "separate-approval-required" },
    usage: null, providerAccountState: "unverified",
    releaseDecision: "r2-selected-pilot-pending",
    operations: { usage: false, reconcile: false, stop: false, activate: false, restart: false },
  });
  expect(status?.gates.map(gate => gate.status)).toEqual([
    "unverified", "unverified", "unverified", "legacy-only",
  ]);
});


test("direct delivery is pinned to the configured first-party storage origin", () => {
  expect(storageOriginForSite("https://fixture.example", "https://storage.fixture.example")).toBe("https://storage.fixture.example");
  for (const origin of ["https://storage.other.example", "https://storage.fixture.example/redirect",
    "https://storage.fixture.example?redirect=1", "https://storage.fixture.example:444",
    "https://storage.fixture.example@other.example", "http://storage.fixture.example"]) {
    expect(storageOriginForSite("https://fixture.example", origin)).toBeNull();
  }
  expect(storageOriginForSite("https://example.workers.dev", "https://storage.example.workers.dev")).toBeNull();
  const permit = { body: "{}", time: "1234567890000", nonce: "123456789abc4def8abcdef012345678", signature: "ab".repeat(32) };
  expect(validDeliveryPermit(permit)).toBe(true);
  expect(validDeliveryPermit({ ...permit, url: "https://other.example" })).toBe(false);
  expect(validDeliveryPermit({ ...permit, signature: "bad" })).toBe(false);
});

test("retrieval sends only a one-use permit to storage, rejects redirects and bounds bytes", async () => {
  const site = "https://fixture.example", origin = "https://storage.fixture.example";
  const permit = { body: "{}", time: "1234567890000", nonce: "123456789abc4def8abcdef012345678", signature: "ab".repeat(32) };
  const original = globalThis.fetch;
  let attempts = 0;
  let oversized = false;
  try {
    globalThis.fetch = async (url, init) => {
      attempts++;
      expect(url).toBe(origin + "/v3/delivery");
      expect(init).toMatchObject({ method: "POST", body: JSON.stringify(permit), credentials: "omit", cache: "no-store", redirect: "error" });
      expect(init?.headers).toBeUndefined();
      return new Response(new Uint8Array(oversized ? 250 * 1024 + 1 : 20), { headers: { "content-type": "image/webp" } });
    };
    await expect(retrievePortrait("https://storage.other.example", site, permit)).rejects.toThrow();
    expect(attempts).toBe(0);
    expect((await retrievePortrait(origin, site, permit)).size).toBe(20);
    oversized = true;
    await expect(retrievePortrait(origin, site, permit)).rejects.toThrow("Image too large");
    expect(attempts).toBe(2);
  } finally { globalThis.fetch = original; }
});

test("finite account cohort is distinct from Owner administration", () => {
  const hash = (uid: string) => createHash("sha256").update("pfs-owner-v1\0" + uid).digest("hex");
  const actors = [hash("owner"), hash("member")].join(",");
  expect(storagePilotRole("owner", "owner", actors)).toBe("owner");
  expect(storagePilotRole("member", "owner", actors)).toBe("member");
  expect(storagePilotRole("outsider", "owner", actors)).toBeNull();
  expect(storagePilotRole("member", "owner", hash("member"))).toBeNull();
  expect(storagePilotRole("member", "owner", undefined)).toBeNull();
  expect(storagePilotRole("owner", "owner", hash("owner") + "," + hash("owner"))).toBeNull();
});

test("synthetic smoke is opt-in, mutually exclusive and restricted to one Owner", () => {
  expect(storagePilotMode(undefined, undefined)).toBeNull();
  expect(storagePilotMode("true", "true")).toBeNull();
  expect(storagePilotMode("true", "false")).toBe("account");
  expect(storagePilotMode("false", "true")).toBe("smoke");
  const hash = (uid: string) => createHash("sha256").update("pfs-owner-v1\0" + uid).digest("hex");
  expect(storagePilotRole("owner", "owner", hash("owner"), true)).toBe("owner");
  expect(storagePilotRole("member", "owner", hash("owner") + "," + hash("member"), true)).toBeNull();
  expect(storagePilotRole("owner", "owner", hash("owner") + "," + hash("member"), true)).toBeNull();
});

test("synthetic file bytes are fixed, with no alternative image accepted", () => {
  const bytes = syntheticSmokeBytes();
  expect(bytes.byteLength).toBe(79);
  expect(matchesSyntheticSmoke(bytes.buffer)).toBe(true);
  bytes[20] ^= 1;
  expect(matchesSyntheticSmoke(bytes.buffer)).toBe(false);
  expect(matchesSyntheticSmoke(new ArrayBuffer(80))).toBe(false);
});
