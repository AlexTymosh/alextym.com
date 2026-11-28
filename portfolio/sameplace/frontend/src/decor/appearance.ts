import type { Scene } from "./types";
export type Appearance={opacity:number;color:string};
export const DEFAULT_APPEARANCE:Appearance={opacity:25,color:"#353d40"};
export function normalizeAppearance(value:unknown,fallback=DEFAULT_APPEARANCE):Appearance {
  const v=(value&&typeof value==="object"?value:{}) as Partial<Appearance>;
  return {opacity:typeof v.opacity==="number"&&Number.isFinite(v.opacity)?Math.round(Math.max(0,Math.min(100,v.opacity))):fallback.opacity,color:typeof v.color==="string"&&/^#[0-9a-f]{6}$/i.test(v.color)?v.color:fallback.color};
}
export function sceneAppearance(scene?:Scene):Appearance{return normalizeAppearance({opacity:scene?.opacity,color:scene?.background_color});}
