"use client";
import {useEffect,useRef,useState,type CSSProperties,type ReactNode} from "react";
import {classicReference,sceneMetrics,sceneZoom,type SceneMetrics,type SceneSize} from "./geometry";
import styles from "./scene.module.css";

/** Measure only the viewport, never individual props or the media stream.
 * Preview uses the reference aspect; live scenes fill their host allocation.
 * Narrow layouts may reflow without changing room membership or AV state. */
export function SceneViewport({scale=100,preview=false,className="",reference=classicReference,compactAt=660,children}:{scale?:number;preview?:boolean;className?:string;reference?:SceneSize;compactAt?:number;children:(metrics:SceneMetrics)=>ReactNode}){
  const ref=useRef<HTMLDivElement>(null);
  const [size,setSize]=useState<SceneSize>(reference);
  useEffect(()=>{
    const node=ref.current;
    if(!node||preview)return;
    let live=true;
    const measure=()=>{
      if(!live)return;
      const width=node.clientWidth,height=node.clientHeight;
      if(width>0&&height>0)setSize(old=>old.width===width&&old.height===height?old:{width,height});
    };
    const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(measure):null;
    observer?.observe(node);
    window.addEventListener("resize",measure);
    const initial=window.requestAnimationFrame(measure);
    return()=>{live=false;observer?.disconnect();window.removeEventListener("resize",measure);window.cancelAnimationFrame(initial);};
  },[preview]);
  const compact=!preview&&size.width<=compactAt;
  const metrics=sceneMetrics(preview?reference:size,preview?100:scale,reference);
  return <div ref={ref} className={`${styles.viewport} ${className}`} data-scene-viewport="true" data-preview={preview} data-compact={compact} style={{"--scene-zoom":sceneZoom(preview?100:scale),"--scene-aspect":`${reference.width}/${reference.height}`} as CSSProperties}>{children(metrics)}</div>;
}
