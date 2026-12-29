import russian from "./storage-messages.ru.json";
import { accessLanguage, type AccessLanguage } from "./access-language";

export type StorageLanguage = AccessLanguage;
export type StorageMessage = keyof typeof russian;
export const STORAGE_LANGUAGE_COOKIE = "storage_settings_lang";
export const storageLanguage = accessLanguage;

/** Presentation only: never translate request parameters, provider state or IDs. */
export function storageMessage(language: StorageLanguage, message: StorageMessage, ...values: (string | number)[]): string {
  const template = language === "ru" ? russian[message] : message;
  return template.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? match : String(value);
  });
}

export function storageAssetState(language: StorageLanguage, state: unknown): string {
  const labels = {
    processing: "Processing",
    ready: "Ready",
    deleting: "Deleting",
    deleted: "Deleted",
    uncertain: "Outcome unknown",
    "delete-uncertain": "Deletion outcome unknown",
  } as const;
  if (typeof state === "string" && Object.hasOwn(labels, state)) {
    return storageMessage(language, labels[state as keyof typeof labels]);
  }
  return storageMessage(language, "Unknown");
}
