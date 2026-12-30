"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { MediaProvider, MediaView } from "./types";
import type { AudioPreferences } from "./preferences";
import { createTranslator } from "../i18n/messages";
import { RoomIcon } from "../social/RoomIcon";
import styles from "./media.module.css";
const t=createTranslator("ru");
type Choice={mic:boolean;camera:boolean};
function Prompt({close,start}:{close:()=>void;start:(choice:Choice)=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  const [mic,setMic]=useState(true),[camera,setCamera]=useState(true);
  useEffect(()=>{const node=ref.current;if(node&&!node.open)node.showModal();return()=>{if(node?.open)node.close();};},[]);
  return <dialog ref={ref} className={styles.entryDialog} aria-labelledby="sameplace-media-entry" onCancel={e=>{e.preventDefault();close();}}><div className={styles.postcardHead}><div><small>SAME PLACE</small><h2 id="sameplace-media-entry">{t("ui.media_prompt")}</h2></div><div className={styles.stamp} aria-hidden="true"><RoomIcon name="locations"/><span>SP</span></div></div><p>{t("ui.media_consent")}</p>{([{on:mic,set:setMic,icon:"mic",text:t("media.microphone")},{on:camera,set:setCamera,icon:"camera",text:t("media.camera")}]).map(choice=><button type="button" key={choice.icon} role="switch" aria-checked={choice.on} className={styles.entrySwitch} onClick={()=>choice.set(v=>!v)}><RoomIcon name={choice.icon} off={!choice.on}/><span>{choice.text}</span><i className={styles.switchTrack}><i/></i></button>)}<div className={styles.controls}><button type="button" onClick={()=>start({mic,camera})}>{t("ui.media_confirm")}</button><button type="button" onClick={close}>{t("ui.media_later")}</button></div></dialog>;
}
export function MediaEntry({provider,view,audio}:{provider:RefObject<MediaProvider|null>;view:MediaView;audio:AudioPreferences}){
  const [dismissed,setDismissed]=useState(false);
  const wasJoined=useRef(false);
  const pending=useRef<{choice:Choice;provider:MediaProvider;meeting:string}|null>(null);
  const state=view.state;
  useEffect(()=>{
    if(state?.joined){wasJoined.current=true;return;}
    if(!state&&wasJoined.current){wasJoined.current=false;queueMicrotask(()=>setDismissed(false));}
  },[state]);
  useEffect(()=>{
    const request=pending.current;
    if(!request)return;
    if(!state||state.occupied||request.provider!==provider.current||request.meeting!==state.meeting_id){pending.current=null;return;}
    if(!state.joined)return;
    pending.current=null;
    if(request.choice.mic&&!state.muted&&!view.microphone)void request.provider.toggle("audio",audio.microphone);
    if(request.choice.camera&&!view.camera)void request.provider.toggle("video",audio.camera);
  },[state,provider,view.microphone,view.camera,audio.microphone,audio.camera]);
  if(dismissed||!state||state.occupied||state.joined||view.restoring)return null;
  const start=(choice:Choice)=>{const current=provider.current;if(!current)return;pending.current={choice,provider:current,meeting:state.meeting_id};setDismissed(true);current.join();};
  // Declining device capture is not leaving the media session. The normal
  // scoped join admits inbound streams with both local tracks disabled.
  return <Prompt close={()=>start({mic:false,camera:false})} start={start}/>;
}
