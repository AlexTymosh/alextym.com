"use client";

import { useRef, useState } from "react";
import { BULK_LIMIT, parseBulkRequestAtCurrentTime, type BulkInput, type BulkRole, type BulkRow, type ExpiryMode } from "../lib/portfolio-lab/bulk-access";
import type { DirectoryUser } from "../lib/portfolio-lab/access-directory";
import styles from "./access-directory.module.css";

type Project = { id: string; title: string };
const formatTime = (value: number | null) => value === null ? "No expiry" : new Date(value).toISOString().replace("T", " ").slice(0, 16) + " UTC";
const displayError = (status: number, code?: string) => code === "RECENT_LOGIN_REQUIRED" ? "Log In again before applying changes." :
  status === 409 ? "Account or permission changed, or a grant needs individual review. Nothing was applied. Load a fresh preview." :
  status === 400 ? "Review the selection, role and expiry." : status === 401 || status === 403 ? "Administrative access is unavailable." :
  "Result unavailable. Refresh and inspect the current permissions or audit before another change.";

export function BulkAccessPanel({ matches, projects, onMutation }: { matches: DirectoryUser[]; projects: Project[]; onMutation: () => void }) {
  const [ids, setIds] = useState<string[]>([]);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [role, setRole] = useState<BulkRole>("No Access");
  const [expiry, setExpiry] = useState<ExpiryMode>("keep");
  const [date, setDate] = useState("");
  const [preview, setPreview] = useState<{ scope: string; rows: BulkRow[] } | null>(null);
  const [confirmedScope, setConfirmedScope] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const inFlight = useRef(false);
  const eligible = matches.filter(user => user.status === "Active" && !user.owner && !user.disabled);
  const selected = eligible.filter(user => ids.includes(user.uid));
  const hidden = ids.length - selected.length;
  const expiresAt = role !== "No Access" && expiry === "until" && date ? Date.parse(date) : null;
  const input: BulkInput = { projectId, uids: selected.map(user => user.uid), role, expiry: role === "No Access" ? "permanent" : expiry, expiresAt };
  const scope = JSON.stringify(input);
  const reviewed = preview?.scope === scope && !hidden ? preview.rows : null;
  const valid = !hidden && selected.length > 0 && selected.length <= BULK_LIMIT && Boolean(projectId) &&
    (input.expiry !== "until" || (expiresAt !== null && Number.isFinite(expiresAt)));
  const changed = reviewed?.filter(row => row.changed).length ?? 0;
  const resetPreview = () => { setPreview(null); setConfirmedScope(null); setMessage(null); };

  async function run(action: "preview" | "apply") {
    if (!valid || inFlight.current || (action === "apply" && (!reviewed || !changed || confirmedScope !== scope))) return;
    if (!parseBulkRequestAtCurrentTime({ action: "preview", input }, projects.map(project => project.id))) {
      setPreview(null); setConfirmedScope(null); setMessage({ text: "Review the selection, role and expiry (one minute to 365 days ahead).", error: true }); return;
    }
    inFlight.current = true;
    setBusy(true);
    setMessage(null);
    if (action === "preview") { setPreview(null); setConfirmedScope(null); }
    else { setPreview(null); setConfirmedScope(null); onMutation(); }
    try {
      const response = await fetch("/auth/access/bulk", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(action === "preview" ? { action, input } : { action, input, expected: reviewed!.map(row => row.before) }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) { setMessage({ text: displayError(response.status, result?.code), error: true }); return; }
      if (action === "preview") {
        const rows = result?.rows as BulkRow[] | undefined;
        const expected = Array.isArray(rows) ? rows.map(row => row.before) : [];
        if (!parseBulkRequestAtCurrentTime({ action: "apply", input, expected }, projects.map(project => project.id)) ||
            !rows?.every(row => row.after?.role === input.role && typeof row.changed === "boolean" &&
              (row.after.expiresAt === null || (Number.isSafeInteger(row.after.expiresAt) && row.after.expiresAt > 0 && row.after.expiresAt < 8_640_000_000_000_000)))) throw new Error("Incomplete preview");
        setPreview({ scope, rows });
      } else {
        if (!Number.isSafeInteger(result?.changed) || result.changed < 0 || result.changed > input.uids.length) throw new Error("Unverified result");
        setMessage({ text: `${result.changed} permission(s) updated in one transaction. Review current permissions in Projects or Audit log.`, error: false });
        setIds([]);
      }
    } catch { setMessage({ text: displayError(503), error: true }); }
    finally { if (action === "apply") onMutation(); inFlight.current = false; setBusy(false); }
  }

  return <section className={styles.adminPanel} aria-label="Bulk access">
    <h3>Bulk access</h3>
    <p className={styles.hint}>Select up to {BULK_LIMIT} active accounts from the current filters. One project per operation. The preview changes nothing. Owner, disabled and restricted accounts are excluded.</p>
    <div className={styles.adminFields}>
      <label>Project<select disabled={busy} value={projectId} onChange={event => { setProjectId(event.target.value); resetPreview(); }}>{projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}</select></label>
      <label>New role<select disabled={busy} value={role} onChange={event => { setRole(event.target.value as BulkRole); resetPreview(); }}>{["No Access", "View", "Test", "Admin"].map(value => <option key={value}>{value}</option>)}</select></label>
      {role !== "No Access" && <label>Expiry<select disabled={busy} value={expiry} onChange={event => { setExpiry(event.target.value as ExpiryMode); resetPreview(); }}>
        <option value="keep">Keep current expiry (new grants permanent)</option><option value="permanent">Permanent / remove expiry</option><option value="until">Until a specific time</option></select></label>}
      {role !== "No Access" && expiry === "until" && <label>Expiry (your local time)<input type="datetime-local" disabled={busy} value={date} onChange={event => { setDate(event.target.value); resetPreview(); }}/><span className={styles.hint}>Between one minute and 365 days from now. The review shows UTC.</span></label>}
    </div>
    {role === "Admin" && <p className={styles.notice}>Admin is a project-level privileged role. Review each recipient carefully.</p>}
    {projectId === "workforce_intelligence" && role !== "Admin" && role !== "No Access" && <p className={styles.notice}>Workforce currently requires Admin or Owner for entry; this role does not satisfy that requirement.</p>}
    {projectId === "sameplace" && <p className={styles.hint}>Room and activity authorization remains separate.</p>}
    <div className={styles.resultBar}><span>{ids.length} selected / {BULK_LIMIT}</span><button type="button" disabled={busy || !ids.length} onClick={() => { setIds([]); resetPreview(); }}>Clear selection</button></div>
    {hidden > 0 && <p className={styles.notice} role="alert">{hidden} selected account(s) are outside the current eligible filters. Clear selection or restore those filters before previewing.</p>}
    <div className={styles.adminSelectList} role="group" aria-label="Select accounts for bulk access">
      {eligible.map(user => <label key={user.uid}><input type="checkbox" checked={ids.includes(user.uid)} disabled={busy || (!ids.includes(user.uid) && ids.length >= BULK_LIMIT)}
        onChange={event => { const checked = event.target.checked; setIds(previous => checked ? [...previous, user.uid] : previous.filter(id => id !== user.uid)); resetPreview(); }}/><span><strong>{user.name}</strong><small>{user.email ?? "No primary email"} | {user.uid}</small></span></label>)}
      {!eligible.length && <p className={styles.hint}>No eligible accounts in the current filters.</p>}
    </div>
    <div className={styles.adminActions}><button type="button" disabled={!valid || busy} onClick={() => void run("preview")}>{busy ? "Working..." : "Preview changes"}</button></div>
    {reviewed && <div className={styles.adminReview}>
      <h4>Review {changed} change(s) for {projects.find(project => project.id === projectId)?.title}</h4>
      <ul>{reviewed.map(row => <li key={row.before.uid}><strong>{selected.find(user => user.uid === row.before.uid)?.name ?? row.before.uid}</strong><small>{row.before.uid}</small>
        <span>{row.before.state}: {row.before.role} ({formatTime(row.before.expiresAt)})</span><span>New: {row.after.role} ({formatTime(row.after.expiresAt)}){row.changed ? "" : " - unchanged"}</span></li>)}</ul>
      <label className={styles.adminConfirm}><input type="checkbox" disabled={!changed || busy} checked={confirmedScope === scope} onChange={event => setConfirmedScope(event.target.checked ? scope : null)}/> I reviewed the accounts, project, roles and expiry times.</label>
      <div className={styles.adminActions}><button type="button" disabled={!valid || !changed || confirmedScope !== scope || busy} onClick={() => void run("apply")}>Apply {changed} change(s)</button></div>
      <p className={styles.hint}>A stale revision, unavailable account or invalid grant rejects the entire operation. An expired temporary grant needs an explicit expiry choice.</p>
    </div>}
    {message && <p className={styles.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
  </section>;
}
