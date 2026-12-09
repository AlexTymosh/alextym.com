export const hubSchemes = ["green", "blue", "turquoise", "lime"] as const;
export const hubModes = ["system", "light", "dark"] as const;
export type HubScheme = typeof hubSchemes[number];
export type HubMode = typeof hubModes[number];
export type HubAppearance = { scheme: HubScheme; mode: HubMode; reduced_effects: boolean };
export type AppearanceRecord = HubAppearance & { revision: number };
export const defaultHubAppearance: HubAppearance = { scheme: "blue", mode: "system", reduced_effects: false };
export function normalizeHubAppearance(input: unknown): HubAppearance {
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const scheme = value.scheme === "vor" ? "green" : value.scheme === "social" ? "blue" : hubSchemes.find(s => s === value.scheme) ?? "blue";
  return { scheme, mode: hubModes.find(m => m === value.mode) ?? "system", reduced_effects: value.reduced_effects === true };
}
export function normalizeAppearanceRecord(input: unknown): AppearanceRecord {
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return { ...normalizeHubAppearance(input), revision: typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision >= 0 ? value.revision : 0 };
}
export function acceptAppearance(current: AppearanceRecord, incoming: AppearanceRecord): AppearanceRecord {
  return incoming.revision >= current.revision ? incoming : current;
}
