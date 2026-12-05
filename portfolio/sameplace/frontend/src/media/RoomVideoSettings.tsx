"use client";
import {useState} from "react";
import {roomRequest,type Room} from "../rooms/client";
import {t} from "../social/helpers";
import {defaultVideoPreference,type RoomVideoPreference} from "./video-policy";
export function RoomVideoSettings({room,onSaved}:{room:Room;onSaved:(pref:RoomVideoPreference)=>void}){
 const [draft,setDraft]=useState<RoomVideoPreference>(room.video_preferences??defaultVideoPreference),[busy,setBusy]=useState(false),[status,setStatus]=useState("");
 async function save(){if(busy)return;setBusy(true);setStatus("");try{const value=await roomRequest<RoomVideoPreference>(`rooms/${room.slug}/video_preferences`,draft);onSaved(value);setStatus(t("gazebo.pref_saved"));}catch{setStatus(t("gazebo.pref_failed"));}finally{setBusy(false);}}
 return <fieldset><legend>{t("gazebo.pref_title")}</legend><small>{t("gazebo.pref_note")}</small><label>{t("media.effects_title")}<select value={draft.mode} disabled={busy} onChange={e=>setDraft(old=>({...old,mode:e.target.value as RoomVideoPreference["mode"]}))}>{(["inherit","remove","blur","original"] as const).map(mode=><option key={mode} value={mode}>{t(`gazebo.pref_${mode}`)}</option>)}</select></label><label>{t("gazebo.fallback_title")}<select value={draft.fallback} disabled={busy} onChange={e=>setDraft(old=>({...old,fallback:e.target.value as RoomVideoPreference["fallback"]}))}>{(["ask","original","off"] as const).map(fallback=><option key={fallback} value={fallback}>{t(`gazebo.fallback_${fallback}`)}</option>)}</select></label><button type="button" disabled={busy} onClick={()=>void save()}>{t("room.save")}</button>{status&&<p role="status">{status}</p>}</fieldset>;
}
