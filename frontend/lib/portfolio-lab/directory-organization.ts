import { validDirectoryUid, type DirectoryUser } from "./access-directory";

export type DirectoryOrganization = { groups: string[]; tags: string[]; revision: number };
export type OrganizationChange = DirectoryOrganization & { uid: string };
export const emptyOrganization = (): DirectoryOrganization => ({ groups: [], tags: [], revision: 0 });
export const labelKey = (label: string) => label.normalize("NFKC").toLocaleLowerCase("en");

export function organizationLabels(value: unknown, limit: number): string[] | null {
  if (!Array.isArray(value) || value.length > limit) return null;
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || item.length > 80 || /[,\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(item)) return null;
    const label = item.normalize("NFKC").trim().replace(/\s+/g, " ");
    if (!label || label.length > 40 || /[,\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(label) || seen.has(labelKey(label))) return null;
    labels.push(label); seen.add(labelKey(label));
  }
  return labels.sort((a, b) => labelKey(a).localeCompare(labelKey(b), "en"));
}
function validRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
export function storedOrganization(value: unknown): DirectoryOrganization | null {
  if (value === undefined) return emptyOrganization();
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== 4 || record.schema_version !== 1 || !validRevision(record.revision)) return null;
  const groups = organizationLabels(record.groups, 8), tags = organizationLabels(record.tags, 12);
  return groups && tags ? { groups, tags, revision: record.revision } : null;
}
export function parseOrganizationChange(value: unknown): OrganizationChange | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== 4 || !validDirectoryUid(record.uid) || !validRevision(record.revision) || record.revision >= Number.MAX_SAFE_INTEGER) return null;
  const groups = organizationLabels(record.groups, 8), tags = organizationLabels(record.tags, 12);
  return groups && tags ? { uid: record.uid, groups, tags, revision: record.revision } : null;
}
export function sameOrganization(a: DirectoryOrganization, b: DirectoryOrganization): boolean {
  return JSON.stringify(a.groups) === JSON.stringify(b.groups) && JSON.stringify(a.tags) === JSON.stringify(b.tags);
}
export function organizationOptions(users: readonly DirectoryUser[], field: "groups" | "tags"): string[] {
  const labels = new Map<string, string>();
  for (const user of users) for (const label of user.organization?.[field] ?? []) {
    const key = labelKey(label);
    if (!labels.has(key)) labels.set(key, label);
  }
  return Array.from(labels.values()).sort((a, b) => labelKey(a).localeCompare(labelKey(b), "en"));
}
export function matchesOrganization(user: DirectoryUser, group: string, tag: string): boolean {
  // Filter values are namespaced so user-created labels cannot collide with sentinels.
  const match = (value: string, field: "groups" | "tags") => value === "all" ||
    (value === "none" ? Boolean(user.organization && !user.organization[field].length) :
      Boolean(user.organization?.[field].some(label => `label:${labelKey(label)}` === value)));
  return match(group, "groups") && match(tag, "tags");
}

/** Advisory only: exact case-insensitive email matches across distinct UIDs in this batch. */
export function duplicateCandidates(users: readonly DirectoryUser[]): Map<string, string[]> {
  const byEmail = new Map<string, Set<string>>();
  for (const user of users) {
    for (const email of [user.email, ...user.linkedAccounts.map(account => account.email)]) {
      const key = email?.trim().toLocaleLowerCase("en");
      if (!key || !/^[^@\s]+@[^@\s]+$/.test(key)) continue;
      const ids = byEmail.get(key) ?? new Set<string>();
      ids.add(user.uid); byEmail.set(key, ids);
    }
  }
  const peers = new Map<string, Set<string>>();
  byEmail.forEach(ids => {
    if (ids.size < 2) return;
    ids.forEach(uid => {
      const set = peers.get(uid) ?? new Set<string>();
      ids.forEach(other => { if (other !== uid) set.add(other); });
      peers.set(uid, set);
    });
  });
  return new Map(Array.from(peers, ([uid, ids]) => [uid, Array.from(ids).sort()]));
}
