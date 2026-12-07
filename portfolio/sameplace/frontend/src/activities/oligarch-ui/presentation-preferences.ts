import {CAMERA_MODES,ZOOM_LEVELS,type CameraMode,type BoardZoom} from "./camera-model";

export const LOCALES = ["ru","uk","en"] as const;
export type OligarchLocale = typeof LOCALES[number];
export type Preferences = Readonly<{version:1;locale:OligarchLocale;mode:CameraMode;zoom:BoardZoom;animate:boolean}>;
export const DEFAULT_PREFERENCES:Preferences = Object.freeze({version:1,locale:"ru",mode:"top",zoom:100,animate:true});
export const NUMBER_LOCALES:Readonly<Record<OligarchLocale,string>> = Object.freeze({ru:"ru-RU",uk:"uk-UA",en:"en-GB"});

export function readPreferences(raw:string|null):Preferences {
  if(!raw||raw.length>256)return DEFAULT_PREFERENCES;
  try {
    const p:unknown=JSON.parse(raw);
    if(!p||typeof p!=="object"||Array.isArray(p))return DEFAULT_PREFERENCES;
    const v=p as Record<string,unknown>;
    if(v.version!==1)return DEFAULT_PREFERENCES;
    return {
      version:1,
      locale:LOCALES.find(x=>x===v.locale)??DEFAULT_PREFERENCES.locale,
      mode:CAMERA_MODES.find(x=>x===v.mode)??DEFAULT_PREFERENCES.mode,
      zoom:ZOOM_LEVELS.find(x=>x===v.zoom)??DEFAULT_PREFERENCES.zoom,
      animate:typeof v.animate==="boolean"?v.animate:DEFAULT_PREFERENCES.animate,
    };
  }catch{return DEFAULT_PREFERENCES;}
}
export function encodePreferences(value:Preferences):string {
  return JSON.stringify(readPreferences(JSON.stringify(value)));
}
/** Use only a confirmed public participant ID, never a seat or display name. */
export function preferenceKey(id:unknown):string|null {
  return typeof id==="string"&&/^[0-9a-f]{32}$/.test(id)?`sameplace:oligarch:presentation:v1:${id}`:null;
}
