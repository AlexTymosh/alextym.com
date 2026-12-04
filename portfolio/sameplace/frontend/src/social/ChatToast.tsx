"use client";
import {useEffect,useRef,useState,useCallback} from "react";
import type {ChatMessage} from "./types";
import {label,t} from "./helpers";
import styles from "./social.module.css";
export function useChatToasts(meeting:string|undefined,online:boolean){
 const history=useRef<{meeting:string|undefined;seen:Set<string>;ready:boolean}>({meeting:undefined,seen:new Set(),ready:false});
 const [queue,setQueue]=useState<ChatMessage[]>([]);
 useEffect(()=>{history.current={meeting,seen:new Set(),ready:false};queueMicrotask(()=>setQueue([]));},[meeting,online]);
 const latest=useCallback((messages:ChatMessage[])=>{
  if(!online||!meeting)return;
  const prior=history.current;
  if(prior.meeting!==meeting||!prior.ready){history.current={meeting,seen:new Set(messages.map(m=>m.id)),ready:true};return;}
  const fresh=messages.filter(m=>!prior.seen.has(m.id));
  for(const m of messages)prior.seen.add(m.id);
  if(prior.seen.size>500)prior.seen=new Set(Array.from(prior.seen).slice(-250));
  if(fresh.length)setQueue(old=>[...old,...fresh.filter(m=>!old.some(x=>x.id===m.id))].slice(0,30));
 },[meeting,online]);
 const remove=useCallback((id:string)=>setQueue(old=>old.filter(m=>m.id!==id)),[]);
 return {latest,overlay:online&&queue.length>0?<div className={styles.chatToasts} data-room-chat-toasts="true" aria-label={t("chat.title")} aria-live="polite">{queue.slice(0,4).map(m=><Toast key={m.id} message={m} remove={remove}/>)}</div>:null};
}
function Toast({message,remove}:{message:ChatMessage;remove:(id:string)=>void}){
 useEffect(()=>{const timer=setTimeout(()=>remove(message.id),3000);return()=>clearTimeout(timer);},[message.id,remove]);
 return <div className={styles.chatToast}><strong>{label(message.sender,message.nickname)}</strong><span>{message.text}</span></div>;
}
