"use client";
import {useEffect,useState} from "react";
import {t} from "../social/helpers";
import styles from "./design.module.css";
import type {HubAppearance} from "./hub-theme";
import {HubAppearanceOptions} from "./HubAppearanceOptions";

export const palettes = ["warm","cool","dark","neutral"] as const;
export type Palette = typeof palettes[number];
const key="sameplace:palette:v1";
export function isPalette(value:unknown):value is Palette {return palettes.some(p=>p===value);}
export function usePalette(){
  const [palette,setPalette]=useState<Palette>("warm");
  useEffect(()=>{let cancelled=false;queueMicrotask(()=>{try{const value=localStorage.getItem(key);if(!cancelled&&isPalette(value))setPalette(value);}catch{/* optional browser storage */}});return()=>{cancelled=true;};},[]);
  function choose(value:Palette){setPalette(value);try{localStorage.setItem(key,value);}catch{/* optional browser storage */}}
  return {palette,choose};
}
export function PalettePicker({value,onChange,hub,onHubChange,hubDisabled,hubFailed,legacyAppearance}:{value:Palette;onChange:(p:Palette)=>void;hub?:HubAppearance;onHubChange?:(value:HubAppearance)=>void;hubDisabled?:boolean;hubFailed?:boolean;legacyAppearance?:HubAppearance}){
  return <details data-dismiss-outside="true" data-platform-picker={hub?"true":undefined} className={styles.palettePicker}><summary title={t("design.palette")} aria-label={t("design.palette")}><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h2a2 2 0 0 0 1-3.7 1.7 1.7 0 0 1 1-3.3h2a3 3 0 0 0 3-3c0-4.4-4-8-9-8Z"/><circle cx="7" cy="10" r=".8"/><circle cx="11" cy="7" r=".8"/><circle cx="16" cy="8" r=".8"/></svg></summary><div className={styles.palettePopup}>{hub&&onHubChange?<HubAppearanceOptions value={hub} onChange={onHubChange} disabled={hubDisabled} failed={hubFailed} legacy={legacyAppearance}/>:<><strong>{t("design.palette")}</strong><div className={styles.paletteOptions}>{palettes.map(p=><button key={p} type="button" data-preview={p} aria-pressed={p===value} onClick={()=>onChange(p)}><span className={styles.swatches}><i/><i/><i/></span><span>{t(`design.${p}`)}</span></button>)}</div></>}</div></details>;
}
