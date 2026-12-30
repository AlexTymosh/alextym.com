"use client";

import { useAccessLocale } from "./access-locale";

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
  const { t } = useAccessLocale();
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
  return <section className={styles.detailSection} aria-label={t("Account lifecycle")}>
    <h4>{t("Account lifecycle")}</h4>
    {owner ? <p>{t("Owner access is protected from these operations.")}</p> : disabled ? <p>{t("Firebase Auth is disabled. Resolve this through the existing operator workflow; this panel never enables an externally disabled account.")}</p>
      : !lifecycle ? <p>{t("This identity is not eligible for lifecycle changes. Invitations, password recovery and unknown restriction states require separate operator review.")}</p> : <>
      <p>{t("Platform-level access only. External provider accounts and Firebase credentials are not disabled or deleted. Existing real-time connections may require their own reauthorization or disconnection.")}</p>
      {lifecycle.sessionsRevokedAt !== null && <p>{t("Sign-ins at or before {0} are no longer accepted by the platform admission policy.", new Date(lifecycle.sessionsRevokedAt).toISOString())}</p>}
      <div className={styles.adminActions}>{(lifecycle.status === "suspended" ? ["restore"] as const : ["suspend", "revoke_sessions"] as const).map(value =>
        <button key={value} type="button" disabled={busy || reloadRequired} aria-pressed={action === value} onClick={() => { setAction(value); setConfirmed(false); setNotice(""); }}>{t(labels[value])}</button>)}</div>
      {action && <div className={styles.grant}>
        <h5>{t(labels[action])}</h5><p>{t(explanation[action])}</p>
        <label><input type="checkbox" checked={confirmed} disabled={busy || reloadRequired} onChange={event => setConfirmed(event.target.checked)} /> {t("I reviewed this account and understand the impact.")}</label>
        <div className={styles.adminActions}><button type="button" disabled={!confirmed || busy || reloadRequired} onClick={() => void apply()}>{busy ? t("Saving...") : t("Confirm action")}</button>
          <button type="button" disabled={busy} onClick={() => { setAction(null); setConfirmed(false); }}>{t("Cancel")}</button></div>
      </div>}
      {notice && <p role={failed ? "alert" : "status"}>{t(notice)}</p>}
    </>}
  </section>;
}
