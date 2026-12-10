import { expect, test } from "@playwright/test";
import { duplicateCandidates, emptyOrganization, matchesOrganization, organizationOptions, parseOrganizationChange, storedOrganization } from "../lib/portfolio-lab/directory-organization";
import { filterDirectory, type DirectoryUser } from "../lib/portfolio-lab/access-directory";

const account = (uid: string, fields: Partial<DirectoryUser> = {}): DirectoryUser => ({
  uid, name: uid, email: null, alias: "", status: "Active", owner: false, disabled: false,
  linkedAccounts: [], lastSignIn: null, createdAt: null, organization: emptyOrganization(), ...fields,
});
test("group and tag filters use normalized labels without confusing sentinel values", () => {
  const users = [account("a", { organization: { groups: ["Friends", "all"], tags: ["QA"], revision: 1 } }),
    account("b", { organization: { groups: ["friends"], tags: [], revision: 1 } }), account("c"), account("d", { organization: null })];
  expect(organizationOptions(users, "groups")).toEqual(["all", "Friends"]);
  expect(users.filter(user => matchesOrganization(user, "label:friends", "label:qa")).map(user => user.uid)).toEqual(["a"]);
  expect(users.filter(user => matchesOrganization(user, "label:all", "all")).map(user => user.uid)).toEqual(["a"]);
  expect(users.filter(user => matchesOrganization(user, "none", "none")).map(user => user.uid)).toEqual(["c"]);
  expect(filterDirectory(users, { query: "friends QA", status: "All", testOnly: false, sort: "name" }).map(user => user.uid)).toEqual(["a"]);
});
test("organization requests reject malformed, oversized and duplicate labels", () => {
  const request = { uid: "user", groups: ["  Friends  "], tags: ["Beta tester"], revision: 0 };
  expect(parseOrganizationChange(request)).toEqual({ ...request, groups: ["Friends"] });
  for (const bad of [{ ...request, uid: "a/b" }, { ...request, groups: ["Friends", "friends"] },
    { ...request, tags: ["a,b"] }, { ...request, tags: ["a\u202eb"] }, { ...request, groups: Array(9).fill("x") },
    { ...request, revision: Number.MAX_SAFE_INTEGER }, { ...request, revision: -1 }, { ...request, role: "Admin" }]) {
    expect(parseOrganizationChange(bad)).toBeNull();
  }
  expect(storedOrganization(undefined)).toEqual(emptyOrganization());
  expect(storedOrganization({ schema_version: 2, groups: [], tags: [], revision: 0 })).toBeNull();
});
test("possible duplicates use distinct UIDs and exact email overlap, never names or plus alias folding", () => {
  const provider = { provider: "google.com", name: "Google", email: "A@example.test", approved: true };
  const users = [account("a", { name: "Same name", email: "a@example.test", linkedAccounts: [provider] }),
    account("b", { email: " A@example.test " }), account("c", { name: "Same name", email: "a+other@example.test" })];
  expect(Array.from(duplicateCandidates(users))).toEqual([["a", ["b"]], ["b", ["a"]]]);
  expect(duplicateCandidates([users[0]]).size).toBe(0);
});
