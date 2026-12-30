import { expect, test } from "@playwright/test";
import { directoryStatus, filterDirectory, hasTestEmail, validDirectoryUid,
  type DirectoryUser } from "../lib/portfolio-lab/access-directory";

const account = (uid: string, fields: Partial<DirectoryUser> = {}): DirectoryUser => ({
  uid, name: uid, email: null, alias: "", status: "Active", owner: false, disabled: false,
  linkedAccounts: [], lastSignIn: null, createdAt: null, ...fields,
});
const users = [
  account("uid-a", { name: "Taylor Example", email: "primary@example.test", alias: "Table player",
    linkedAccounts: [{ provider: "google.com", name: "Google", email: "secondary@example.test", approved: true }] }),
  account("uid-b", { name: "Alpha Example", email: "person@example.com", status: "Disabled", disabled: true,
    lastSignIn: "2026-01-01T12:00:00Z" }),
  account("uid-c", { name: "Taylor Example", email: "primary@example.test", status: "Invited" }),
];
const filters = { query: "", status: "All" as const, testOnly: false, sort: "name" as const };

test("directory search covers linked emails, nickname, UID, name and provider without merging identities", () => {
  for (const query of ["secondary@example.test", "table PLAYER", "uid-a", "Google Taylor"]) {
    expect(filterDirectory(users, { ...filters, query }).map(user => user.uid)).toEqual(["uid-a"]);
  }
  expect(filterDirectory(users, { ...filters, query: "primary@example.test" }).map(user => user.uid)).toEqual(["uid-a", "uid-c"]);
  expect(filterDirectory(users, { ...filters, status: "Disabled" }).map(user => user.uid)).toEqual(["uid-b"]);
  expect(filterDirectory(users, { ...filters, testOnly: true }).map(user => user.uid)).toEqual(["uid-a", "uid-c"]);
  expect(filterDirectory(users, { ...filters, sort: "recent" })[0].uid).toBe("uid-b");
  expect(hasTestEmail(account("ordinary", { email: "test@example.com" }))).toBe(false);
  expect(users.map(user => user.uid)).toEqual(["uid-a", "uid-b", "uid-c"]);
});

test("directory labels never confuse disabled, invited, malformed or implicit owner identities", () => {
  expect(directoryStatus("u", "owner", false, { schema_version: 1, uid: "u", status: "active" })).toBe("Active");
  expect(directoryStatus("u", "owner", false, { schema_version: 1, uid: "u", status: "invited" })).toBe("Invited");
  expect(directoryStatus("u", "owner", false, { schema_version: 1, uid: "other", status: "active" })).toBe("Restricted");
  expect(directoryStatus("owner", "owner", false)).toBe("Owner");
  expect(directoryStatus("owner", "owner", true)).toBe("Disabled");
  for (const invalid of ["", "..", "a/b", "a\n", "a".repeat(129), ["a"]]) expect(validDirectoryUid(invalid)).toBe(false);
  expect(validDirectoryUid("uid-a")).toBe(true);
});
