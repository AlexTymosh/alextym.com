"use client";
import {useEffect,useRef,useState,useCallback,useSyncExternalStore} from "react";
import {t} from "../social/helpers";
import {removeGreen,chromaFrameSize,subscribeVideoFormat,videoFormat,type VideoFormat} from "./video-policy";
export function useVideoFormat(stream:MediaStream){const subscribe=useCallback((fn:()=>void)=>subscribeVideoFormat(stream,fn),[stream]);const get=useCallback(()=>videoFormat(stream),[stream]);return useSyncExternalStore(subscribe,get,()=>"normal" as VideoFormat);}
export function ChromaVideo({stream,fit="contain"}:{stream:MediaStream;fit?:"contain"|"cover"}){
 const video=useRef<HTMLVideoElement>(null),canvas=useRef<HTMLCanvasElement>(null),[failed,setFailed]=useState(false);
 useEffect(()=>{const v=video.current,c=canvas.current;if(!v||!c)return;let alive=true,timer=0,last=-1,sourceWidth=0,sourceHeight=0;const context=c.getContext("2d",{willReadFrequently:true});
 const failure=()=>{if(alive){alive=false;window.clearTimeout(timer);context?.clearRect(0,0,c.width,c.height);setFailed(true);}};
 if(!context){queueMicrotask(failure);return()=>{alive=false;};}
 v.srcObject=stream;void v.play().catch(failure);
 function frame(){if(!alive||!context||!v||!c)return;try{if(!document.hidden&&v.readyState>=2&&v.videoWidth>0&&v.videoHeight>0&&(last!==v.currentTime||sourceWidth!==v.videoWidth||sourceHeight!==v.videoHeight)){last=v.currentTime;sourceWidth=v.videoWidth;sourceHeight=v.videoHeight;const {width:w,height:h}=chromaFrameSize(sourceWidth,sourceHeight);if(c.width!==w||c.height!==h){c.width=w;c.height=h;}context.drawImage(v,0,0,w,h);const data=context.getImageData(0,0,w,h);removeGreen(data.data);context.putImageData(data,0,0);}timer=window.setTimeout(frame,84);}catch{failure();}}
 frame();return()=>{alive=false;window.clearTimeout(timer);v.pause();v.srcObject=null;context.clearRect(0,0,c.width,c.height);};
 },[stream]);
 return <><video ref={video} autoPlay playsInline muted aria-hidden="true" style={{position:"absolute",width:1,height:1,opacity:0,pointerEvents:"none"}}/><canvas ref={canvas} aria-label={t("media.video")} style={{display:"block",width:"100%",height:"100%",objectFit:fit,...(fit==="cover"?{objectPosition:"center bottom"}:{})}}/>{failed&&<small role="status" style={{position:"absolute",top:4,right:4,background:"#28201c",color:"white",padding:3}}>{t("gazebo.cutout_unavailable")}</small>}</>;
}
