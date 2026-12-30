"use client";
import {useEffect,useRef,useState} from "react";
import {roomRequest} from "../rooms/client";
import {command,failure,t} from "../social/helpers";
import styles from "./assistant.module.css";
const kinds=["presence","name","profile","experience"] as const;
type Kind=typeof kinds[number];
export function AssistantConsentSettings({slug,meetingId,online,consents}:{slug:string;meetingId:string;online:boolean;consents?:Partial<Record<Kind,boolean>>}){
  const [saving,setSaving]=useState(false),[error,setError]=useState("");
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function toggle(kind:Kind,enabled:boolean){
    if(!online||!meetingId||!consents||pending.current)return;
    const controller=new AbortController();pending.current=controller;setSaving(true);setError("");
    try{await roomRequest(`rooms/${slug}/assistant_consent`,{...command(),meeting_id:meetingId,kind,enabled},controller.signal);}
    catch(cause){if(!controller.signal.aborted)setError(failure(cause));}
    finally{if(pending.current===controller){pending.current=null;if(!controller.signal.aborted)setSaving(false);}}
  }
  return <fieldset className={styles.consentSettings} disabled={!online||!meetingId||!consents||saving}><legend>{t("assistant.consent_settings")}</legend><small>{t("assistant.consent_help")}</small>{kinds.map(kind=><label className={styles.consent} key={kind}><input type="checkbox" checked={consents?.[kind]===true} onChange={e=>void toggle(kind,e.target.checked)}/>{t(`assistant.${kind}_consent`)}</label>)}{error&&<p role="alert">{error}</p>}</fieldset>;
}
