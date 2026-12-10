"use client";

import { useRef, useState } from "react";
import type { LifecycleAction, LifecycleSnapshot } from "../lib/portfolio-lab/account-lifecycle";
import styles from "./access-directory.module.css";

const labels = { suspend: "Suspend platform access", restore: "Restore platform access", revoke_sessions: "Require new sign-in" } as const;
const explanation = { suspend: "Denies future protected requests. Profile, sign-in methods, games and existing project grants are retained.",
  restore: "Restores identity admission, not new permissions. Previously assigned unexpired grants may become usable again after a fresh login.",
  revoke_sessions: "Invalidates prior platform sign-ins on the next authorization check. The user must authenticate again." } as const;

export function AccountLifecycleEditor({ uid, lifecycle, owner, disabled, onSaved }: {
  uid: string; lifecycle: LifecycleSnapshot | null; owner: boolean; disabled: boolean;
  onSaved: (value: LifecycleSnapshot) => void;
}) {
  const [action, setAction] = useState<LifecycleAction | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const [reloadRequired, setReloadRequired] = useState(false);
  const inFlight = useRef(false);
  async function apply() {
    if (!lifecycle || !action || !confirmed || owner || disabled || reloadRequired || inFlight.current) return;
    if (lifecycle.status === "suspended" ? action !== "restore" : action === "restore") return;
    inFlight.current = true; setBusy(true); setNotice("");
    try {
      const response = await fetch("/auth/access/lifecycle", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uid, action, revision: lifecycle.revision, confirmed: true }) });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setFailed(true); setReloadRequired(true);
        setNotice(data?.code === "RECENT_LOGIN_REQUIRED" ? "Sign in again before changing account access."
          : "Operation not confirmed. Reopen account details and inspect the audit log before another attempt.");
        return;
      }
      const next = data?.lifecycle as LifecycleSnapshot | undefined;
      if (!next || next.revision !== lifecycle.revision + 1 || next.status !== (action === "suspend" ? "suspended" : "active") ||
          typeof next.sessionsRevokedAt !== "number" || !Number.isSafeInteger(next.sessionsRevokedAt) || next.sessionsRevokedAt <= 0 ||
          next.sessionsRevokedAt >= 8_640_000_000_000_000) throw new Error("Invalid lifecycle response");
      setFailed(false); setNotice("Saved. Reopen account details to refresh permissions and perform another operation.");
      setAction(null); setConfirmed(false); setReloadRequired(true); onSaved(next);
    } catch { setFailed(true); setReloadRequired(true); setNotice("Operation outcome is unknown. Reopen details and inspect the audit log before another attempt."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <section className={styles.detailSection} aria-label="Account lifecycle">
    <h4>Account lifecycle</h4>
    {owner ? <p>Owner access is protected from these operations.</p> : disabled ? <p>Firebase Auth is disabled. Resolve this through the existing operator workflow; this panel never enables an externally disabled account.</p>
      : !lifecycle ? <p>This identity is not eligible for lifecycle changes. Invitations, password recovery and unknown restriction states require separate operator review.</p> : <>
      <p>Platform-level access only. External provider accounts and Firebase credentials are not disabled or deleted. Existing real-time connections may require their own reauthorization or disconnection.</p>
      {lifecycle.sessionsRevokedAt !== null && <p>Sign-ins at or before {new Date(lifecycle.sessionsRevokedAt).toISOString()} are no longer accepted by the platform admission policy.</p>}
      <div className={styles.adminActions}>{(lifecycle.status === "suspended" ? ["restore"] as const : ["suspend", "revoke_sessions"] as const).map(value =>
        <button key={value} type="button" disabled={busy || reloadRequired} aria-pressed={action === value} onClick={() => { setAction(value); setConfirmed(false); setNotice(""); }}>{labels[value]}</button>)}</div>
      {action && <div className={styles.grant}>
        <h5>{labels[action]}</h5><p>{explanation[action]}</p>
        <label><input type="checkbox" checked={confirmed} disabled={busy || reloadRequired} onChange={event => setConfirmed(event.target.checked)} /> I reviewed this account and understand the impact.</label>
        <div className={styles.adminActions}><button type="button" disabled={!confirmed || busy || reloadRequired} onClick={() => void apply()}>{busy ? "Saving..." : "Confirm action"}</button>
          <button type="button" disabled={busy} onClick={() => { setAction(null); setConfirmed(false); }}>Cancel</button></div>
      </div>}
      {notice && <p role={failed ? "alert" : "status"}>{notice}</p>}
    </>}
  </section>;
}
