"use client";

import { useAccessLocale, type AccessLanguage } from "./access-locale";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AccountAvatar } from "./account-avatar";
import { AccessOverviewPanel } from "./access-overview-panel";
import { BulkAccessPanel } from "./bulk-access-panel";
import { AccessAuditPanel } from "./access-audit-panel";
import { LabGrantEditor } from "./lab-grant-editor";
import { DirectoryNicknameEditor } from "./directory-nickname-editor";
import { DirectoryOrganizationEditor } from "./directory-organization-editor";
import { AccountLifecycleEditor } from "./account-lifecycle-editor";
import type { LifecycleSnapshot } from "../lib/portfolio-lab/account-lifecycle";
import { duplicateCandidates, labelKey, matchesOrganization, organizationOptions, type DirectoryOrganization } from "../lib/portfolio-lab/directory-organization";
import { directoryStatuses, filterDirectory, hasTestEmail, type DirectoryBatch, type DirectoryDetail,
  type DirectorySort, type DirectoryStatus, type DirectoryUser } from "../lib/portfolio-lab/access-directory";
import styles from "./access-directory.module.css";

type Project = { id: string; title: string };
const pageSize = 25;
const dateLabel = (value: string | null, locale: AccessLanguage) => value ? new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-GB", {
  dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
}).format(new Date(value)) + " UTC" : "Not recorded";

