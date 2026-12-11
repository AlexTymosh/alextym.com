"use client";

import { useAccessLocale } from "./access-locale";

import { useState, type FormEvent } from "react";
import { preferansAlias } from "../lib/portfolio-lab/preferans-alias";
import styles from "./lab-auth.module.css";

/** Directory-specific editor: the legacy adapter and its API remain unchanged. */
export function DirectoryNicknameEditor({ uid, initial, disabled, onSaved }: {
  uid: string; initial: string; disabled: boolean; onSaved: (alias: string) => void;
}) {
  const { t } = useAccessLocale();
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const normalized = preferansAlias(value);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const alias = preferansAlias(value);
    if (disabled || busy || alias === null || alias === saved) return;
    setBusy(true);
    setNotice("");
    setFailed(false);
    try {
      const response = await fetch("/auth/access/preferans-alias", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uid, alias }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.alias !== alias) {
        setFailed(true);
        setNotice(result?.code === "RECENT_LOGIN_REQUIRED" ? "Log In again to save the nickname."
          : "Nickname save could not be confirmed. Reopen account details before retrying.");
        return;
      }
      setValue(alias);
      setSaved(alias);
      setNotice(alias ? "Nickname saved." : "Nickname removed.");
      onSaved(alias);
    } catch {
      setFailed(true);
      setNotice("Nickname save could not be confirmed. Reopen account details before retrying.");
    } finally { setBusy(false); }
  }
  return <form className={styles.grantForm} onSubmit={save}>
    <label className={styles.field}><span>{t("Preferans nickname")}</span>
      <input value={value} maxLength={40} disabled={disabled || busy} onChange={event => setValue(event.target.value)} placeholder={t("Account name")} />
    </label>
    <button type="submit" className={styles.secondaryButton} disabled={disabled || busy || normalized === null || normalized === saved}>{t("Save nickname")}</button>
    {notice && <p className={styles.hint} role={failed ? "alert" : "status"}>{t(notice)}</p>}
  </form>;
}
