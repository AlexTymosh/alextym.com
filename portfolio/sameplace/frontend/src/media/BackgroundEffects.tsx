"use client";
import {useState,type RefObject} from "react";
import type {MediaProvider,MediaView} from "./types";
import type {EffectMode} from "./effects";
import {t} from "../social/helpers";
export function BackgroundEffects({provider,view}:{provider:RefObject<MediaProvider|null>;view:MediaView}){
 const [choice,setChoice]=useState<EffectMode|null>(null),[invalid,setInvalid]=useState(false);
 const mode=choice??view.effect??"none";
 const pending=view.effectStatus==="loading";
 return <fieldset><legend>{t("media.effects_title")}</legend><small>{t("media.effects_note")}</small><label>{t("media.effects_title")}<select value={mode} disabled={pending||!view.camera} onChange={e=>{const next=e.target.value as EffectMode;setChoice(next);setInvalid(false);if(next!=="image")void provider.current?.setBackground(next);}}>{(["none","blur","image","remove"] as const).map(value=><option key={value} value={value}>{t(`media.effects_${value}`)}</option>)}</select></label>{mode==="image"&&<label>{t("media.effects_file")}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={pending||!view.camera} onChange={e=>{const f=e.target.files?.[0];const valid=!!f&&/^image\/(jpeg|png|webp)$/.test(f.type)&&f.size<=8*1024*1024;setInvalid(!valid);if(valid&&f)void provider.current?.setBackground("image",f);}}/></label>}{invalid&&mode==="image"&&<small role="alert">{t("media.effects_file_error")}</small>}{pending?<small role="status">{t("media.effects_pending")}</small>:view.effectStatus==="error"?<small role="alert">{t("media.effects_failed")}</small>:view.effectStatus==="active"?<small role="status">{t("media.effects_active")}</small>:!view.camera?<small>{t("media.effects_camera")}</small>:null}</fieldset>;
}