export function AccessDirectory({ batch, after, projects }: { batch: DirectoryBatch; after: string | null; projects: Project[] }) {
  const { t, locale } = useAccessLocale();
  const [users, setUsers] = useState(batch.users);
  const [mode, setMode] = useState<"users" | "projects" | "matrix" | "bulk" | "audit">("users");
  const [overviewGeneration, setOverviewGeneration] = useState(0);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<DirectoryStatus | "All">("All");
  const [testOnly, setTestOnly] = useState(false);
  const [group, setGroup] = useState("all");
  const [tag, setTag] = useState("all");
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  const [sort, setSort] = useState<DirectorySort>("name");
  const [visibleLimit, setVisibleLimit] = useState(pageSize);
  const [selected, setSelected] = useState<DirectoryUser | null>(null);
  const [detail, setDetail] = useState<DirectoryDetail | null>(null);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const groups = organizationOptions(users, "groups");
  const tags = organizationOptions(users, "tags");
  const duplicates = duplicateCandidates(users);
  const activeGroup = group === "all" || group === "none" || groups.some(label => "label:" + labelKey(label) === group) ? group : "all";
  const activeTag = tag === "all" || tag === "none" || tags.some(label => "label:" + labelKey(label) === tag) ? tag : "all";
  const matches = filterDirectory(users, { query, status, testOnly, sort }).filter(user =>
    matchesOrganization(user, activeGroup, activeTag) && (!duplicatesOnly || duplicates.has(user.uid)));
  const resetLimit = () => setVisibleLimit(pageSize);
  const selectStatus = (next: DirectoryStatus | "All") => { setStatus(next); resetLimit(); };
  const count = (value: DirectoryStatus | "All") => value === "All" ? users.length : users.filter(user => user.status === value).length;

  async function openDetails(user: DirectoryUser) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSelected(user);
    setDetail(null);
    setError("");
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    try {
      const response = await fetch("/auth/access/user-details", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uid: user.uid }), signal: controller.signal });
      if (request.current !== controller || controller.signal.aborted) return;
      if (!response.ok) {
        setError(response.status === 401 || response.status === 403 ? "Your administrative session is no longer available. Sign in again."
          : response.status === 404 ? "This account is no longer available. Refresh the directory." : "Account details are temporarily unavailable.");
        return;
      }
      const result: DirectoryDetail = await response.json();
      if (request.current !== controller || controller.signal.aborted) return;
      if (result.uid !== user.uid || !Array.isArray(result.grants)) throw new Error("Invalid directory detail");
      setDetail(result);
      const { grants: _grants, canEditAlias: _canEditAlias, canEditOrganization: _canEditOrganization, lifecycle: _lifecycle, ...summary } = result;
      void _grants; void _canEditAlias; void _canEditOrganization; void _lifecycle;
      setUsers(previous => previous.map(item => item.uid === result.uid ? summary : item));
    } catch {
      if (!controller.signal.aborted && request.current === controller) setError("Could not load account details. Try again.");
    }
  }

  function closeDetails() {
    // A write may have completed even if its response was lost. Never reuse an overview after closing an editor.
    setOverviewGeneration(value => value + 1);
    request.current?.abort();
    request.current = null;
    setSelected(null);
    setDetail(null);
    setError("");
  }

  function lifecycleSaved(uid: string, lifecycle: LifecycleSnapshot) {
    const status = lifecycle.status === "suspended" ? "Suspended" : "Active";
    setUsers(previous => previous.map(user => user.uid === uid ? { ...user, status } : user));
    setOverviewGeneration(value => value + 1);
    // Fresh detail reads are required before another mutation. Do not infer editable grants after restoration.
    setDetail(previous => previous?.uid === uid ? { ...previous, lifecycle, status, canEditAlias: false,
      grants: previous.grants.map(grant => ({ ...grant, editable: false })) } : previous);
  }

  function organizationSaved(uid: string, organization: DirectoryOrganization) {
    setUsers(previous => previous.map(user => user.uid === uid ? { ...user, organization } : user));
    setDetail(previous => previous?.uid === uid ? { ...previous, organization } : previous);
  }

  function aliasSaved(uid: string, alias: string) {
    setUsers(previous => previous.map(user => user.uid === uid ? { ...user, alias } : user));
    setDetail(previous => previous?.uid === uid ? { ...previous, alias } : previous);
  }

  function grantSaved(uid: string, projectId: string, role: DirectoryDetail["grants"][number]["role"], revision: number, expiresAt: number | null) {
    setDetail(previous => previous?.uid === uid ? { ...previous, grants: previous.grants.map(grant => {
      if (grant.projectId !== projectId) return grant;
      // The server returns the actual stored expiry; do not infer it from the browser clock.
      return { ...grant, role, revision, expiresAt, expired: false };
    }) } : previous);
  }

  const current = detail ?? selected;
  return <div className={styles.directory}>
    <div className={styles.viewSwitch} role="group" aria-label={t("Access view")}>
      {(["users", "projects", "matrix", "bulk", "audit"] as const).map(view => <button type="button" key={view}
        aria-pressed={mode === view} onClick={() => { setMode(view); resetLimit(); }}>
        {view === "users" ? t("Users") : view === "projects" ? t("Projects") : view === "matrix" ? t("Matrix") : view === "bulk" ? t("Bulk access") : t("Audit log")}
      </button>)}
    </div>
    {mode !== "audit" && <>
    <div className={styles.statusCards} aria-label={t("Directory status filters")}>
      {(["All", "Active", "Invited", "Suspended", "Disabled", "Restricted", "Owner"] as const).map(value =>
        <button type="button" key={value} aria-pressed={status === value} className={styles.stat} onClick={() => selectStatus(value)}>
          <span>{t(value === "All" ? "All accounts" : value)}</span><strong>{count(value)}</strong>
        </button>)}
    </div>
    <div className={styles.toolbar}>
      <label className={styles.search}><span>{t("Search accounts")}</span>
        <input type="search" value={query} maxLength={200} placeholder={t("Name, email, nickname, group, tag or UID")}
          onChange={event => { setQuery(event.target.value); resetLimit(); }} />
      </label>
      <label><span>{t("Status")}</span><select value={status} onChange={event => selectStatus(event.target.value as DirectoryStatus | "All")}>
        <option value="All">{t("All statuses")}</option>{directoryStatuses.map(value => <option key={value} value={value}>{t(value)}</option>)}
      </select></label>
      <label><span>{t("Sort by")}</span><select value={sort} onChange={event => { setSort(event.target.value as DirectorySort); resetLimit(); }}>
        <option value="name">{t("Name (A-Z)")}</option><option value="recent">{t("Last sign-in")}</option>
      </select></label>
      <label className={styles.check}><input type="checkbox" checked={testOnly} onChange={event => { setTestOnly(event.target.checked); resetLimit(); }} /> {t("Test email (.test)")}</label>
      <div className={styles.organizationFilters}>
        <label>{t("Group")}<select value={activeGroup} onChange={event => { setGroup(event.target.value); resetLimit(); }}>
          <option value="all">{t("All groups")}</option><option value="none">{t("No groups")}</option>
          {groups.map(label => <option key={labelKey(label)} value={"label:" + labelKey(label)}>{label}</option>)}
        </select></label>
        <label>{t("Tag")}<select value={activeTag} onChange={event => { setTag(event.target.value); resetLimit(); }}>
          <option value="all">{t("All tags")}</option><option value="none">{t("No tags")}</option>
          {tags.map(label => <option key={labelKey(label)} value={"label:" + labelKey(label)}>{label}</option>)}
        </select></label>
        <label className={styles.check}><input type="checkbox" checked={duplicatesOnly} onChange={event => { setDuplicatesOnly(event.target.checked); resetLimit(); }} /> {t("Possible duplicates ({0})", duplicates.size)}</label>
      </div>
    </div>
    <div className={styles.resultBar}>
      <p aria-live="polite">{t(after || batch.next ? "{0} of {1} accounts in this directory batch" : "{0} of {1} accounts", matches.length, users.length)}</p>
      <button type="button" onClick={() => { setQuery(""); setStatus("All"); setTestOnly(false); setSort("name"); setGroup("all"); setTag("all"); setDuplicatesOnly(false); resetLimit(); }}>{t("Clear filters")}</button>
    </div>
    {(after || batch.next) && <p className={styles.notice}>{t("This is a bounded directory batch. Search covers this batch only. Use the first or next batch to inspect other accounts.")}</p>}
    {batch.missingAccounts > 0 && <p className={styles.notice} role="status">{t("{0} directory record(s) have no corresponding Auth account. They are not editable here.", batch.missingAccounts)}</p>}
    <p className={styles.hint}>{t("Account status describes the identity record, not a guarantee that any current session or project is authorized.")}</p>
    <p className={styles.hint}>{t("Groups and tags organize accounts only. Duplicate hints reflect matching emails across different UIDs within this batch; they are not verified identity matches.")}</p>
    </>}
    {mode === "users" ? <>
    <ul className={styles.userList} aria-label={t("User directory")}>
      {matches.slice(0, visibleLimit).map(user => <li key={user.uid} data-user-id={user.uid}>
        <button type="button" className={styles.userRow} onClick={() => void openDetails(user)} aria-label={t("Open account {0}", user.name)}>
          <AccountAvatar name={user.name} url={null} size={40} />
          <span className={styles.person}><strong>{user.name}</strong>
            <span>{user.email ?? t("No primary email")}{user.alias ? ` | ${user.alias}` : ""}</span>
            <span className={styles.providers}>{user.linkedAccounts.length ? user.linkedAccounts.map(account =>
              <span key={account.provider} className={styles.provider}>{account.provider === "password" ? t("Email & password") : account.name}{!account.approved ? t(" (unapproved)") : ""}</span>) : t("No recognized sign-in method")}</span>
            {user.organization && (user.organization.groups.length > 0 || user.organization.tags.length > 0) && <span className={styles.providers}>
              {user.organization.groups.map(label => <span key={"g:" + label} className={styles.groupLabel}>{label}</span>)}
              {user.organization.tags.map(label => <span key={"t:" + label} className={styles.provider}>{label}</span>)}
            </span>}
            {user.organization === null && <span>{t("Organization unavailable")}</span>}
            {duplicates.has(user.uid) && <span className={styles.duplicateHint}>{t("Possible duplicate")}</span>}
          </span>
          <span className={styles.rowMeta}><span data-status={user.status} className={styles.status}>{t(user.status)}</span>
            {hasTestEmail(user) && <span className={styles.testLabel}>{t("Test email")}</span>}</span>
          <span className={styles.arrow} aria-hidden="true">&#8250;</span>
        </button>
      </li>)}
    </ul>
    {!matches.length && <p className={styles.empty}>{t("No accounts match these filters.")}</p>}
    </> : mode === "bulk" ? <BulkAccessPanel matches={matches} projects={projects} onMutation={() => setOverviewGeneration(value => value + 1)} />
      : mode === "audit" ? <AccessAuditPanel users={users} projects={projects} />
      : <AccessOverviewPanel key={mode} mode={mode} users={users} matches={matches} projects={projects}
      generation={overviewGeneration} openDetails={user => void openDetails(user)} />}
    <div className={styles.paging}>
      {mode === "users" && matches.length > visibleLimit && <button type="button" onClick={() => setVisibleLimit(limit => limit + pageSize)}>{t("Show more accounts")}</button>}
      {after && <Link prefetch={false} href="/settings/access">{t("First batch")}</Link>}
      {batch.next && <Link prefetch={false} href={`/settings/access?after=${encodeURIComponent(batch.next)}`}>{t("Next accounts")}</Link>}
      <button type="button" onClick={() => window.location.reload()}>{t("Refresh directory")}</button>
    </div>
    <dialog ref={dialog} className={styles.drawer} aria-label={t("Account details")} onClose={closeDetails}>
      <div className={styles.drawerContent}>
        <div className={styles.drawerHeader}>
          <h3>{t("Account details")}</h3>
          <button type="button" aria-label={t("Close account details")} onClick={() => dialog.current?.close()}>{t("Close")}</button>
        </div>
        {current && <>
        <div className={styles.identity}>
          <AccountAvatar name={current.name} url={null} size={52} />
          <div><h4>{current.name}</h4><p>{current.email ?? t("No primary email")}</p><span className={styles.status} data-status={current.status}>{t(current.status)}</span></div>
        </div>
        {error ? <div className={styles.notice} role="alert"><p>{t(error)}</p><button type="button" onClick={() => void openDetails(current)}>{t("Retry")}</button></div>
          : !detail ? <p role="status">{t("Loading account details...")}</p> : <>
          <section className={styles.detailSection} aria-label={t("Linked sign-in methods")}>
            <h4>{t("Linked sign-in methods")}</h4>
            <p>{t("All methods below belong to this Firebase UID. Unapproved OAuth bindings are not treated as admitted login methods.")}</p>
            {detail.linkedAccounts.length ? <ul className={styles.methodList}>{detail.linkedAccounts.map(account => <li key={account.provider}>
              <div><strong>{account.provider === "password" ? t("Email & password") : account.name}</strong>{account.email && <span>{account.email}</span>}</div>
              <span className={styles.provider}>{account.provider === "password" ? t("Present") : account.approved ? t("Verified binding") : t("Unapproved")}</span>
            </li>)}</ul> : <p>{t("No recognized sign-in methods.")}</p>}
          </section>
          <section className={styles.detailSection} aria-label={t("Account organization")}>
            <h4>{t("Groups & tags")}</h4>
            <DirectoryOrganizationEditor key={detail.uid} uid={detail.uid} initial={detail.organization ?? null}
              editable={Boolean(detail.canEditOrganization)} onSaved={value => organizationSaved(detail.uid, value)} />
            {duplicates.has(detail.uid) && <><h4>{t("Possible duplicate accounts")}</h4>
              <p>{t("These separate UIDs share an email with this account. Review them independently; do not assume that they belong to the same person.")}</p>
              <ul className={styles.duplicateList}>{users.filter(user => duplicates.get(detail.uid)?.includes(user.uid)).map(user => <li key={user.uid}>
                <button type="button" onClick={() => void openDetails(user)}>{user.name} | {user.email ?? t("No primary email")} | {user.uid}</button>
              </li>)}</ul>
            </>}
          </section>
          <AccountLifecycleEditor key={detail.uid} uid={detail.uid} lifecycle={detail.lifecycle ?? null}
            owner={detail.owner} disabled={detail.disabled} onSaved={value => lifecycleSaved(detail.uid, value)} />
          <section className={styles.detailSection} aria-label={t("Project permissions")}>
            <h4>{t("Project permissions")}</h4>
            <p>{t("Stored, unexpired grants are shown below. Project-specific rules and account admission still apply. Owner access is implicit and cannot be edited.")}</p>
            {projects.map(project => {
              const grant = detail.grants.find(item => item.projectId === project.id);
              if (!grant) return <p key={project.id}>{t("Permission unavailable: {0}", project.title)}</p>;
              return <div key={`${detail.uid}:${project.id}`} className={styles.grant}>
                <h5>{project.title}</h5>
                {project.id === "workforce_intelligence" && <p>{t("Workforce uses View, Test and Admin project roles. Operation-specific restrictions apply.")}</p>}
                {project.id === "sameplace" && <p>{t("Room and activity permissions are checked independently.")}</p>}
                {grant.expiresAt !== null && <p>{grant.expired ? t("Expired") : t("Expires")}: {t(dateLabel(new Date(grant.expiresAt).toISOString(), locale))}</p>}
                {grant.expired && <p>{t("Use Bulk access to explicitly renew or revoke this expired grant.")}</p>}
                <LabGrantEditor uid={detail.uid} projectId={project.id} title={t("{0} access for {1}", project.title, detail.email ?? detail.uid)}
                  role={grant.role} revision={grant.revision} disabled={!grant.editable}
                  onSaved={(role, revision, expiresAt) => grantSaved(detail.uid, project.id, role, revision, expiresAt)} />
              </div>;
            })}
          </section>
          <section className={styles.detailSection} aria-label={t("Game profile")}>
            <h4>{t("Game profile")}</h4>
            <DirectoryNicknameEditor uid={detail.uid} initial={detail.alias} disabled={!detail.canEditAlias}
              onSaved={alias => aliasSaved(detail.uid, alias)} />
          </section>
          <details className={styles.detailSection}><summary>{t("Technical details")}</summary>
            <dl><dt>{t("Firebase UID")}</dt><dd>{detail.uid}</dd><dt>{t("Created")}</dt><dd>{t(dateLabel(detail.createdAt, locale))}</dd><dt>{t("Last sign-in")}</dt><dd>{t(dateLabel(detail.lastSignIn, locale))}</dd></dl>
          </details>
        </>}
        </>}
      </div>
    </dialog>
  </div>;
}
