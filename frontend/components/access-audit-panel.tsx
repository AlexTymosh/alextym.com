"use client";

import { useAccessLocale } from "./access-locale";

import { useState } from "react";
import type { AuditEvent } from "../lib/portfolio-lab/access-audit";
import type { DirectoryUser } from "../lib/portfolio-lab/access-directory";
import styles from "./access-directory.module.css";

type AuditSnapshot = { events: AuditEvent[]; omitted: number; limited: boolean };
export function AccessAuditPanel({ users, projects }: { users: DirectoryUser[]; projects: { id: string; title: string }[] }) {
  const { t } = useAccessLocale();
  const [snapshot, setSnapshot] = useState<AuditSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("All");
  const name = (uid: string) => users.find(user => user.uid === uid)?.name ?? uid;
  const projectName = (id: string | null) => projects.find(project => project.id === id)?.title ?? id ?? "";
  const rows = snapshot?.events.filter(event => (kind === "All" || event.action === kind) &&
    [name(event.uid), event.uid, name(event.actorUid), event.actorUid, projectName(event.projectId), event.role, event.source].join(" ").toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  async function load() {
    if (busy) return;
    setBusy(true); setSnapshot(null); setError("");
    try {
      const response = await fetch("/auth/access/audit", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) throw new Error("Audit unavailable");
      const data = await response.json();
      if (!Array.isArray(data.events) || data.events.length > 50 || !Number.isSafeInteger(data.omitted) || typeof data.limited !== "boolean") throw new Error("Invalid audit response");
      setSnapshot(data);
    } catch { setError("Could not load the audit log. Check your administrative session and retry."); }
    finally { setBusy(false); }
  }
  return <section className={styles.adminPanel} aria-label={t("Audit log")}>
    <h3>{t("Audit log")}</h3><p className={styles.hint}>{t("Latest 50 project grant, organization and account lifecycle events. Loaded only on request. This is not a complete sign-in or session history.")}</p>
    <div className={styles.adminActions}><button type="button" disabled={busy} onClick={() => void load()}>{busy ? t("Loading...") : snapshot ? t("Refresh audit") : t("Load audit")}</button></div>
    {error && <p className={styles.notice} role="alert">{t(error)}</p>}
    {snapshot && <>
      <div className={styles.adminFields}><label>{t("Search recent events")}<input type="search" maxLength={200} value={query} onChange={event => setQuery(event.target.value)} placeholder={t("Account, UID, project or role")}/></label>
        <label>{t("Event type")}<select value={kind} onChange={event => setKind(event.target.value)}>{["All", "Project grant", "Groups and tags", "Account suspended", "Account restored", "Sessions revoked"].map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label></div>
      <p className={styles.hint}>{t("{0} of {1} loaded events.", rows.length, snapshot.events.length)} {snapshot.limited ? t("Older events are outside this view. ") : ""}{snapshot.omitted ? t("{0} unsupported record(s) omitted.", snapshot.omitted) : ""}</p>
      <ul className={styles.adminAuditList}>{rows.map(event => <li key={event.id}><div><strong>{t(event.action)}</strong><small>{new Date(event.at).toISOString().replace("T", " ").slice(0, 19)} UTC</small></div><div><span>{name(event.uid)} | {event.uid}</span><small>{t("By {0} | {1}", name(event.actorUid), event.actorUid)}</small></div>
        {event.projectId && <span>{projectName(event.projectId)}: {event.role ? t(event.role) : ""}{event.source ? ` (${t(event.source)})` : ""}</span>}
        {event.expiresAt !== null && <span>{t("Expires: {0}", new Date(event.expiresAt).toISOString())}</span>}
        {event.revision !== null && <small>{t("Revision {0}", event.revision)}</small>}</li>)}</ul>
      {!rows.length && <p className={styles.empty}>{t("No matching events.")}</p>}
    </>}
  </section>;
}
