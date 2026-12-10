import type { DirectoryOrganization } from "./directory-organization";
import type { LifecycleSnapshot } from "./account-lifecycle";

/** Administrative presentation model. These values never authorize an operation. */
export const directoryStatuses = ["Owner", "Active", "Invited", "Suspended", "Disabled", "Restricted"] as const;
export type DirectoryStatus = typeof directoryStatuses[number];
export type DirectoryProvider = { provider: string; name: string; email: string | null; approved: boolean };
export type DirectoryUser = {
  uid: string;
  name: string;
  email: string | null;
  alias: string;
  organization?: DirectoryOrganization | null;
  status: DirectoryStatus;
  owner: boolean;
  disabled: boolean;
  linkedAccounts: DirectoryProvider[];
  lastSignIn: string | null;
  createdAt: string | null;
};
export type DirectoryGrant = {
  projectId: string;
  role: "No Access" | "View" | "Test" | "Admin";
  revision: number;
  editable: boolean;
  expired: boolean;
  expiresAt: number | null;
};
export type DirectoryDetail = DirectoryUser & { grants: DirectoryGrant[]; canEditAlias: boolean; canEditOrganization?: boolean; lifecycle?: LifecycleSnapshot | null };
export type DirectoryBatch = { users: DirectoryUser[]; next: string | null; missingAccounts: number; scanned: number };
export type DirectorySort = "name" | "recent";
export type DirectoryFilters = { query: string; status: DirectoryStatus | "All"; testOnly: boolean; sort: DirectorySort };

export function validDirectoryUid(uid: unknown): uid is string {
  return typeof uid === "string" && uid.length > 0 && uid.length <= 128 &&
    uid !== "." && uid !== ".." && !/[\/\u0000-\u001f\u007f-\u009f]/.test(uid);
}

export function identityMatches(uid: string, identity: Record<string, unknown> | undefined): boolean {
  return identity?.schema_version === 1 && identity.uid === uid;
}

export function directoryStatus(uid: string, ownerUid: string, disabled: boolean, identity?: Record<string, unknown>): DirectoryStatus {
  if (disabled) return "Disabled";
  if (uid === ownerUid) return "Owner";
  if (!identityMatches(uid, identity)) return "Restricted";
  if (identity?.status === "active") return "Active";
  if (identity?.status === "invited") return "Invited";
  if (identity?.status === "suspended") return "Suspended";
  return "Restricted";
}

const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase("en");
const emailIsTest = (value: string | null) => Boolean(value && /@[^@\s]+\.test$/i.test(value.trim()));
export function hasTestEmail(user: DirectoryUser): boolean {
  return emailIsTest(user.email) || user.linkedAccounts.some(account => emailIsTest(account.email));
}

export function filterDirectory(users: readonly DirectoryUser[], filters: DirectoryFilters): DirectoryUser[] {
  const tokens = normalize(filters.query).trim().split(/\s+/).filter(Boolean);
  const match = users.filter(user => {
    if (filters.status !== "All" && user.status !== filters.status) return false;
    if (filters.testOnly && !hasTestEmail(user)) return false;
    const haystack = normalize([user.name, user.email ?? "", user.uid, user.alias, ...(user.organization?.groups ?? []), ...(user.organization?.tags ?? []),
      ...user.linkedAccounts.flatMap(account => [account.name, account.email ?? ""])].join(" "));
    return tokens.every(token => haystack.includes(token));
  });
  const time = (value: string | null) => value ? Date.parse(value) || 0 : 0;
  return match.sort((a, b) => (filters.sort === "recent" ? time(b.lastSignIn) - time(a.lastSignIn) : 0) ||
    a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.uid.localeCompare(b.uid, "en"));
}
