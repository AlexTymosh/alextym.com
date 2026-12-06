"use client";
import {useCallback,useEffect,useState} from "react";
import {sharedRoomRead} from "../client";
import {failure} from "../../social/helpers";
import type {DirectInvitation} from "../../social/types";
import type {CalendarEvent,HubSnapshot} from "./activity-model";

type RecordValue<T>={key:string;data:T|null;error:string;receivedAt:number|null};
function useSnapshot<T>(uid:string|undefined,enabled:boolean,revision:string,path:string,field:string):HubSnapshot<T>{
 const [retry,setRetry]=useState(0),[record,setRecord]=useState<RecordValue<T>|null>(null);
 const key=JSON.stringify([uid,revision,retry,path]);
 const current=record?.key===key?record:null;
 const settled=!!current;
 const refresh=useCallback(()=>setRetry(n=>n+1),[]);
 useEffect(()=>{
  if(!uid||!enabled||settled)return;
  const abort=new AbortController();
  void sharedRoomRead<Record<string,T>>(path,[uid,revision,retry],abort.signal).then(value=>{
   if(!abort.signal.aborted)setRecord({key,data:value[field],error:"",receivedAt:Date.now()});
  }).catch(cause=>{if(!abort.signal.aborted)setRecord({key,data:null,error:failure(cause),receivedAt:null});});
  return()=>abort.abort();
 },[uid,enabled,settled,revision,retry,path,field,key]);
 return {data:uid?current?.data??null:null,error:uid?current?.error??"":"",loading:!!uid&&!current,receivedAt:uid?current?.receivedAt??null:null,refresh};
}
export function useHubActivity(uid:string|undefined,enabled:boolean,calendarEnabled:boolean,revision:string){
 const calendar=useSnapshot<CalendarEvent[]>(uid,enabled&&calendarEnabled,revision,"calendar/events","events");
 const invitations=useSnapshot<DirectInvitation[]>(uid,enabled,revision,"social/invitations","invitations");
 return {calendar,invitations};
}
const preferenceKey="sameplace:hub-social-panel:v1";
export function useSocialRail(){
 const [open,setOpen]=useState(false);
 useEffect(()=>{let live=true;queueMicrotask(()=>{if(!live)return;let value=window.matchMedia("(min-width:1280px)").matches;try{const stored=localStorage.getItem(preferenceKey);if(stored==="1"||stored==="0")value=stored==="1";}catch{/* Optional preferences. */}setOpen(value);});return()=>{live=false;};},[]);
 function toggle(){const next=!open;setOpen(next);try{localStorage.setItem(preferenceKey,next?"1":"0");}catch{/* Optional preferences. */}}
 return {open,toggle};
}
/** Local clock only, never a network timer. */
export function useLocalClock(enabled:boolean){
 const [now,setNow]=useState(()=>Date.now());
 useEffect(()=>{if(!enabled)return;const tick=()=>setNow(Date.now());const timer=window.setInterval(tick,30000);const visibility=()=>{if(!document.hidden)tick();};document.addEventListener("visibilitychange",visibility);return()=>{window.clearInterval(timer);document.removeEventListener("visibilitychange",visibility);};},[enabled]);
 return now;
}
