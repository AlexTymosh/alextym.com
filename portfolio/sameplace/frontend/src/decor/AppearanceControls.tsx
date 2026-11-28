"use client";
import {t} from "./labels";
import type {Appearance} from "./appearance";
export function AppearanceControls({value,onChange,onReset}:{value:Appearance;onChange:(value:Appearance)=>void;onReset:()=>void}){
  return <><label>{t("modern.opacity")} ({value.opacity}%)<input type="range" min="0" max="100" value={value.opacity} onChange={e=>onChange({...value,opacity:Number(e.target.value)})}/></label><label>{t("modern.color")}<input type="color" value={value.color} onChange={e=>onChange({...value,color:e.target.value})}/></label><button type="button" onClick={onReset}>{t("modern.reset_appearance")}</button></>;
}
