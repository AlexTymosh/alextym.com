export const hubSchemes=["social","vor"] as const;
export const hubModes=["system","light","dark"] as const;
export type HubScheme=typeof hubSchemes[number];
export type HubMode=typeof hubModes[number];
export type HubAppearance={scheme:HubScheme;mode:HubMode};
export const defaultHubAppearance:HubAppearance={scheme:"social",mode:"system"};
export function normalizeHubAppearance(input:unknown):HubAppearance{
  const value=input&&typeof input==="object"?input as Partial<HubAppearance>:{};
  return {scheme:value.scheme==="vor"?"vor":"social",mode:value.mode==="light"||value.mode==="dark"?value.mode:"system"};
}
