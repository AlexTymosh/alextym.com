import { expect, test } from "@playwright/test";
import { isProfileRevision, planLegacyProfileEdit, retainedAvatarStorage } from "../lib/portfolio-lab/profile-storage-reference";

test("only a valid server-owned reference survives a legacy name-only edit", () => {
  const link = { asset_id: "1234567812344abc8abc123456789abc", revision: 3 };
  const current = { avatar_source: "upload", avatar_data_url: "data:image/webp;base64,AAAA", revision: 4, avatar_storage: link };
  expect(retainedAvatarStorage(current, "upload", false)).toEqual(link);
  expect(retainedAvatarStorage(current, "upload", true)).toBeNull();
  expect(retainedAvatarStorage(current, "none", false)).toBeNull();
  expect(retainedAvatarStorage(current, "account", false)).toBeNull();
  expect(retainedAvatarStorage(undefined, "upload", false)).toBeNull();
  expect(retainedAvatarStorage({ ...current, avatar_storage: { ...link, revision: 5 } }, "upload", false)).toBeNull();
  expect(retainedAvatarStorage({ ...current, avatar_storage: { ...link, asset_id: "not-an-id" } }, "upload", false)).toBeNull();
  expect(retainedAvatarStorage({ ...current, avatar_storage: { ...link, url: "https://example.test" } }, "upload", false)).toBeNull();
});

const fallback = "data:image/webp;base64,AAAA";
const pointer = { asset_id: "1234567812344abc8abc123456789abc", revision: 3 };
const current = {
  avatar_source: "upload", avatar_data_url: fallback, revision: 4, avatar_storage: pointer,
  preferans_alias: "Example", directory_organization: { revision: 2 },
  future_server_field: { preserve: true },
};
const change = { firstName: "Updated", lastName: "Example", source: "upload", revision: 4, uploaded: null };

test("name edit targets only self-owned fields and leaves valid pointer untouched", () => {
  const supplied = { ...change, avatar_storage: { asset_id: "forged" }, directory_organization: {} };
  const result = planLegacyProfileEdit(current, supplied);
  expect(result).toEqual({
    status: 200,
    fields: {
      first_name: "Updated", last_name: "Example", avatar_source: "upload",
      avatar_data_url: fallback, revision: 5,
    },
    removeStorage: false,
  });
  expect(current.avatar_storage).toEqual(pointer);
  expect(current.future_server_field).toEqual({ preserve: true });
});

test("replacement or removal deletes only the dormant pointer", () => {
  for (const [source, uploaded, photo] of [
    ["none", null, null], ["account", null, null],
    ["github.com", null, null], ["upload", "data:image/webp;base64,BBBB", "data:image/webp;base64,BBBB"],
  ] as const) {
    const result = planLegacyProfileEdit(current, { ...change, source, uploaded });
    expect(result.status).toBe(200);
    if (result.status !== 200) throw new Error("Expected accepted edit");
    expect(result.removeStorage).toBe(true);
    expect(result.fields.avatar_data_url).toBe(photo);
    expect(result.fields).not.toHaveProperty("avatar_storage");
    expect(result.fields).not.toHaveProperty("preferans_alias");
  }
});

test("the current transaction must contain a valid fallback when no new image is supplied", () => {
  for (const snapshot of [
    { ...current, avatar_source: "none" },
    { ...current, avatar_data_url: null },
    { ...current, avatar_data_url: "data:image/png;base64,AAAA" },
    { ...current, avatar_data_url: "data:image/webp;base64," + "A".repeat(134_000) },
  ]) expect(planLegacyProfileEdit(snapshot, change)).toEqual({ status: 400 });
  expect(planLegacyProfileEdit(undefined, { ...change, revision: 0 })).toEqual({ status: 400 });
  const repaired = planLegacyProfileEdit({ ...current, avatar_storage: { ...pointer, revision: 5 } }, change);
  expect(repaired).toMatchObject({ status: 200, removeStorage: true });
});

test("CAS rejects stale, corrupt and exhausted revisions without writing", () => {
  for (const invalid of [null, -1, 3.5, Number.NaN, "4", Number.MAX_SAFE_INTEGER + 1]) {
    expect(isProfileRevision(invalid)).toBe(false);
    expect(planLegacyProfileEdit({ ...current, revision: invalid }, change)).toEqual({ status: 409 });
  }
  expect(planLegacyProfileEdit(current, { ...change, revision: 3 })).toEqual({ status: 409 });
  const limit = Number.MAX_SAFE_INTEGER;
  expect(planLegacyProfileEdit({ ...current, revision: limit }, { ...change, revision: limit })).toEqual({ status: 409 });
  expect(planLegacyProfileEdit({ ...current, revision: limit - 1 }, { ...change, revision: limit - 1 }))
    .toMatchObject({ status: 200, fields: { revision: limit } });
});

test("initial and legacy documents without a revision retain compatible create semantics", () => {
  for (const snapshot of [undefined, { preferans_alias: "Example" }]) {
    expect(planLegacyProfileEdit(snapshot, { ...change, source: "none", revision: 0 })).toMatchObject({
      status: 200, fields: { revision: 1, avatar_data_url: null }, removeStorage: false,
    });
  }
});
