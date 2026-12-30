import { ownerCycle } from "../lib/portfolio-lab/storage-cycle";
import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { retrievePortrait, storageOriginForSite, validDeliveryPermit } from "../lib/portfolio-lab/storage-direct-delivery";
import { matchesSyntheticSmoke, storagePilotMode, syntheticSmokeBytes } from "../lib/portfolio-lab/storage-smoke";
import { STORAGE_LANGUAGE_COOKIE, storageAssetState, storageLanguage, storageMessage, type StorageMessage } from "../lib/portfolio-lab/storage-language";
import storageRussian from "../lib/portfolio-lab/storage-messages.ru.json";
import { preparedBinding, storageOwnerReadiness, storagePilotRole } from "../lib/portfolio-lab/storage-owner-readiness";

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

test("storage language defaults to Russian and only explicit English is accepted", () => {
  for (const invalid of [undefined, null, "", "ru", "en-US", "EN", "unexpected"]) {
    expect(storageLanguage(invalid)).toBe("ru");
  }
  expect(storageLanguage("en")).toBe("en");
  expect(STORAGE_LANGUAGE_COOKIE).not.toBe("access_management_lang");
  expect(storageMessage("ru", "File storage")).toBe("\u0424\u0430\u0439\u043b\u043e\u0432\u043e\u0435 \u0445\u0440\u0430\u043d\u0438\u043b\u0438\u0449\u0435");
  expect(storageMessage("en", "File storage")).toBe("File storage");
});

test("all storage translations preserve placeholders and English source messages", () => {
  for (const key of Object.keys(storageRussian) as StorageMessage[]) {
    const russian = storageMessage("ru", key);
    expect(russian).toMatch(/[\u0400-\u04ff]/);
    expect(russian.match(/\{\d+\}/g)).toEqual(key.match(/\{\d+\}/g));
    expect(storageMessage("en", key)).toBe(key);
  }
  for (const locale of ["ru", "en"] as const) {
    expect(storageMessage(locale, "At most {0}% of verified free allowance", 70)).toContain("70%");
    expect(storageMessage(locale, "{0}% of internal allocation", 90)).toContain("90%");
  }
});

test("storage asset states stay machine-readable and only their presentation is localized", () => {
  const state = "delete-uncertain";
  expect(storageAssetState("en", state)).toBe("Deletion outcome unknown");
  expect(storageAssetState("ru", state)).toMatch(/[\u0400-\u04ff]/);
  expect(state).toBe("delete-uncertain");
  expect(storageAssetState("en", "unknown-future-state")).toBe("Unknown");
  expect(storageAssetState("ru", null)).toBe(storageMessage("ru", "Unknown"));
  expect(storageMessage("ru", "Asset state: {0} — diagnostic stopped.", storageAssetState("ru", "deleted"))).not.toContain("{0}");
});

test("preparation binds the production build, Owner and both origins to a fresh challenge", () => {
  const actor = createHash("sha256").update("pfs-owner-v1\0owner").digest("hex");
  const env = {
    NODE_ENV: "production", VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: "a".repeat(40),
    PORTFOLIO_LAB_OWNER_UID: "owner", PFS_MANAGED_ACTORS: actor, PFS_PREPARE_OWNER_SMOKE: "true",
    PLATFORM_STORAGE_ACCOUNT_SMOKE_UI: "false", PLATFORM_STORAGE_ACCOUNT_PILOT_UI: "false",
    PFS_SITE_ORIGIN: "https://example.org", PORTFOLIO_LAB_ORIGIN: "https://example.org",
    PLATFORM_STORAGE_ACCOUNT_PILOT_ORIGIN: "https://storage.example.org",
  } as const;
  const command = "check.1700000000000." + "b".repeat(64) + ".0.0.0";
  expect(preparedBinding(env, command)).toBe("17d4cf4963b8088d93578ecd45bd709c210a54ca654184c7743e5c5d19063caf");
  for (const change of [
    { PFS_MANAGED_ACTORS: "f".repeat(64) }, { PORTFOLIO_LAB_ORIGIN: "" }, { VERCEL_ENV: "preview" },
    { PLATFORM_STORAGE_ACCOUNT_SMOKE_UI: "true" }, { PLATFORM_STORAGE_ACCOUNT_PILOT_UI: "true" },
    { VERCEL_GIT_COMMIT_SHA: "" }, { PFS_PREPARE_OWNER_SMOKE: "false" },
  ]) expect(preparedBinding({ ...env, ...change }, command)).toBeNull();
  expect(preparedBinding(env, "open")).toBeNull();
});

test("prepared Owner runs one ordered cycle and stops at any uncertain result", async () => {
  const site = "https://example.org", storage = "https://storage.example.org";
  const original = globalThis.fetch;
  const expiry = Date.now() + 600_000;
  const steps = ["owner-ready", "upload", "read", "portrait", "delete", "usage"];
  try {
    for (const failure of [...steps, "none"]) {
      const log: string[] = [];
      let id = "";
      globalThis.fetch = async (input, init) => {
        const url = new URL(String(input), site);
        const op = url.searchParams.get("op") || "portrait";
        log.push(op);
        expect(init?.redirect).toBe("error");
        if (op === failure && op !== "portrait") return new Response(null, { status: 503 });
        if (op === "owner-ready") return Response.json({ expires_ms: expiry, grant: "d".repeat(64) });
        expect(new Headers(init?.headers).get("x-pfs-cycle")).toBe(op === "portrait" ? null : "d".repeat(64));
        if (op === "upload") {
          expect(new Headers(init?.headers).get("idempotency-key")).toBe(id);
          expect(await new Response(init?.body).arrayBuffer()).toEqual(syntheticSmokeBytes().buffer);
          return Response.json({ asset_id: id, state: "ready" }, { status: 201 });
        }
        if (op === "read") return Response.json({
          body: "{}", time: "1700000000000", nonce: id, signature: "a".repeat(64),
        });
        if (op === "portrait") {
          expect(url.origin).toBe(storage);
          expect(init?.credentials).toBe("omit");
          const portrait = Buffer.from("UklGRjgAAABXRUJQVlA4ICwAAADwAQCdASoCAAIAAQAcJaACdLoB+AAFQIAAm//PTNeYP8nP/nYNiXa8AAAAAA==", "base64");
          if (failure === "portrait") portrait[0] ^= 1;
          return new Response(portrait, { headers: { "content-type": "image/webp" } });
        }
        if (op === "delete") return Response.json({ asset_id: id, state: "deleted" });
        return Response.json({ stopped: true, expires_ms: expiry, usage: { calls: 3, emergency: 1, r2_a: 8, r2_b: 4 } });
      };
      const cycle = ownerCycle(storage, site, value => { id = value; });
      if (failure === "none") await expect(cycle).resolves.toMatchObject({ stopped: true });
      else await expect(cycle).rejects.toThrow();
      expect(log).toEqual(failure === "none" ? steps : steps.slice(0, steps.indexOf(failure) + 1));
      expect(Boolean(id)).toBe(failure !== "owner-ready");
    }
  } finally { globalThis.fetch = original; }
});
