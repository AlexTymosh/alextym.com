import { expect, test } from "@playwright/test";
import { retainedAvatarStorage } from "../lib/portfolio-lab/profile-storage-reference";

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
