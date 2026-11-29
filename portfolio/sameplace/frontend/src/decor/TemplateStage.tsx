import type {ReactNode} from "react";
import type {Scene} from "./types";
import type {Appearance} from "./appearance";
import {slotCount,slotColumns,type ThemedLayout} from "./templates";
import {Ambience} from "./Ambience";
import styles from "./templates.module.css";
export function TemplateStage({layout,capacity,slots=[],appearance,backdrop,preview=false}:{layout:ThemedLayout;capacity:number;slots?:{id:string;content:ReactNode}[];appearance?:Appearance;backdrop?:ReactNode;preview?:boolean}){
 const count=slotCount(capacity,slots.length),cols=slotColumns(count);
 return <div className={`${styles.stage} ${preview?styles.preview:""}`} data-layout={layout} style={{backgroundColor:appearance?.color??"#353d40"}}>
   <div className={styles.background} style={{opacity:(appearance?.opacity??75)/100}}>{backdrop}{layout==="matrix"&&<div className={styles.rain} aria-hidden="true">{Array.from({length:18},(_,i)=><span key={i} style={{left:`${i*5.6}%`,animationDelay:`-${i%7}s`,animationDuration:`${5+i%5}s`}}>{Array.from({length:23},(_,j)=>(i*7+j*3)%10).join("\n")}</span>)}</div>}</div>
   <div className={styles.slots} style={{gridTemplateColumns:`repeat(${cols},minmax(0,1fr))`}}>{Array.from({length:count},(_,i)=>{const item=slots[i];return <div key={item?.id??`empty-${i}`} className={styles.slot} data-occupied={!!item}><div className={styles.frame}>{item?.content??<div className={styles.empty} aria-hidden="true"/>}</div></div>;})}</div>
 </div>;
}
export function TemplatePreview({scene,capacity=4}:{scene:Scene;capacity?:number}){
 const layout=scene.layout;
 return layout&&layout!=="table"?<TemplateStage layout={layout} capacity={capacity} preview appearance={{opacity:scene.opacity??75,color:scene.background_color??"#353d40"}} backdrop={<Ambience scene={scene}/>}/>:<Ambience scene={scene}/>;
}
