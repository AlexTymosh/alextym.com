"use client";
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {SKINS,HARDWARE,areaStyle,textureStyle,canTransport,readSkin,writeSkin,isSkin,type SkinId,type TransportAction} from "./music-skins";
import {MusicMeter,type MeterInput,type StereoLevel} from "./music-meter";
import type {State} from "./shared-playback";
import {ModernMusicPlayer} from "./ModernMusicPlayer.ru";
import {MusicPopover} from "./MusicPopover.ru";
import styles from "./music-skin.module.css";

export type SkinContext={account:string;template:string;volume:number;muted:boolean;setVolume:(value:number)=>void;setMuted:(value:boolean)=>void;signal:()=>MeterInput|null;received:number};
const titles:Record<SkinId,string>={universal:"SamePlace Classic", "vesna-212s4":"Весна М-212С-4", "vega-122s":"Вега МП-122С + 50У-122С"};
const commands:Record<TransportAction,string>={play:"Играть",pause:"Пауза",stop:"Стоп",previous:"Предыдущая композиция",next:"Следующая композиция"};
const storage=()=>{try{return typeof window==="undefined"?null:window.localStorage;}catch{return null;}};
const format=(ms:number)=>`${Math.floor(ms/60000)}:${String(Math.floor(ms/1000)%60).padStart(2,"0")}`;
const stateText=(state:State|undefined)=>!state?"Ожидаем состояние":state.readiness==="recovering"?"Восстановление":state.readiness==="preparing"?"Подготовка":state.readiness==="failed"?"Источник недоступен":state.desired==="playing"?"Воспроизведение":state.desired==="paused"?"Пауза":"Остановлено";
/** One mounted transport, interchangeable artwork. Skin changes only update local presentation state. */
export function MusicSkinSurface({context,current,title,artist,duration,busy,open,onAction,onSeek,onShuffle,onRepeat,live,legacyExtras,seekFallback,children,selectedSkin,hideAppearance,renderTimeline,canPlay,onFindCurrent}:{onFindCurrent?:()=>void;renderTimeline?:(position:number)=>ReactNode;canPlay?:boolean;selectedSkin?:SkinId;hideAppearance?:boolean;context:SkinContext;current:State|undefined;title:string;artist:string;duration:number|null;busy:boolean;open:boolean;onAction:(action:TransportAction)=>void;onSeek:(ms:number)=>void;onShuffle:(enabled:boolean)=>void;onRepeat:(mode:"off"|"one"|"all")=>void;live:boolean;legacyExtras:ReactNode;seekFallback:ReactNode;children:ReactNode}){
 const [storedSkin,setSkin]=useState(()=>readSkin(storage(),context.account,context.template));
 const skin=selectedSkin??storedSkin;
 const [sample,setSample]=useState<{epoch:string;levels:StereoLevel|null;now:number}|null>(null);
 const epoch=current?.playback_epoch??"",active=current?.desired==="playing"&&current.readiness==="ready",personal=current?.source.kind==="personal";
 const signalRef=useRef(context.signal);
 useLayoutEffect(()=>{signalRef.current=context.signal;},[context.signal]);
 useEffect(()=>{
  if(!open||!active||!epoch)return;
  const meter=new MusicMeter();let alive=true;
  const tick=()=>{if(alive)setSample({epoch,levels:personal?meter.sample(signalRef.current()):null,now:performance.now()});};
  const timer=setInterval(tick,180);queueMicrotask(tick);
  return()=>{alive=false;clearInterval(timer);meter.close();};
 },[open,active,epoch,personal]);
 const levels=open&&active&&sample?.epoch===epoch?sample.levels:null;
 const elapsed=open&&active&&sample?.epoch===epoch?(personal||duration!==null?Math.max(0,sample.now-context.received):0):0;
 const position=Math.min(duration??3600000,Math.max(0,(current?.position_ms??0)+elapsed));
 const hardware=skin==="universal"?null:HARDWARE[skin];
 const choose=(value:string)=>{if(isSkin(value)){setSkin(value);writeSkin(storage(),context.account,context.template,value);}};
 const meterLabel=levels?`Сигнал источника: Л ${levels[0]}%, П ${levels[1]}%`:"Уровень сигнала недоступен";
 return <section className={styles.skin} data-music-skin={skin} aria-label="Оформление музыки">
  {!hideAppearance&&<MusicPopover label="Оформление проигрывателя" enabled={open} scopeKey={JSON.stringify([context.account,context.template])} className={styles.skinSettings} panelClassName={styles.appearancePanel} buttonClassName={styles.appearanceButton} trigger={<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16M8 4v6m8-1v6m-6-1v6"/></svg>}><label>Оформление <select aria-label="Оформление музыки" value={skin} onChange={event=>choose(event.target.value)}>{SKINS.map(id=><option key={id} value={id}>{titles[id]}</option>)}</select></label></MusicPopover>}
  {hardware?<div className={styles.hardware} style={{aspectRatio:`${hardware.width}/${hardware.height}`,backgroundImage:`url('${hardware.asset}')`}} data-music-artwork={skin}>
   <span className={styles.srOnly}>{titles[skin]} — интерактивная лицевая панель</span>
   {hardware.hotspots.map((item,i)=><button key={`${item.action}:${i}`} type="button" className={styles.hotspot} style={areaStyle(item,hardware)} aria-label={`Магнитофон: ${commands[item.action]}${i>=5?" (дубль)":""}`} title={commands[item.action]} disabled={item.action==="play"&&canPlay!==undefined?busy||!current?.can_control||!canPlay:!canTransport(item.action,current,busy)} data-active={item.action==="play"&&current?.desired==="playing"||item.action==="pause"&&current?.desired==="paused"||item.action==="stop"&&current?.desired==="stopped"} onClick={()=>onAction(item.action)}/>)}
   <label className={styles.knob} style={areaStyle(hardware.volume,hardware)} title="Личная громкость"><span aria-hidden="true" className={styles.knobPointer} style={{...textureStyle(hardware.volume,hardware),transform:`rotate(${context.volume*2.7-135-hardware.volumeAngle}deg)`}}/><input aria-label="Громкость на магнитофоне" type="range" min="0" max="100" value={context.volume} onChange={event=>context.setVolume(Number(event.target.value))}/></label>
   {hardware.meters.map((a,i)=><div key={i} className={skin==="vesna-212s4"?styles.analog:styles.led} style={areaStyle(a,hardware)} aria-hidden="true">{skin==="vesna-212s4"?<i style={{transform:`rotate(${(levels?.[i]??0)*0.94-43}deg)`}}/>:<i style={{width:`${levels?.[i]??0}%`}}/>}</div>)}
   {hardware.reels.map((a,i)=><span key={i} className={`${styles.reel} ${active&&personal?styles.spinning:""}`} style={{...areaStyle(a,hardware),...textureStyle(a,hardware)}} aria-hidden="true"/>)}
   {hardware.counter&&<span aria-hidden="true" className={styles.counter} style={areaStyle(hardware.counter,hardware)}>{String(Math.floor(position/1000)%1000).padStart(3,"0")}</span>}
  </div>:<ModernMusicPlayer current={current} title={title} artist={artist} duration={duration} position={position} status={stateText(current)} levels={levels} busy={busy} volume={context.volume} muted={context.muted} setVolume={context.setVolume} setMuted={context.setMuted} onAction={onAction} onSeek={onSeek} onShuffle={onShuffle} onRepeat={onRepeat} live={live}/>}
  {hardware&&<div className={styles.caption} data-winamp-caption={!!renderTimeline}><strong title={title} onDoubleClick={onFindCurrent}>{title}</strong>{renderTimeline?<><span title={artist}>{!live&&artist?artist:"\u00a0"}</span><span>{active?"":`${stateText(current)} · `}{live?"LIVE":format(position)}</span></>:<>{artist&&!live&&<span>{artist}</span>}<span>{stateText(current)} · {format(position)}</span></>}</div>}
  <small className={hardware?styles.meterLabel:styles.srOnly}>{meterLabel}</small>
  {hardware?<>{renderTimeline?.(position)}<div className={styles.transport}>{children}</div>
  <div className={styles.audio}><label>Громкость музыки <input aria-label="Громкость музыки" type="range" min="0" max="100" value={context.volume} onChange={event=>context.setVolume(Number(event.target.value))}/><output>{context.volume}%</output></label><label><input type="checkbox" checked={context.muted} onChange={event=>context.setMuted(event.target.checked)}/>Отключить музыку</label></div>{legacyExtras}</>:personal&&duration===null?seekFallback:null}
 </section>;
}
