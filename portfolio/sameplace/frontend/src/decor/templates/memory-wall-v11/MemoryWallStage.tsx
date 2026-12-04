"use client";
import type {CSSProperties,ReactNode} from "react";
import type {Appearance} from "../../appearance";
import {t} from "../../labels";
import {memoryWall} from "./manifest";
import {memoryWallLayout,objects,objectTool,rectStyle,type RoomTool} from "./layout";
import styles from "./memory-wall.module.css";

const assetRoot="/sameplace-assets/memory-wall-v11/";
type Asset=keyof typeof memoryWall.assets;
const url=(key:Asset)=>assetRoot+memoryWall.assets[key];
const labelKeys={catalog:"location.title",chat:"experience.notebook",ai:"experience.assistant",music:"experience.stereo"} as const;
export type MemorySlot={id:string;content:ReactNode;video?:boolean};
export type MemoryWallTools={active:string;open:(tool:RoomTool)=>void};

function Art({asset,className,style}:{asset:Asset;className?:string;style?:CSSProperties}){
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url(asset)} alt="" aria-hidden="true" className={className} style={style} draggable={false} decoding="async"/>;
}
function CaptionDoodle({photo}:{photo:string}){
  if(photo==="photo-3")return <><circle r="2.2"/>{Array.from({length:8},(_,i)=>{const a=i*Math.PI/4;return <line key={i} x1={3.5*Math.cos(a)} y1={3.5*Math.sin(a)} x2={5*Math.cos(a)} y2={5*Math.sin(a)}/>;})}</>;
  if(photo==="photo-6")return <path d="M0 -6L-3 -2H-1L-4 2H-2L-5 5H5L2 2H4L1 -2H3Z M0 5V7"/>;
  if(photo==="photo-4")return <><path d="M-5 5Q-4 0 -1 -3Q0 -5 1 -3Q4 0 5 5H-5Z"/><circle cx="-1.7" cy="1.2" r=".55" fill="#777471" stroke="none"/><circle cx=".4" cy="1" r=".55" fill="#777471" stroke="none"/><path d="M-2.2 2.9Q0 4.2 2.2 2.9M-6 5H6"/></>;
  return null;
}
function Decorations(){return <div className={styles.decorations} aria-hidden="true">{memoryWall.decoration_layers.map(d=>{
  const [x,y,w,h]=d.rect;const style=rectStyle({x,y,w,h});
  if(!("photo_id" in d))return <Art key={d.asset} asset={d.asset} className={styles.decoration} style={style}/>;
  const o=d.opening,c=d.caption;
  const caption=memoryWall.captions[d.photo_id],doodle=["photo-3","photo-4","photo-6"].includes(d.photo_id);
  const estimated=caption.length*c.font_size*.57,available=c.max_width-(doodle?17:0),size=c.font_size*Math.min(1,available/estimated);
  const textWidth=Math.min(available,caption.length*size*.57);
  return <svg key={d.asset} className={styles.decoration} style={style} viewBox={`0 0 ${w} ${h}`}>
    <image href={url(d.photo_id)} width={o.width} height={o.height} transform={`matrix(${o.matrix.join(" ")})`} preserveAspectRatio="xMidYMid slice"/>
    <image href={url(d.asset)} width={w} height={h}/>
    <g transform={`translate(${c.x} ${c.y}) rotate(${c.rotation})`}>
      <text x={doodle?-7:0} y={0} fontSize={size} fontFamily="Segoe Print, Segoe Script, Georgia, serif" fontStyle="italic" fill="#777471" textAnchor="middle">{caption}</text>
      {doodle&&<g transform={`translate(${Math.min(c.max_width/2-6,textWidth/2)} -4)`} fill="none" stroke="#777471" strokeWidth=".9" strokeLinecap="round" strokeLinejoin="round"><CaptionDoodle photo={d.photo_id}/></g>}
    </g>
  </svg>;
})}</div>;}
export function MemoryWallStage({capacity,slots=[],appearance,preview=false,tools,eco=false}:{capacity:number;slots?:MemorySlot[];appearance?:Appearance;preview?:boolean;tools?:MemoryWallTools;eco?:boolean}){
  const geometry=memoryWallLayout(capacity,preview?undefined:slots.length),opening=memoryWall.video_frame.opening;
  const openingStyle={left:`${opening[0]*100}%`,top:`${opening[1]*100}%`,width:`${opening[2]*100}%`,height:`${opening[3]*100}%`};
  return <div className={`${styles.container} ${preview?styles.preview:""}`} data-memory-wall-v11="true"><div className={`${styles.stage} ${eco?styles.eco:""}`} style={{backgroundColor:appearance?.color??"#adc9d6"}}>
    {!eco&&<><Art asset="wall" className={styles.wall} style={{opacity:(appearance?.opacity??100)/100}}/><Decorations/><Art asset="shelf" className={styles.shelf}/></>}
    <div className={styles.slots}>{geometry.slots.map((slot,i)=>{const person=slots[i];const r=slot.frame;return <div key={person?.id??`empty-${i}`} className={styles.slot} style={rectStyle({x:r.x,y:r.y,w:r.w,h:r.h})} data-occupied={!!person}>
      <div className={styles.frame}>
        {!eco&&<Art asset="video-frame" className={styles.frameArt}/>}
        <div className={styles.placeholder} style={openingStyle}>{!person&&<span>{t("template.empty")}</span>}</div>
      </div>
      {person&&<div className={styles.participant} style={{"--opening-left":`${opening[0]*100}%`,"--opening-top":`${opening[1]*100}%`,"--opening-width":`${opening[2]*100}%`,"--opening-height":`${opening[3]*100}%`,"--footer-top":`${(opening[1]+opening[3])*100}%`} as CSSProperties}>{person.content}</div>}
    </div>;})}</div>
    <div className={styles.objects}>{objects.map(id=>{const rect=geometry.shelf[id],label=t(labelKeys[id]),style=rectStyle(rect);return preview?<Art key={id} asset={id} className={styles.object} style={style}/>:<button key={id} type="button" className={styles.object} style={style} aria-label={label} title={label} aria-pressed={tools?.active===objectTool[id]} disabled={!tools} onClick={()=>tools?.open(objectTool[id])}>{eco?<span>{label}</span>:<Art asset={id}/>}<span className={styles.objectLabel}>{label}</span></button>;})}</div>
  </div></div>;
}
