"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { STORAGE_LANGUAGE_COOKIE, storageMessage, type StorageLanguage, type StorageMessage } from "../lib/portfolio-lab/storage-language";
import styles from "./settings.module.css";
import localeStyles from "./access-locale.module.css";

type LocaleContext = { locale: StorageLanguage; t: (message: StorageMessage, ...values: (string | number)[]) => string };
const StorageLocale = createContext<LocaleContext>({ locale: "ru", t: (message, ...values) => storageMessage("ru", message, ...values) });
export const useStorageLocale = () => useContext(StorageLocale);

export function StorageLocalePanel({ initial, children }: { initial: StorageLanguage; children: ReactNode }) {
  const [locale, setLocale] = useState(initial);
  const t: LocaleContext["t"] = (message, ...values) => storageMessage(locale, message, ...values);
  const choose = (next: StorageLanguage) => {
    setLocale(next);
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${STORAGE_LANGUAGE_COOKIE}=${next}; Path=/settings/storage; Max-Age=31536000; SameSite=Strict${secure}`;
  };
  return <StorageLocale.Provider value={{ locale, t }}>
    <section className={styles.storageSection} lang={locale}>
      <div className={localeStyles.heading}>
        <h2>{t("File storage")}</h2>
        <div className={localeStyles.switcher} role="group" aria-label={"Language / \u042f\u0437\u044b\u043a"}>
          <button type="button" lang="ru" aria-pressed={locale === "ru"} onClick={() => choose("ru")}>RU</button>
          <button type="button" lang="en" aria-pressed={locale === "en"} onClick={() => choose("en")}>EN</button>
        </div>
      </div>
      {children}
    </section>
  </StorageLocale.Provider>;
}

export function StorageText({ message, values = [] }: { message: StorageMessage; values?: (string | number)[] }) {
  const { t } = useStorageLocale();
  return t(message, ...values);
}
