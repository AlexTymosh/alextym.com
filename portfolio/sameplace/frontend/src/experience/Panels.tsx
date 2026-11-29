"use client";
import {useRef,useState} from "react";
import {roomRequest,RoomRequestError} from "../rooms/client";
import {command,t,failure} from "../social/helpers";
import type {Snapshot} from "../social/types";
import styles from "./experience.module.css";

function actionError(cause:unknown){if(cause instanceof RoomRequestError){if(cause.code==="DAILY_LIMIT"||cause.code==="REQUEST_ALREADY_RESERVED")return t("experience.daily_limit");if(cause.code==="ASSISTANT_DISABLED"||cause.code==="CREATOR_MAIL_DISABLED")return t("experience.disabled");if(cause.code==="VERIFIED_EMAIL_REQUIRED")return t("experience.verify_email");}return failure(cause);}
export function CreatorRequestPanel(){
  const [open,setOpen]=useState(false),[message,setMessage]=useState(t("experience.creator_default")),[busy,setBusy]=useState(false),[status,setStatus]=useState("");const running=useRef(false);
  async function send(){if(running.current||!message.trim())return;running.current=true;setBusy(true);setStatus("");try{await roomRequest("social/creator_request",{...command(),message:message.trim()});setStatus(t("experience.creator_sent"));setOpen(false);}catch(cause){setStatus(actionError(cause));}finally{running.current=false;setBusy(false);}}
  return <section className={styles.panel}><button type="button" onClick={()=>setOpen(v=>!v)}>{t("experience.creator_subject")}</button>{open&&<form onSubmit={e=>{e.preventDefault();void send();}}><label>{t("experience.creator_subject")}<textarea maxLength={500} required value={message} onChange={e=>setMessage(e.target.value)}/></label><p>{t("experience.creator_consent")}</p><button disabled={busy}>{t("experience.send")}</button></form>}{status&&<p role="status">{status}</p>}</section>;
}
export function AssistantPanel({slug}:{slug:string}){
  const [question,setQuestion]=useState(""),[answer,setAnswer]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);const running=useRef(false);
  async function ask(){if(running.current||!question.trim())return;running.current=true;setBusy(true);setError("");setAnswer("");try{const result=await roomRequest<{answer:string}>(`rooms/${slug}/assistant`,{...command(),question:question.trim()});setAnswer(result.answer);}catch(cause){setError(actionError(cause));}finally{running.current=false;setBusy(false);}}
  return <section className={styles.panel}><h3>{t("experience.assistant")}</h3><p>{t("experience.assistant_greeting")}</p><p>{t("experience.assistant_privacy")}</p><form onSubmit={e=>{e.preventDefault();void ask();}}><textarea aria-label={t("experience.question")} required maxLength={500} value={question} onChange={e=>setQuestion(e.target.value)}/><small>{question.length}/500</small><button disabled={busy||!question.trim()}>{t("experience.send")}</button></form>{answer&&<p role="status" className={styles.answer}>{answer}</p>}{error&&<p role="alert">{error}</p>}</section>;
}
export function ActivityBook({slug,snapshot,online}:{slug:string;snapshot:Snapshot|null;online:boolean}){
  const [busy,setBusy]=useState(false),[error,setError]=useState("");const book=snapshot?.book;const mine=Boolean(book&&snapshot?.people.some(p=>p.self&&p.id===book.controller));
  async function act(action:"open"|"select"|"close",activity?:"preferans"|"domino"|"other"){if(busy||!online)return;setBusy(true);setError("");try{await roomRequest(`rooms/${slug}/book`,{...command(),action,...(activity?{activity}:{})});}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
  return <><button type="button" className={styles.bookIcon} disabled={!online||busy||!!book} onClick={()=>void act("open")} title={t("experience.book")}>{t("experience.book")}</button>{book&&<section className={styles.book} aria-label={t("experience.book")}><h3>{t("experience.book")}</h3><p>{t(mine?"experience.book_control":"experience.book_observer")}</p>{(["preferans","domino","other"] as const).map(key=><button type="button" key={key} disabled={!mine||busy} aria-pressed={book.activity===key} onClick={()=>void act("select",key)}>{t(`experience.activity_${key}`)}</button>)}<small>{t("experience.book_placeholder")}</small>{mine&&<button type="button" disabled={busy} onClick={()=>void act("close")}>{t("company.close")}</button>}</section>}{error&&<p role="alert" className={styles.bookError}>{error}</p>}</>;
}
