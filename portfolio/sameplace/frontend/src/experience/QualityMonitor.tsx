"use client";
import {useEffect,useRef,useState} from "react";
import type {MediaView} from "../media/types";
import {t} from "../social/helpers";
import {initialQuality,nextQuality} from "./quality";
import styles from "./experience.module.css";

export function QualityMonitor({view,diagnostics,eco,onEco,onStopCamera}:{view:MediaView;diagnostics:boolean;eco:boolean;onEco:(value:boolean)=>void;onStopCamera:()=>void}){
  const latest=useRef(view);useEffect(()=>{latest.current=view;},[view]);
  const [quality,setQuality]=useState(initialQuality);
  const [fps,setFps]=useState<number|null>(null);
  useEffect(()=>{let id=0,last=performance.now(),frames=0,lastLoss=0,wasHidden=document.hidden;
    function tick(now:number){frames++;if(now-last>=2000){const current=latest.current;const hidden=document.hidden||wasHidden;const ui=hidden?null:Math.round(frames*1000/(now-last));const connected=Object.values(current.connections).some(s=>s==="connected");const lossDelta=Math.max(0,current.stats.loss-lastLoss);lastLoss=current.stats.loss;setFps(ui);setQuality(old=>nextQuality(old,{ui,connected,rtt:current.stats.rttMs,tx:current.camera?current.stats.txFps??null:null,rx:current.state?.peers.some(p=>p.camera)?current.stats.rxFps??null:null,lossDelta}));last=now;frames=0;wasHidden=document.hidden;}id=requestAnimationFrame(tick);}
    function visibility(){wasHidden=true;frames=0;last=performance.now();}
    document.addEventListener("visibilitychange",visibility);id=requestAnimationFrame(tick);return()=>{cancelAnimationFrame(id);document.removeEventListener("visibilitychange",visibility);};},[]);
  useEffect(()=>{if(quality.mode==="degraded")onEco(true);},[quality.mode,onEco]);
  return <div className={styles.quality}>{quality.mode==="degraded"&&<div role="status" className={styles.warning}><strong>{t("experience.quality_bad")}</strong><p>{t("experience.quality_note")}</p>{view.camera&&view.effect&&view.effect!=="none"&&<button type="button" onClick={onStopCamera}>{t("experience.stop_filtered_camera")}</button>}</div>}{eco&&<button type="button" onClick={()=>onEco(false)}>{t("experience.restore_decor")}</button>}{diagnostics&&<small>UI {fps??"--"} FPS · TX {view.stats.txFps??"--"} FPS · RX {view.stats.rxFps??"--"} FPS · RTT {view.stats.rttMs??"--"} ms · {view.stats.inboundKbps} kbps</small>}</div>;
}
