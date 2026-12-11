"use client";

import { useAccessLocale } from "./access-locale";

import { useState, type FormEvent } from "react";
import { projectRoles, type ProjectRole } from "../lib/portfolio-lab/project-grants";
import styles from "./lab-auth.module.css";

export function LabGrantEditor({ uid, projectId, title, role, revision, disabled, onSaved }: {
  uid: string; projectId: string; title: string; role: string; revision: number; disabled: boolean;
  onSaved?: (role: ProjectRole | "No Access", revision: number, expiresAt: number | null) => void;
}) {
  const { t } = useAccessLocale();
  const [version, setVersion] = useState(revision);
  const [value, setValue] = useState(role);
  const [savedRole, setSavedRole] = useState(role);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || busy || value === savedRole || !["No Access", ...projectRoles].some(option => option === value)) return;
    const nextRole = value as ProjectRole | "No Access";
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/auth/access/grants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uid, projectId, role: nextRole, revision: version }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setFailed(true);
        setNotice(result?.code === "RECENT_LOGIN_REQUIRED" ? "Log In again before changing access."
          : result?.code === "GRANT_REVIEW_REQUIRED" ? "Grant needs review. Use Bulk access to choose an explicit expiry or inspect invalid data."
          : response.status === 409 ? "This account or grant changed. Reload the page before saving."
          : "Could not save access. Try again.");
        return;
      }
      if (!Number.isSafeInteger(result?.revision) || result.revision !== version + 1 ||
          (result.expiresAt !== null && (!Number.isSafeInteger(result.expiresAt) || result.expiresAt <= 0 || result.expiresAt >= 8_640_000_000_000_000))) {
        setFailed(true);
        setNotice("Save result could not be verified. Reload before changing access again.");
        return;
      }
      setVersion(result.revision);
      setSavedRole(nextRole);
      setFailed(false);
      setNotice(nextRole === "No Access" ? "Access revoked." : `${nextRole} access saved.`);
      onSaved?.(nextRole, result.revision, result.expiresAt);
    } catch {
      setFailed(true);
      setNotice("Could not save access. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={styles.grantForm} onSubmit={save}>
      <label className={styles.field}>
        <span className={styles.srOnly}>{title}</span>
        <select name="role" value={value} onChange={event => setValue(event.target.value)} disabled={disabled || busy}>
          {["No Access", ...projectRoles].map((option) => <option key={option} value={option}>{t(option)}</option>)}
        </select>
      </label>
      <button className={styles.secondaryButton} disabled={disabled || busy || value === savedRole} type="submit">
        {busy ? t("Saving…") : t("Save access")}
      </button>
      {notice && <p className={styles.hint} role={failed ? "alert" : "status"}>{t(notice)}</p>}
    </form>
  );
}
