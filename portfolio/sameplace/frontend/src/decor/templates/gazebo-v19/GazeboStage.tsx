"use client";
import {useEffect,useRef,useState,type CSSProperties,type ReactNode} from "react";
import type {Appearance} from "../../appearance";
import {t} from "../../labels";
import {actions,gazeboLayout,props,rectStyle,type GazeboTool,type PropId} from "./layout";
import styles from "./gazebo.module.css";
export type GazeboTools={active:string;open:(tool:GazeboTool)=>void};
const root="/sameplace-assets/gazebo-v19/";
const labels={catalog:"gazebo.catalog",chat:"chat.title",ai:"experience.assistant",radio:"retro.music",cards:"gazebo.cards",domino:"gazebo.domino",controller:"gazebo.controller"} as const;
function Art({asset,style,className}:{asset:string;style?:CSSProperties;className?:string}){
 // eslint-disable-next-line @next/next/no-img-element
 return <img src={`${root}${asset}.webp`} alt="" aria-hidden="true" draggable={false} decoding="async" style={style} className={className}/>;
}
export function GazeboSilhouette({loading=false}:{loading?:boolean}){return <div className={styles.silhouette}><svg viewBox="0 0 160 155" aria-hidden="true"><circle cx="80" cy="39" r="28"/><path d="M15 155V119Q15 76 80 76T145 119V155Z"/></svg><span>{t(loading?"media.effects_pending":"gazebo.camera_off")}</span></div>;}
export function GazeboStage({capacity,slots=[],appearance,preview=false,tools,eco=false}:{capacity:number;slots?:{id:string;content:ReactNode}[];appearance?:Appearance;preview?:boolean;tools?:GazeboTools;eco?:boolean}){
 const geometry=gazeboLayout(capacity,preview?undefined:slots.length);
 const [stub,setStub]=useState<PropId|null>(null),[snapping,setSnapping]=useState(false);
 const openTimer=useRef<ReturnType<typeof setTimeout>|null>(null),endTimer=useRef<ReturnType<typeof setTimeout>|null>(null),latest=useRef(tools);
 useEffect(()=>{latest.current=tools;},[tools]);
 useEffect(()=>()=>{if(openTimer.current)clearTimeout(openTimer.current);if(endTimer.current)clearTimeout(endTimer.current);},[]);
 function activate(id:PropId){if(id!=="ai"){if(openTimer.current)clearTimeout(openTimer.current);if(endTimer.current)clearTimeout(endTimer.current);openTimer.current=endTimer.current=null;setSnapping(false);}const action=actions[id];if(!action){setStub(id);return;}if(id!=="ai"||tools?.active==="assistant"||eco||window.matchMedia("(prefers-reduced-motion: reduce)").matches){tools?.open(action);return;}if(openTimer.current||endTimer.current)return;setSnapping(true);openTimer.current=setTimeout(()=>{openTimer.current=null;latest.current?.open("assistant");},850);endTimer.current=setTimeout(()=>{endTimer.current=null;setSnapping(false);},1500);}
 const gaze=snapping||tools?.active==="assistant";
 return <div className={`${styles.container} ${preview?styles.preview:""}`} data-gazebo-v19="true"><div className={`${styles.stage} ${eco?styles.eco:""}`} style={{backgroundColor:appearance?.color??"#342820"}}>
 {!eco&&<><Art asset="wall" className={styles.wall}/><div className={styles.light}/><Art asset="clock" className={styles.clock} style={rectStyle(geometry.clock)}/><Art asset="lamp" className={styles.lamp} style={rectStyle(geometry.lamp)}/></>}
 <div className={styles.roster}>{geometry.slots.map((rect,i)=><div key={slots[i]?.id??`preview-${i}`} className={styles.slot} style={rectStyle(rect)}>{slots[i]?.content??<GazeboSilhouette/>}</div>)}</div>
 {!eco&&<Art asset="table" className={styles.table} style={rectStyle(geometry.table)}/>}
 <div className={styles.objects}>{props.map(id=>{const title=t(labels[id]),style=rectStyle(geometry.objects[id]);return preview?<Art key={id} asset={id} className={styles.object} style={style}/>:<button key={id} type="button" className={styles.object} data-prop={id} style={style} disabled={!tools} title={title} aria-label={title} aria-pressed={actions[id]?tools?.active===actions[id]:undefined} onClick={()=>activate(id)}>{eco?<span>{title}</span>:id==="ai"?<div className={`${styles.rig} ${gaze?styles.gaze:""} ${snapping?styles.snapping:""}`}><Art asset={snapping?"ai-rig-body":"ai-idle-body"}/>{snapping&&<div className={styles.arm}><Art asset="ai-arm"/><Art asset="ai-arm" className={styles.armCap}/></div>}<Art asset="ai-head-front" className={styles.headFront}/><Art asset="ai-head-right" className={styles.headRight}/><i className={styles.spark}/></div>:<Art asset={id}/>}<span className={styles.label}>{title}</span></button>;})}</div>
 {stub&&!preview&&<div role="status" className={styles.stub}><span>{t(labels[stub])}: {t("gazebo.coming_soon")}</span><button type="button" onClick={()=>setStub(null)}>{t("company.close")}</button></div>}
 </div></div>;
}
