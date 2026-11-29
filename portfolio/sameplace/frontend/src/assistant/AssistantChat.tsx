"use client";
import {useEffect,useRef,useState} from "react";
import {roomRequest,RoomRequestError} from "../rooms/client";
import {command,failure,t} from "../social/helpers";
import styles from "./assistant.module.css";

type Entry={id:string;role:"user"|"assistant";text:string};
export function AssistantChat({slug,online,nameConsent}:{slug:string;online:boolean;nameConsent:boolean}){
  const [question,setQuestion]=useState(""),[history,setHistory]=useState<Entry[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[saving,setSaving]=useState(false);
  const pending=useRef(false),savingRef=useRef(false),end=useRef<HTMLDivElement>(null);
  useEffect(()=>{end.current?.scrollIntoView({block:"nearest"});},[history,busy]);
  async function ask(){const text=question.trim();if(!text||pending.current||!online)return;pending.current=true;setBusy(true);setError("");const req=command();setHistory(old=>[...old,{id:req.request_id,role:"user",text}].slice(-39) as Entry[]);setQuestion("");try{const result=await roomRequest<{answer:string}>(`rooms/${slug}/assistant`,{...req,question:text});setHistory(old=>[...old,{id:req.request_id+"-reply",role:"assistant",text:result.answer}].slice(-40) as Entry[]);}catch(cause){setError(cause instanceof RoomRequestError&&cause.code==="DAILY_LIMIT"?t("experience.daily_limit"):cause instanceof RoomRequestError&&cause.code==="ASSISTANT_DISABLED"?t("experience.disabled"):failure(cause));}finally{pending.current=false;setBusy(false);}}
  async function toggle(value:boolean){if(savingRef.current||!online)return;savingRef.current=true;setSaving(true);setError("");try{await roomRequest(`rooms/${slug}/assistant_consent`,{...command(),enabled:value});}catch(cause){setError(failure(cause));}finally{savingRef.current=false;setSaving(false);}}
  return <section className={styles.chat}><h3>{t("experience.assistant")}</h3><p className={styles.notice}>{t("assistant.context_notice")}</p><label className={styles.consent}><input type="checkbox" checked={nameConsent} disabled={saving||!online} onChange={e=>void toggle(e.target.checked)}/>{t("assistant.name_consent")}</label><div className={styles.history} role="log" aria-live="polite"><p className={styles.assistant}>{t("experience.assistant_greeting")}</p>{history.map(entry=><p key={entry.id} className={entry.role==="user"?styles.user:styles.assistant}>{entry.text}</p>)}{busy&&<p role="status">{t("assistant.thinking")}</p>}<div ref={end}/></div>{error&&<p role="alert">{error}</p>}<form onSubmit={e=>{e.preventDefault();void ask();}}><textarea aria-label={t("experience.question")} maxLength={1000} value={question} onChange={e=>setQuestion(e.target.value)} placeholder={t("assistant.placeholder")}/><div><small>{question.length}/1000</small><button disabled={busy||!online||!question.trim()}>{t("experience.send")}</button></div></form></section>;
}
