"use client";
import {RoomSidePanel} from "../design-system/RoomSidePanel.ru";
import {useEffect,useRef,useState} from "react";
import {roomRequest,RoomRequestError,type Room} from "../rooms/client";
import {ChatPanel} from "./ChatPanel";
import {RoomIcon} from "./RoomIcon";
import {command,failure,label} from "./helpers";
import {localChatScope,localChatProof,localChatPage,type LocalChatScope,type LocalChatPage} from "./local-chat";
import type {Snapshot,ChatMessage} from "./types";
import styles from "./room-chats.module.css";
import socialStyles from "./social.module.css";

function LocalChat({room,scope,me,active}:{room:Room;scope:LocalChatScope;me:string;active:boolean}){
  const [page,setPage]=useState<LocalChatPage|null>(null),[text,setText]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
  const pending=useRef<AbortController|null>(null);
  const list=useRef<HTMLOListElement>(null),follow=useRef(true);
  const retry=useRef<{path:string;body:object;requestId:string;fingerprint:string}|null>(null);
  const {meetingId,locationId,membershipId,connectionId,revision,key}=scope;
  useEffect(()=>()=>{pending.current?.abort();pending.current=null;},[]);
  useEffect(()=>{
    if(!active)return;
    const abort=new AbortController();
    const current={meetingId,locationId,membershipId,connectionId,revision,key};
    void roomRequest<unknown>(`rooms/${room.slug}/chat/local_page`,localChatProof(current),abort.signal).then(raw=>{
      if(abort.signal.aborted)return;
      const value=localChatPage(raw,current);
      if(!value){setPage(null);setError("Локальный чат обновляется. Повтори запрос.");return;}
      setPage(old=>old&&old.revision>value.revision?old:value);setError("");
    }).catch(cause=>{if(!abort.signal.aborted){setPage(null);setError(failure(cause));}});
    return()=>abort.abort();
  },[room.slug,meetingId,locationId,membershipId,connectionId,revision,key,reload,active]);
  useEffect(()=>{if(list.current&&follow.current)list.current.scrollTop=list.current.scrollHeight;},[page]);
  async function action(path:string,body:object){
    if(!active||pending.current)return;
    const fingerprint=JSON.stringify([path,body]);
    const old=retry.current;
    const requestId=old?.fingerprint===fingerprint?old.requestId:command().request_id;
    retry.current={path,body,requestId,fingerprint};
    const abort=new AbortController();pending.current=abort;setBusy(true);setError("");
    const timer=setTimeout(()=>abort.abort(),15000);
    try{
      await roomRequest(`rooms/${room.slug}/chat/${path}`,{...localChatProof(scope),...body,request_id:requestId},abort.signal);
      if(pending.current!==abort||abort.signal.aborted)return;
      retry.current=null;if(path==="local_send")setText("");
      // The server advances the scoped revision only for a real change.
      // The next snapshot triggers the read. Explicit refresh is also available.
    }catch(cause){
      if(pending.current!==abort)return;
      if(cause instanceof RoomRequestError&&cause.status>=400&&cause.status<500&&cause.status!==408&&cause.status!==429)retry.current=null;
      if(cause instanceof RoomRequestError&&[403,404,409].includes(cause.status))setPage(null);
      setError(abort.signal.aborted?"Ответ не получен. Повтори то же действие или обнови чат.":failure(cause));
    }finally{clearTimeout(timer);if(pending.current===abort){pending.current=null;setBusy(false);}}
  }
  function remove(message:ChatMessage){
    const reason=message.sender===me?"":window.prompt("Причина удаления сообщения");
    if(reason===null||message.sender!==me&&!reason.trim())return;
    void action("local_hide",{message_id:message.id,reason:reason.trim().slice(0,120)});
  }
  return <section className={styles.local}>
    <div className={styles.description}><span>Временная история текущей локации · до 40 сообщений</span><button type="button" disabled={busy} onClick={()=>setReload(v=>v+1)}>Обновить</button></div>
    {error&&<p role="alert">{error}</p>}
    <ol ref={list} className={socialStyles.chat} aria-live="polite" onScroll={e=>{const node=e.currentTarget;follow.current=node.scrollHeight-node.scrollTop-node.clientHeight<64;}}>
      {(page?.messages??[]).map(message=><li key={message.id} className={message.sender===me?socialStyles.chatOwn:socialStyles.chatOther}><div className={socialStyles.chatMeta}><strong>{label(message.sender,message.nickname)}</strong> <time dateTime={new Date(message.created_at_ms).toISOString()}>{new Date(message.created_at_ms).toLocaleTimeString("ru",{hour:"2-digit",minute:"2-digit"})}</time></div><p>{message.text}</p>{(message.sender===me||room.can_moderate)&&<button type="button" className={socialStyles.chatDelete} disabled={busy} aria-label="Удалить сообщение" onClick={()=>remove(message)}><RoomIcon name="trash"/></button>}</li>)}
    </ol>
    {!page&&!error&&<p role="status">Загрузка чата…</p>}{page&&page.messages.length===0&&<p>Пока нет сообщений.</p>}
    <form className={socialStyles.form} onSubmit={e=>{e.preventDefault();if(text.trim())void action("local_send",{text:text.trim()});}}><textarea aria-label="Сообщение в локальный чат" placeholder="Сообщение участникам этой локации" value={text} rows={2} maxLength={1000} disabled={busy||!page} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}/><button type="submit" disabled={busy||!page||!text.trim()}>Отправить</button></form>
  </section>;
}

/** Common chat keeps its original durable store and toast observer. Local chat
 * mounts only on demand and is destroyed synchronously on membership change. */
export function RoomChats({room,snapshot,online,me,open,onClose,onLatest,onCommonVisible}:{onCommonVisible?:(visible:boolean)=>void;room:Room;snapshot:Snapshot|null;online:boolean;me:string;open:boolean;onClose:()=>void;onLatest:(messages:ChatMessage[])=>void}){
  const scope=online?localChatScope(snapshot):null;
  const scopeKey=scope?.key??"unavailable";
  const [selection,setSelection]=useState<{key:string;tab:"common"|"local"}|null>(null);
  const tab=scope?(selection?.key===scopeKey?selection.tab:"local"):"common";
  const [openedScope,setOpenedScope]=useState<string|null>(null);
  if(open&&tab==="local"&&scope&&openedScope!==scope.key)setOpenedScope(scope.key);
  useEffect(()=>{onCommonVisible?.(open&&tab==="common");return()=>onCommonVisible?.(false);},[open,tab,onCommonVisible]);
  return <RoomSidePanel kind="chat" title="Чат SamePlace" open={open} onClose={onClose} conversation>
    <nav className={styles.tabs} aria-label="Область чата"><button type="button" aria-pressed={tab==="common"} onClick={()=>setSelection({key:scopeKey,tab:"common"})}>Общий чат</button><button type="button" aria-pressed={tab==="local"} disabled={!scope} onClick={()=>setSelection({key:scopeKey,tab:"local"})}>Чат локации</button></nav>
    <div hidden={tab!=="common"}><ChatPanel room={room} revision={snapshot?`${snapshot.meeting_id}:${snapshot.chat_revision}`:"manual"} online={online} me={me} onLatest={onLatest}/></div>
    {scope&&openedScope===scope.key&&<div hidden={!open||tab!=="local"}><LocalChat key={scope.key} room={room} scope={scope} me={me} active={open&&tab==="local"}/></div>}
  </RoomSidePanel>;
}
