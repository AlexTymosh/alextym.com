"use client";
import {useEffect,useState} from "react";
import type {MediaView} from "./types";
import {createTranslator} from "../i18n/messages";
import styles from "./media.module.css";
const t=createTranslator("ru");
export function Fps({view,compact=false}:{view:MediaView;compact?:boolean}){
  const [fps,setFps]=useState<number|null>(null);
  useEffect(()=>{let id=0,last=performance.now(),frames=0;const tick=(now:number)=>{frames++;if(now-last>=1000){setFps(document.hidden?null:Math.round(frames*1000/(now-last)));last=now;frames=0;}id=requestAnimationFrame(tick);};id=requestAnimationFrame(tick);return()=>cancelAnimationFrame(id);},[]);
  return <div className={compact?styles.fpsInline:styles.fpsBar} aria-label={t("modern.fps")}>UI {fps??"—"} FPS · TX {view.stats.txFps??"—"} FPS · RX {view.stats.rxFps??"—"} FPS · RTT {view.stats.rttMs??"—"} ms · {view.stats.resolution??"—"} · {t("media.loss")}: {view.stats.loss} · {view.stats.inboundKbps} kbps{view.effectStatus==="active"&&view.stats.effect&&<> · FX {view.stats.effect.effectFps}/{view.stats.effect.targetFps} FPS · {view.stats.effect.processingMs} ms · {view.stats.effect.width}x{view.stats.effect.height}</>}</div>;
}
