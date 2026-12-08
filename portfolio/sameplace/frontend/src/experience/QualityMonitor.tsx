"use client";
import {useEffect,useRef,useState} from "react";
import type {MediaView} from "../media/types";
import {t} from "../social/helpers";
import {initialChannels,nextChannels,dismissChannel} from "./quality";
import styles from "./experience.module.css";

export function QualityMonitor({view,diagnostics,onEco,onNetwork,overlay=false}:{view:MediaView;diagnostics:boolean;onEco:(value:boolean)=>void;onNetwork:(value:boolean)=>void;overlay?:boolean}){
  const latest=useRef(view);useEffect(()=>{latest.current=view;},[view]);
  const [quality,setQuality]=useState(initialChannels);
  const [fps,setFps]=useState<number|null>(null);
  useEffect(()=>{let id=0,last=performance.now(),frames=0,lastLoss=0,wasConnected=false,wasHidden=document.hidden;
    function tick(now:number){frames++;if(now-last>=2000){const current=latest.current;const hidden=document.hidden||wasHidden;const ui=hidden?null:Math.round(frames*1000/(now-last));const connected=Object.values(current.connections).some(s=>s==="connected");const lossDelta=connected&&wasConnected?Math.max(0,current.stats.loss-lastLoss):0;lastLoss=current.stats.loss;wasConnected=connected;setFps(ui);setQuality(old=>nextChannels(old,{ui,connected,rtt:current.stats.rttMs,tx:current.camera?current.stats.txFps??null:null,rx:current.state?.peers.some(p=>p.camera)?current.stats.rxFps??null:null,lossDelta}));last=now;frames=0;wasHidden=document.hidden;}id=requestAnimationFrame(tick);}
    function visibility(){wasHidden=true;frames=0;last=performance.now();}
    document.addEventListener("visibilitychange",visibility);id=requestAnimationFrame(tick);return()=>{cancelAnimationFrame(id);document.removeEventListener("visibilitychange",visibility);};},[]);
  const degraded=quality.performance.mode==="degraded",networkBad=quality.network.mode==="degraded";
  useEffect(()=>onEco(degraded),[degraded,onEco]);
  useEffect(()=>onNetwork(networkBad),[networkBad,onNetwork]);
  const showNetwork=networkBad&&!quality.networkDismissed,showPerformance=degraded&&!quality.performanceDismissed;
  useEffect(()=>{if(!overlay||!showPerformance)return;const id=window.setTimeout(()=>setQuality(old=>dismissChannel(old,"performance")),6500);return()=>window.clearTimeout(id);},[overlay,showPerformance]);
  if(!showNetwork&&!showPerformance&&!diagnostics)return null;
  return <div className={styles.quality} data-overlay={overlay}>
    {showNetwork&&<div role="status" className={styles.warning}><strong>{t("experience.network_bad")}</strong><button type="button" className={styles.closeWarning} title={t("company.close")} aria-label={t("company.close")} onClick={()=>setQuality(old=>dismissChannel(old,"network"))}>×</button><p>{t("experience.network_note")}</p></div>}
    {showPerformance&&<div role="status" className={styles.warning}><strong>{t("experience.performance_bad")}</strong><button type="button" className={styles.closeWarning} title={t("company.close")} aria-label={t("company.close")} onClick={()=>setQuality(old=>dismissChannel(old,"performance"))}>×</button>{!overlay&&<p>{t("experience.quality_note")}</p>}{!overlay&&view.camera&&view.effect==="blur"&&view.effectStatus==="active"&&<p>{t("experience.blur_advice")}</p>}</div>}
    {diagnostics&&<small>UI {fps??"--"} FPS · TX {view.stats.txFps??"--"} FPS · RX {view.stats.rxFps??"--"} FPS · RTT {view.stats.rttMs??"--"} ms · {view.stats.inboundKbps} kbps</small>}
  </div>;
}
