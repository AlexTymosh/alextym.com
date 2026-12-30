import russian from "./access-messages.ru.json";

export type AccessLanguage = "ru" | "en";
export const ACCESS_LANGUAGE_COOKIE = "access_management_lang";
export function accessLanguage(value: unknown): AccessLanguage {
  return value === "en" ? "en" : "ru";
}

/** Translate presentation only; never pass an API enum through this function before writing it. */
export function accessMessage(language: AccessLanguage, message: string, ...values: (string | number)[]): string {
  const dictionary: Readonly<Record<string, string>> = russian;
  const template = language === "ru" && Object.hasOwn(dictionary, message) ? dictionary[message] : message;
  return template.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? match : String(value);
  });
}
