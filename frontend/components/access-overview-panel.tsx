"use client";

import { useAccessLocale } from "./access-locale";

import { useEffect, useRef, useState } from "react";
import { AccountAvatar } from "./account-avatar";
import { grantAssessment, MAX_OVERVIEW_CELLS, overviewKey, validateOverview,
  type OverviewCell, type OverviewSnapshot } from "../lib/portfolio-lab/access-overview";
import type { DirectoryUser } from "../lib/portfolio-lab/access-directory";
import styles from "./access-directory.module.css";

type Project = { id: string; title: string };
type Mode = "projects" | "matrix";
const shortTitles: Record<string, string> = { fleet_hub: "Fleet", workforce_intelligence: "Workforce", preferans: "Preferans", sameplace: "SamePlace" };
const roleFilters = ["All", "Admin", "Test", "View", "No Access", "Expired", "Revoked", "Invalid"] as const;
const cellLabel = (cell: OverviewCell) => cell.state === "Owner" ? "Admin (Owner)" :
  cell.state === "Assigned" ? cell.role : cell.state === "None" ? "No Access" : cell.state;

export function AccessOverviewPanel({ mode, users, matches, projects, generation, openDetails }: {
  mode: Mode; users: DirectoryUser[]; matches: DirectoryUser[]; projects: Project[]; generation: number;
  openDetails: (user: DirectoryUser) => void;
}) {
  const { t, locale } = useAccessLocale();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [role, setRole] = useState<string>("All");
  const [result, setResult] = useState<{ snapshot: OverviewSnapshot; generation: number; scope: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);
  const columns = mode === "matrix" ? projects : projects.filter(project => project.id === projectId);
  const scope = JSON.stringify(columns.map(project => project.id));
  const current = result?.scope === scope && result.generation === generation ? result.snapshot : null;
  const index = new Map(current?.cells.map(cell => [overviewKey(cell.uid, cell.projectId), cell]));
  const getCell = (uid: string, id: string) => index.get(overviewKey(uid, id));
  const visible = matches.filter(user => role === "All" || columns.some(project => {
    const cell = getCell(user.uid, project.id);
    return cell && (cell.role === role || cell.state === role);
  }));
  const reads = users.filter(user => !user.owner).length * columns.length;
  const cells = users.length * columns.length;

  async function load() {
    if (!cells || cells > MAX_OVERVIEW_CELLS || busy) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true); setError(""); setResult(null);
    const input = { uids: users.map(user => user.uid), projectIds: columns.map(project => project.id) };
    try {
      const response = await fetch("/auth/access/overview", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal: controller.signal });
      if (requestRef.current !== controller || controller.signal.aborted) return;
      if (!response.ok) {
        setError(response.status === 401 || response.status === 403 ? "Administrative session unavailable. Log in again." : "Permissions could not be loaded. Try again.");
        return;
      }
      const snapshot: OverviewSnapshot = await response.json();
      if (requestRef.current !== controller || controller.signal.aborted) return;
      if (!validateOverview(snapshot, input)) throw new Error("Invalid overview response");
      setResult({ snapshot, generation, scope });
    } catch {
      if (!controller.signal.aborted && requestRef.current === controller) setError("Permissions could not be verified. Try again.");
    } finally {
      if (!controller.signal.aborted && requestRef.current === controller) setBusy(false);
    }
  }

  return <section className={styles.overview} aria-label={mode === "projects" ? t("Project permissions overview") : t("Permissions matrix")}>
    <div className={styles.overviewControls}>
      {mode === "projects" && <label>{t("Project")}<select value={projectId} disabled={busy} onChange={event => { setProjectId(event.target.value); setRole("All"); setError(""); setResult(null); }}>
        {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
      </select></label>}
      <label>{mode === "matrix" ? t("Any project role or state") : t("Role or state")}<select value={role} disabled={!current || busy} onChange={event => setRole(event.target.value)}>
        {roleFilters.map(value => <option key={value} value={value}>{t(value === "All" ? "All permissions" : value)}</option>)}
      </select></label>
      <button type="button" disabled={busy || !cells || cells > MAX_OVERVIEW_CELLS} onClick={() => void load()}>{busy ? t("Loading permissions...") : current ? t("Refresh permissions") : t("Load permissions")}</button>
    </div>
    <p className={styles.hint}>{t("This batch: up to {0} grant document reads per load. No automatic polling. Results are a snapshot, not a live access check.", reads)}</p>
    <p className={styles.hint}>{t("Account admission, valid sessions, feature flags and project-specific checks remain authoritative. Workforce uses the assigned project role; SamePlace also checks room permissions.")}</p>
    {cells > MAX_OVERVIEW_CELLS && <p role="alert" className={styles.notice}>{t("Matrix exceeds the bounded read limit. Use Projects instead.")}</p>}
    {error && <p role="alert" className={styles.notice}>{t(error)}</p>}
    {!current && !error && <p className={styles.notice} role="status">{busy ? t("Reading grant records...") : result ? t("Snapshot is stale or from another project. Load permissions again.") : t("Load permissions to view this batch.")}</p>}
    {current && <>
      <p className={styles.hint} aria-live="polite">{t("{0} matching accounts. Read completed {1}.", visible.length, new Date(current.observedAt).toLocaleString(locale === "ru" ? "ru-RU" : "en-GB"))}</p>
      {mode === "projects" ? <ul className={styles.userList} aria-label={t("Project accounts")}>
        {visible.map(user => {
          const cell = getCell(user.uid, projectId);
          if (!cell) return null;
          return <li key={user.uid} data-user-id={user.uid}><button type="button" className={styles.userRow} aria-label={t("Open account {0}", user.name)} onClick={() => openDetails(user)}>
            <AccountAvatar name={user.name} url={null} size={40} />
            <span className={styles.person}><strong>{user.name}</strong><span>{user.email ?? t("No primary email")}</span><span>{t(grantAssessment(user, cell))}</span></span>
            <span className={styles.rowMeta}><span className={styles.status}>{t(cellLabel(cell))}</span><span className={styles.testLabel}>{t(user.status)}</span></span>
            <span className={styles.arrow} aria-hidden="true">&#8250;</span>
          </button></li>;
        })}
      </ul> : <div className={styles.matrixScroll} role="region" aria-label={t("Scrollable project permissions matrix")} tabIndex={0}>
        <table className={styles.matrix}>
          <thead><tr><th scope="col">{t("Account")}</th>{columns.map(project => <th key={project.id} scope="col" title={project.title} aria-label={project.title}>{shortTitles[project.id] ?? project.title}</th>)}</tr></thead>
          <tbody>{visible.map(user => <tr key={user.uid} data-user-id={user.uid}>
            <th scope="row"><button type="button" onClick={() => openDetails(user)} aria-label={t("Open account {0}", user.name)}><strong>{user.name}</strong><span>{t(user.status)}</span></button></th>
            {columns.map(project => { const cell = getCell(user.uid, project.id); return <td key={project.id}>{cell ? <span title={t(grantAssessment(user, cell))}>
              <strong>{t(cellLabel(cell))}</strong><small>{t(grantAssessment(user, cell))}</small></span> : t("Unavailable")}</td>; })}
          </tr>)}</tbody>
        </table>
      </div>}
      {!visible.length && <p className={styles.empty}>{t("No accounts match these filters.")}</p>}
    </>}
  </section>;
}
