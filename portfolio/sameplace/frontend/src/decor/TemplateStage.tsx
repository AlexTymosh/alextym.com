import type {ReactNode} from "react";
import type {Scene} from "./types";
import type {Appearance} from "./appearance";
import {slotCount,slotColumns,type ThemedLayout} from "./templates";
import {Ambience} from "./Ambience";
import {name,t} from "./labels";
import {displayLayout} from "./retirement";
import styles from "./templates.module.css";
import {MemoryWallStage,type MemoryWallTools} from "./templates/memory-wall-v11/MemoryWallStage";
import {GazeboStage,type GazeboTools} from "./templates/gazebo-v19/GazeboStage";

function EmptySlot({layout,index}:{layout:ThemedLayout;index:number}) {
  return <div className={styles.empty} data-empty={layout} aria-label={t("template.empty")}>
    {layout==="bar"?<svg viewBox="0 0 160 90" aria-hidden="true"><rect width="160" height="90" fill="#4e4843"/><path d="M16 86Q32 35 84 60L145 86" fill="#716d62"/><ellipse cx="80" cy="58" rx="28" ry="18" transform="rotate(25 80 58)" fill="#ad927a"/><path d="M64 54l8 3m16 7 8 3" stroke="#43352a" strokeWidth="2"/></svg>:layout==="windows"?<svg viewBox="0 0 160 90" aria-hidden="true"><rect width="160" height="90" fill={index%3?"#343b3c":"#c1a879"}/>{index%3?<><path d="M0 0H72L51 90H0ZM160 0H88L109 90H160Z" fill="#6f6b65"/><path d="M12 0L20 90M38 0L43 90M148 0L140 90M122 0L117 90" stroke="#9e9890" opacity=".35"/></>:<><rect x="4" y="50" width="150" height="37" fill="#786957"/><rect x="15" y="18" width="47" height="28" fill="#a6a491"/><rect x="108" y="18" width="39" height="28" fill="#a6a491"/><path d="M65 59H99M82 59V44" stroke="#453d34" strokeWidth="5"/></>}</svg>:layout==="matrix"?<svg viewBox="0 0 160 90" aria-hidden="true"><rect width="160" height="90" fill="#07170e"/><ellipse cx="80" cy="30" rx="19" ry="24" fill="#284f35"/><path d="M31 90Q34 57 80 57T129 90" fill="#182e23"/><path d="M59 30H101" stroke="#64a578" strokeWidth="4"/></svg>:layout==="polaroid"?<svg viewBox="0 0 160 90" aria-hidden="true"><rect width="160" height="90" fill="#a8a59b"/><path d="M0 80L43 33 78 63 115 19 160 65V90H0Z" fill="#747c75"/><circle cx="27" cy="22" r="10" fill="#d0c5a8"/></svg>:<span className={styles.emptyLabel}>{t("template.empty")}</span>}
  </div>;
}
export function TemplateStage({layout:requestedLayout,capacity,slots=[],appearance,backdrop,preview=false,memoryTools,memoryEco=false,gazeboTools,sceneScale=100}:{sceneScale?:number;gazeboTools?:GazeboTools;layout:ThemedLayout;capacity:number;slots?:{id:string;content:ReactNode;video?:boolean}[];appearance?:Appearance;backdrop?:ReactNode;preview?:boolean;memoryTools?:MemoryWallTools;memoryEco?:boolean}) {
  if(requestedLayout==="gazebo_v19"&&(preview||gazeboTools)&&capacity<=6&&slots.length<=6)return <GazeboStage scale={sceneScale} capacity={capacity} slots={slots} appearance={appearance} preview={preview} tools={gazeboTools} eco={memoryEco}/>;
  if(requestedLayout==="memory_wall_v11"){
    if(preview||memoryTools)return <MemoryWallStage capacity={capacity} slots={slots} appearance={appearance} preview={preview} tools={memoryTools} eco={memoryEco}/>;
    // A system or game-adjacent surface without room tool callbacks keeps its existing safe layout.
    // The fallback layout is resolved below.
  }
  const layout = displayLayout(requestedLayout);
  const count=slotCount(capacity,slots.length), cols=layout==="polaroid"||layout==="bar"?Math.min(count,5):slotColumns(count);
  const slot=(i:number)=>{const item=slots[i];return <div key={item?.id??`empty-${i}`} className={styles.slot} data-occupied={!!item} data-video={!!item?.video}><div className={styles.frame}>{item?.content??<EmptySlot layout={layout} index={i}/>}</div>{layout==="windows"&&<span className={styles.windowBlind} aria-hidden="true"/>}{layout==="windows"&&!item&&<span className={styles.windowShadow} aria-hidden="true"/>}{layout==="bar"&&<span className={styles.drink} data-drink={i%2?"beer":"cocktail"} aria-hidden="true"/>}</div>};
  return <div className={`${styles.stage} ${preview?styles.preview:""}`} data-layout={layout} style={{backgroundColor:appearance?.color??"#353d40"}}>
    <div className={styles.background} style={{opacity:(appearance?.opacity??75)/100}}>{backdrop}{layout==="matrix"&&<div className={styles.rain} aria-hidden="true">{Array.from({length:26},(_,i)=><span key={i} style={{left:`${i*3.85}%`,animationDelay:`-${i%9}s`,animationDuration:`${(5+i%5)/.6}s`}}>{Array.from({length:44},(_,j)=>(i*13+j*7)%20<3?String.fromCharCode(65+(i+j)%26):String((i*7+j*3)%10)).join("\n")}</span>)}</div>}</div>
    <div className={styles.slots} style={{gridTemplateColumns:`repeat(${cols},minmax(0,1fr))`}}>{Array.from({length:count},(_,i)=>slot(i))}</div>
    {layout==="windows"&&<div className={styles.entrance} aria-hidden="true"/>}{layout==="bar"&&<div className={styles.counter} aria-hidden="true"/>}
  </div>;
}
export function TemplatePreview({scene,capacity=4}:{scene:Scene;capacity?:number}) {
  const layout=scene.layout;
  return layout&&layout!=="table"?<TemplateStage layout={layout} capacity={capacity} preview appearance={{opacity:scene.opacity??75,color:scene.background_color??"#353d40"}} backdrop={<Ambience scene={scene}/>}/>:<div aria-label={name(scene.background)}><Ambience scene={scene}/></div>;
}
