"use client";

import { useAccessLocale } from "./access-locale";

import { useState, type FormEvent } from "react";
import { organizationLabels, sameOrganization, storedOrganization, type DirectoryOrganization } from "../lib/portfolio-lab/directory-organization";
import styles from "./access-directory.module.css";

const parse = (text: string, limit: number) => organizationLabels(text.trim() ? text.split(",") : [], limit);
export function DirectoryOrganizationEditor({ uid, initial, editable, onSaved }: {
  uid: string; initial: DirectoryOrganization | null; editable: boolean; onSaved: (value: DirectoryOrganization) => void;
}) {
  const { t } = useAccessLocale();
  const [saved, setSaved] = useState(initial);
  const [groups, setGroups] = useState(initial?.groups.join(", ") ?? "");
  const [tags, setTags] = useState(initial?.tags.join(", ") ?? "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const nextGroups = parse(groups, 8), nextTags = parse(tags, 12);
  const draft = saved && nextGroups && nextTags ? { groups: nextGroups, tags: nextTags, revision: saved.revision } : null;
  const dirty = Boolean(draft && saved && !sameOrganization(draft, saved));
  const disabled = !editable || !saved || saved.revision >= Number.MAX_SAFE_INTEGER;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || busy || !draft || !dirty) return;
    setBusy(true); setNotice(""); setFailed(false);
    try {
      const response = await fetch("/auth/access/organization", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uid, ...draft }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setFailed(true);
        setNotice(result?.code === "RECENT_LOGIN_REQUIRED" ? "Log In again before saving groups." :
          response.status === 409 ? "Account organization changed. Close and reopen account details before retrying." : "Could not save account organization.");
        return;
      }
      const updated = result?.organization && storedOrganization({ schema_version: 1, ...result.organization });
      if (!updated || updated.revision !== draft.revision + 1 || !sameOrganization(updated, draft)) throw new Error("Unverified save");
      setSaved(updated); setGroups(updated.groups.join(", ")); setTags(updated.tags.join(", "));
      setNotice("Account organization saved."); onSaved(updated);
    } catch { setFailed(true); setNotice("Save could not be verified. Close and reopen the account to check its current state."); }
    finally { setBusy(false); }
  }
  return <form className={styles.organizationForm} onSubmit={save}>
    <p>{t("Groups and tags organize this directory only. They never grant or revoke access. Add a group by entering its name; remove membership by removing its name.")}</p>
    {!saved && <p role="alert">{t("Organization record is invalid. Editing is unavailable.")}</p>}
    <label>{t("Groups")}<input value={groups} onChange={event => setGroups(event.target.value)} maxLength={640} disabled={disabled || busy} placeholder={t("Friends, Reviewers")} /></label>
    <label>{t("Tags")}<input value={tags} onChange={event => setTags(event.target.value)} maxLength={960} disabled={disabled || busy} placeholder={t("Test account, Beta tester")} /></label>
    <p>{t("Separate labels with commas. Up to 8 groups and 12 tags; 40 characters per label.")}</p>
    {(!nextGroups || !nextTags) && <p role="alert">{t("Check label length, count and duplicate names.")}</p>}
    <button type="submit" disabled={disabled || busy || !dirty}>{busy ? t("Saving...") : t("Save organization")}</button>
    {notice && <p role={failed ? "alert" : "status"}>{t(notice)}</p>}
  </form>;
}
