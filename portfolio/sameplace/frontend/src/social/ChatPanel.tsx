"use client";
import { useEffect, useRef, useState } from "react";
import { roomRequest, sharedRoomRead, type Room } from "../rooms/client";
import { t, command, failure, label } from "./helpers";
import type { ChatPage, ChatMessage } from "./types";
import styles from "./social.module.css";
import {PostcardDialog} from "./PostcardDialog";
import {RoomIcon} from "./RoomIcon";

export function ChatPanel({ room, revision, online, me, onLatest }: { room: Room; revision: string; online: boolean; me: string; onLatest?:(messages:ChatMessage[])=>void }) {
  const [page,setPage]=useState<ChatPage>({messages:[],before:null}), [older,setOlder]=useState<ChatMessage[]>([]), [cursor,setCursor]=useState<string|null>(null), [text,setText]=useState(""), [error,setError]=useState(""), [busy,setBusy]=useState(false), [reload,setReload]=useState(0);
  const running=useRef(false);
  const historyRef=useRef<HTMLOListElement>(null);
  const follow=useRef(true);
  useEffect(()=>{const list=historyRef.current;if(list&&follow.current)list.scrollTop=list.scrollHeight;},[page.messages]);
  const [hideTarget,setHideTarget]=useState<string|null>(null),[reason,setReason]=useState("");
  const pageEpoch=useRef({value:0});
  useEffect(()=>{
    const controller=new AbortController();
    const generation=pageEpoch.current;generation.value++;
    void (me&&online?sharedRoomRead<ChatPage>(`rooms/${room.slug}/chat`,[me,room.id,revision,reload],controller.signal):roomRequest<ChatPage>(`rooms/${room.slug}/chat`,undefined,controller.signal)).then(value=>{if(!controller.signal.aborted){setPage(value);setOlder([]);setCursor(value.before);setError("");onLatest?.(value.messages);}}).catch(cause=>{if(!controller.signal.aborted){setPage({messages:[],before:null});setOlder([]);setCursor(null);setError(failure(cause));}});
    return ()=>{controller.abort();generation.value++;};
  },[room.id,room.slug,revision,online,me,reload,onLatest]);
  async function action(path:string,body:object) {
    if(running.current) return;running.current=true;setBusy(true);setError("");
    try{await roomRequest(`rooms/${room.slug}/chat/${path}`,{...command(),...body});if(path==="send")setText("");}catch(cause){setError(failure(cause));}finally{running.current=false;setBusy(false);}
  }
  async function loadOlder(){if(!cursor||running.current)return;running.current=true;setBusy(true);const epoch=pageEpoch.current.value;try{const result=await roomRequest<ChatPage>(`rooms/${room.slug}/chat/page`,{before:cursor});if(epoch===pageEpoch.current.value){setOlder(prev=>[...result.messages,...prev]);setCursor(result.before);}}catch(cause){setError(failure(cause));}finally{running.current=false;setBusy(false);}}
  return <section className={`${styles.panel} ${styles.chatPanel}`}><h3>{t("chat.title")}</h3><button disabled={busy} onClick={()=>setReload(n=>n+1)}>{t("room.refresh")}</button>{error&&<p role="alert">{error}</p>}<p>{t("chat.retention")}</p>{cursor&&<button disabled={busy} onClick={()=>void loadOlder()}>{t("chat.older")}</button>}<ol ref={historyRef} className={styles.chat} aria-live="polite" onScroll={e=>{const list=e.currentTarget;follow.current=list.scrollHeight-list.scrollTop-list.clientHeight<64;}}>{[...older,...page.messages].map(m=><li key={m.id} className={m.sender===me?styles.chatOwn:styles.chatOther}><div className={styles.chatMeta}><strong>{label(m.sender,m.nickname)}</strong> <time dateTime={new Date(m.created_at_ms).toISOString()}>{new Date(m.created_at_ms).toLocaleString("ru")}</time></div><p>{m.text}</p>{online&&(m.sender===me||room.can_moderate)&&<button type="button" className={styles.chatDelete} title={t("chat.hide")} aria-label={t("chat.hide")} disabled={busy} onClick={()=>{if(m.sender===me)void action("hide",{message_id:m.id,reason:""});else{setReason("");setHideTarget(m.id);}}}><RoomIcon name="trash"/></button>}</li>)}</ol>
    {online?<form className={styles.form} onSubmit={e=>{e.preventDefault();if(text.trim())void action("send",{text:text.trim()});}}><label><textarea aria-label={t("chat.message")} placeholder={t("experience.chat_placeholder")} enterKeyHint="send" rows={2} value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(!busy&&text.trim())e.currentTarget.form?.requestSubmit();}}} required maxLength={1000}/><small>{t("chat.enter_hint")}</small></label><button type="submit" className={styles.keyboardSubmit} disabled={!online||busy||!text.trim()}>{t("chat.send")}</button></form>:<p>{t("chat.read_only")}</p>}
    {hideTarget&&<PostcardDialog title={t("chat.reason")} close={()=>setHideTarget(null)}><form onSubmit={e=>{e.preventDefault();if(reason.trim()){void action("hide",{message_id:hideTarget,reason:reason.trim()});setHideTarget(null);}}}><label>{t("chat.reason")}<input required maxLength={120} value={reason} onChange={e=>setReason(e.target.value)}/></label><button disabled={busy||!reason.trim()}>{t("chat.hide")}</button><button type="button" onClick={()=>setHideTarget(null)}>{t("company.close")}</button></form></PostcardDialog>}
  </section>;
}
