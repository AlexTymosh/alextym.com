"use client";
import {useCallback,useState,useSyncExternalStore} from "react";
import {VideoTile} from "../../media/MediaPanel";
import type {MediaView} from "../../media/types";
/** Game SDK: always show the approved profile picture when camera/video is unavailable. */
export function PlayerAvatarMedia({stream,camera,photo,name,diagnostics}:{stream?:MediaStream|null;camera?:boolean;photo?:string|null;name:string;diagnostics?:MediaView}){
  const [failed,setFailed]=useState<string|null>(null);
  const subscribe=useCallback((notify:()=>void)=>{
    if(!stream)return ()=>{};
    let tracks:MediaStreamTrack[]=[];
    const detach=()=>tracks.forEach(t=>{t.removeEventListener("mute",notify);t.removeEventListener("unmute",notify);t.removeEventListener("ended",notify);});
    const attach=()=>{detach();tracks=stream.getVideoTracks();tracks.forEach(t=>{t.addEventListener("mute",notify);t.addEventListener("unmute",notify);t.addEventListener("ended",notify);});notify();};
    attach();stream.addEventListener("addtrack",attach);stream.addEventListener("removetrack",attach);
    return ()=>{detach();stream.removeEventListener("addtrack",attach);stream.removeEventListener("removetrack",attach);};
  },[stream]);
  const snapshot=useCallback(()=>!!camera&&!!stream?.getVideoTracks().some(t=>t.readyState==="live"&&!t.muted),[stream,camera]);
  const video=useSyncExternalStore(subscribe,snapshot,()=>false);
  if(video&&stream)return <VideoTile stream={stream} fit="cover" diagnostics={diagnostics}/>;
  if(photo&&photo!==failed){
    // Profile pictures are authorized dynamic URLs, just as in the existing Preferans avatar.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={photo} alt="" draggable={false} onError={()=>setFailed(photo)} style={{width:"100%",height:"100%",objectFit:"cover"}}/>;
  }
  return <span>{name}</span>;
}
