"use client";
import {useRef,useState} from "react";
import type {State} from "./shared-playback";
import {canTransport,type TransportAction} from "./music-skins";
import type {StereoLevel} from "./music-meter";
import styles from "./music-skin.module.css";

const paths={
 previous:"M6 5v14M18 5l-10 7 10 7z",next:"M18 5v14M6 5l10 7-10 7z",play:"M8 5l12 7-12 7z",pause:"M9 5v14M15 5v14",stop:"M6 6h12v12H6z",
 shuffle:"M3 6h3c5 0 7 12 12 12h3m-4-4 4 4-4 4M3 18h3c2 0 3-2 5-5m2-3c2-3 3-4 5-4h3m-4-4 4 4-4 4",
 repeat:"M4 11V8a3 3 0 0 1 3-3h13m-4-4 4 4-4 4M20 13v3a3 3 0 0 1-3 3H4m4-4-4 4 4 4",volume:"M3 10h4l5-5v14l-5-5H3zm13-2a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",mute:"M3 10h4l5-5v14l-5-5H3zm13 0 5 5m0-5-5 5",
 music:"M9 18V5l11-2v13M9 18c0 4-7 4-7 0s7-4 7 0m11-2c0 4-7 4-7 0s7-4 7 0",radio:"M3 8h18v12H3zM4 8l14-5M6 12h6m-6 4h6m4 0a2 2 0 1 0 4 0 2 2 0 0 0-4 0"
} as const;
function Glyph({name}:{name:keyof typeof paths}){return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;}
const time=(ms:number)=>`${Math.floor(ms/60000)}:${String(Math.floor(ms/1000)%60).padStart(2,"0")}`;
const repeatLabels={off:"Повтор выключен",all:"Повтор списка",one:"Повтор композиции"} as const;

type Draft={epoch:string;revision:number;position:number};
/** Range changes are local previews; one revision-fenced command on release. */
function Timeline({current,duration,position,busy,onSeek}:{current:State|undefined;duration:number|null;position:number;busy:boolean;onSeek:(ms:number)=>void}){
 const [draft,setDraft]=useState<Draft|null>(null),pending=useRef<Draft|null>(null);
 const enabled=!!current?.can_control&&!busy&&current.readiness!=="recovering"&&current.source.kind!=="none"&&duration!==null&&duration>1;
 const max=Math.max(1,(duration??1)-1),same=(v:Draft|null)=>!!v&&v.epoch===current?.playback_epoch&&v.revision===current?.revision;
 const shown=Math.min(max,Math.max(0,Math.round(same(draft)?draft!.position:position)));
 function cancel(){pending.current=null;setDraft(null);}
 function commit(){const value=pending.current;cancel();if(enabled&&value&&same(value)&&value.position>=0&&value.position<=max)onSeek(value.position);}
 return <div className={styles.modernTimeline}>
  {duration!==null&&duration>0?<><input type="range" min={0} max={max} step={1} value={shown} aria-label="Позиция воспроизведения" aria-valuetext={`${time(shown)} / ${time(duration)}`} disabled={!enabled} onChange={e=>{if(!enabled||!current)return;const next={epoch:current.playback_epoch,revision:current.revision,position:Number(e.currentTarget.value)};pending.current=next;setDraft(next);}} onPointerUp={commit} onPointerCancel={cancel} onKeyUp={e=>{if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End","PageUp","PageDown"].includes(e.key))commit();if(e.key==="Escape")cancel();}} onBlur={commit}/><div><span>{time(shown)}</span><span>{time(duration)}</span></div></>:<div><span>{time(Math.max(0,position))}</span><span>Длительность неизвестна</span></div>}
 </div>;
}
export function ModernMusicPlayer({current,title,artist,duration,position,status,levels,busy,volume,muted,setVolume,setMuted,onAction,onSeek,onShuffle,onRepeat,live}:{current:State|undefined;title:string;artist:string;duration:number|null;position:number;status:string;levels:StereoLevel|null;busy:boolean;volume:number;muted:boolean;setVolume:(v:number)=>void;setMuted:(v:boolean)=>void;onAction:(action:TransportAction)=>void;onSeek:(ms:number)=>void;onShuffle:(enabled:boolean)=>void;onRepeat:(mode:"off"|"one"|"all")=>void;live:boolean}){
 const playing=current?.desired==="playing",personal=current?.source.kind==="personal",blocked=!current?.can_control||busy;
 const main:TransportAction=playing?"pause":"play",repeat=current?.repeat??"off";
 const action=(id:TransportAction,label:string,primary=false)=><button type="button" className={`${styles.playerButton} ${primary?styles.primaryButton:""}`} data-music-action={id} aria-label={label} title={label} disabled={!canTransport(id,current,busy)} onClick={()=>onAction(id)}><Glyph name={id}/></button>;
 return <div className={styles.modernPlayer} data-modern-player="true">
  <div className={styles.modernHeading}><div className={styles.sourceArt}><Glyph name={current?.source.kind==="radio"?"radio":"music"}/></div><div className={styles.nowPlaying}><small>{playing?"Сейчас играет":"Выбранный источник"}</small><strong>{title}</strong>{artist&&<span>{artist}</span>}<span className={styles.playerStatus} data-active={playing&&current?.readiness==="ready"}><i aria-hidden="true"/>{status}</span></div></div>
  <div className={styles.modernMeters} aria-hidden="true">{[0,1].map(i=><div key={i}><span>{i===0?"Л":"П"}</span><i><b style={{width:`${levels?.[i]??0}%`}}/></i></div>)}</div>
  {live?<div className={styles.liveLabel}><i aria-hidden="true"/>Прямой эфир</div>:<Timeline current={current} duration={duration} position={position} busy={busy} onSeek={onSeek}/>}
  <div className={styles.modernTransport}>
   <button type="button" className={styles.playerButton} aria-label="Случайный порядок" title="Случайный порядок" aria-pressed={current?.shuffle??false} disabled={blocked||!personal} onClick={()=>onShuffle(!current?.shuffle)}><Glyph name="shuffle"/></button>
   {action("previous","Предыдущая")}{action(main,playing?"Пауза":"Играть",true)}{action("next","Следующая")}
   <button type="button" className={styles.playerButton} aria-label={repeatLabels[repeat]} title={repeatLabels[repeat]} aria-pressed={repeat!=="off"} disabled={blocked||!personal} onClick={()=>onRepeat(repeat==="off"?"all":repeat==="all"?"one":"off")}><Glyph name="repeat"/>{repeat==="one"&&<sup aria-hidden="true">1</sup>}</button>
  </div>
  <div className={styles.modernVolume}>{action("stop","Стоп")}<button type="button" className={styles.playerButton} aria-label="Отключить музыку" title={muted?"Включить локальный звук":"Отключить локальный звук"} aria-pressed={muted} onClick={()=>setMuted(!muted)}><Glyph name={muted?"mute":"volume"}/></button><input aria-label="Громкость музыки" type="range" min={0} max={100} value={volume} onChange={e=>setVolume(Number(e.target.value))}/><output>{volume}%</output></div>
 </div>;
}
