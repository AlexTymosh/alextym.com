"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { ACCESS_LANGUAGE_COOKIE, accessMessage, type AccessLanguage } from "../lib/portfolio-lab/access-language";
import styles from "./lab-auth.module.css";
import localeStyles from "./access-locale.module.css";

export type { AccessLanguage } from "../lib/portfolio-lab/access-language";
type LocaleContext = { locale: AccessLanguage; t: (message: string, ...values: (string | number)[]) => string };
// Shared editors outside the administration workspace retain the existing English UI.
const AccessLocale = createContext<LocaleContext>({ locale: "en", t: (message, ...values) => accessMessage("en", message, ...values) });
export const useAccessLocale = () => useContext(AccessLocale);

export function AccessLocalePanel({ initial, children }: { initial: AccessLanguage; children: ReactNode }) {
  const [locale, setLocale] = useState(initial);
  const t: LocaleContext["t"] = (message, ...values) => accessMessage(locale, message, ...values);
  const choose = (next: AccessLanguage) => {
    setLocale(next);
    // A non-sensitive, path-scoped browser preference; no Firestore reads or writes.
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${ACCESS_LANGUAGE_COOKIE}=${next}; Path=/settings/access; Max-Age=31536000; SameSite=Strict${secure}`;
  };
  return <AccessLocale.Provider value={{ locale, t }}>
    <section className={styles.embeddedPanel} lang={locale}>
      <header className={styles.header}>
        <div className={localeStyles.heading}>
          <h2>{t("Users & Access")}</h2>
          <div className={localeStyles.switcher} role="group" aria-label={"Language / \u042f\u0437\u044b\u043a"}>
            <button type="button" lang="ru" aria-pressed={locale === "ru"} onClick={() => choose("ru")}>RU</button>
            <button type="button" lang="en" aria-pressed={locale === "en"} onClick={() => choose("en")}>EN</button>
          </div>
        </div>
        <p>{t("Find accounts, review linked sign-in methods and manage project permissions.")}</p>
      </header>
      {children}
    </section>
  </AccessLocale.Provider>;
}

export function AccessLocaleUnavailable() {
  const { t } = useAccessLocale();
  return <p className={styles.notice} role="alert">{t("Account access is temporarily unavailable. Reload to retry.")}</p>;
}
