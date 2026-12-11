"use client";
import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from "react";
import {createTranslator} from "../i18n/messages";
import type {MediaProvider,MediaView} from "./types";
import {musicGain,type AudioPreferences} from "./preferences";
import type {Person} from "../social/types";
import styles from "./media.module.css";
import { BackgroundEffects } from "./BackgroundEffects";
import {ChromaVideo,useVideoFormat} from "./ChromaVideo";
import { Fps } from "./Fps";
import { RoomIcon } from "../social/RoomIcon";
const t=createTranslator("ru");

export function VideoTile({stream,diagnostics,fit="contain"}:{stream:MediaStream;diagnostics?:MediaView;fit?:"contain"|"cover"}){
  const ref=useRef<HTMLVideoElement>(null);
  const format=useVideoFormat(stream);
  useEffect(()=>{const node=ref.current;if(!node)return;node.srcObject=stream;return()=>{node.srcObject=null;};},[stream,format]);
  const video=<video className={styles.video} style={fit==="cover"?{objectFit:"cover",objectPosition:"center bottom"}:undefined} data-unmirrored="true" ref={ref} autoPlay playsInline muted aria-label={t("media.video")}/>;
  return <div className={styles.videoWithStats} data-scene-video={fit==="cover"||undefined}>{format==="chroma"?<ChromaVideo stream={stream} fit={fit}/>:video}{format==="fallback"&&<small className={styles.cutoutWarning}>{t("gazebo.cutout_unavailable")}</small>}{diagnostics&&<Fps view={diagnostics}/>}</div>;
}
function Voice({stream,volume,muted,output,onBlocked}:{stream:MediaStream;volume:number;muted:boolean;output:string;onBlocked:()=>void}){
  const ref=useRef<HTMLAudioElement>(null);
  useEffect(()=>{const node=ref.current;if(!node)return;node.srcObject=stream;void node.play().catch(onBlocked);return()=>{node.pause();node.srcObject=null;};},[stream,onBlocked]);
  useEffect(()=>{const node=ref.current;if(node){node.volume=volume/100;node.muted=muted;}},[volume,muted]);
  useEffect(()=>{const node=ref.current as (HTMLAudioElement&{setSinkId?:(id:string)=>Promise<void>})|null;if(node?.setSinkId)void node.setSinkId(output).catch(()=>undefined);},[output]);
  return <audio ref={ref} autoPlay muted={muted}/>;
}
type Props={provider:RefObject<MediaProvider|null>;view:MediaView;audio:AudioPreferences;updateAudio:(change:Partial<AudioPreferences>)=>void;people:Person[];canModerate:boolean;canChannel:boolean};
export function TrackButtons({provider,view,audio}:{provider:RefObject<MediaProvider|null>;view:MediaView;audio:AudioPreferences}){
  return <div className={styles.trackButtons} data-media-track-buttons="true">{(["audio","video"] as const).map(kind=>{const mic=kind==="audio",on=mic?view.microphone:view.camera;const text=t(mic?(on?"media.mic_off":"media.mic_on"):(on?"media.cam_off":"media.cam_on"));return <button key={kind} type="button" className={styles.trackSwitch} aria-pressed={on} disabled={!view.state?.joined||(mic&&view.state.muted)} title={text} aria-label={text} onClick={()=>void provider.current?.toggle(kind,mic?audio.microphone:audio.camera)}><RoomIcon name={mic?"mic":"camera"} off={!on}/><span className={styles.switchTrack} data-media-switch-track="true" aria-hidden="true"><i/></span></button>;})}</div>;
}
/** Mount at most one explicitly selected remote music output. The provider
 * disables revoked receiver tracks synchronously, before React commits. */
function MusicSink({stream,gain,output,onBlocked}:{stream:MediaStream;gain:number;output:string;onBlocked:()=>void}){
  const ref=useRef<HTMLAudioElement>(null);
  useLayoutEffect(()=>{const node=ref.current;if(node){node.volume=gain;node.muted=gain===0;}},[gain,stream]);
  useLayoutEffect(()=>{const node=ref.current;if(!node)return;let active=true;node.srcObject=stream;void node.play().catch(()=>{if(active)onBlocked();});return()=>{active=false;node.pause();node.srcObject=null;};},[stream,onBlocked]);
  useEffect(()=>{const node=ref.current as (HTMLAudioElement&{setSinkId?:(id:string)=>Promise<void>})|null;if(node?.setSinkId)void node.setSinkId(output).catch(()=>undefined);},[output]);
  return <audio ref={ref} autoPlay data-media-music-output="true" muted={gain===0}/>;
}
export function RemoteAudio({view,audio,retryRef,onBlocked}:{view:MediaView;audio:AudioPreferences;retryRef:RefObject<(()=>void)|null>;onBlocked:()=>void}){
  const sinks=useRef<HTMLDivElement>(null);
  useEffect(()=>{retryRef.current=()=>{for(const node of Array.from(sinks.current?.querySelectorAll("audio")??[]))void node.play().catch(onBlocked);};return()=>{retryRef.current=null;};},[retryRef,onBlocked]);
  const selected=view.selectedMusic;
  const music=selected&&view.state?.joined&&view.state.track_layout_max===2&&view.state.peers.some(peer=>peer.id===selected.peerId&&peer.pair===selected.pair&&peer.track_layout_version===2)&&view.remoteMusic?.[selected.peerId]===selected.stream?selected:null;
  return <div ref={sinks} hidden>{view.state?.peers.map(peer=>view.remote[peer.id]&&<Voice key={peer.pair} stream={view.remote[peer.id]} volume={audio.voices} muted={audio.masterMute||peer.muted||!peer.microphone} output={audio.output} onBlocked={onBlocked}/>)}{music&&<MusicSink key={`music:${music.pair}`} stream={music.stream} gain={musicGain(audio,view.speaking)} output={audio.output} onBlocked={onBlocked}/>}</div>;
}
export function MediaPanel({provider,view,audio,blocked=false,retrySound=()=>undefined}:Pick<Props,"provider"|"view"|"audio"> & {blocked?:boolean;retrySound?:()=>void}){
  const state=view.state;
  // Keep the audio sinks mounted independently of visible video tiles.
  return <section className={styles.compactMedia} data-media-compact="true" aria-label={t("media.title")}>
    {!state?<small role="status">{t("media.disabled")}</small>:<>{!state.joined&&<small role="status" className={styles.mediaStatus}>{state.occupied?t("media.tab"):t("media.ready")}</small>}<div className={styles.controls}>
    {!state.joined&&<button type="button" disabled={state.occupied} title={t("media.join")} aria-label={t("media.join")} onClick={()=>provider.current?.join()}><RoomIcon name="join" off/></button>}
    {state.joined&&<TrackButtons provider={provider} view={view} audio={audio}/>}
    {blocked&&<button type="button" onClick={retrySound} title={t("media.sound_retry")} aria-label={t("media.sound_retry")}><RoomIcon name="audio"/></button>}</div>{state.muted&&<small role="alert">{t("media.muted")}</small>}

    {view.allowOriginalFallback&&<button type="button" onClick={()=>void provider.current?.useOriginalOnce?.(audio.camera)}>{t("gazebo.reveal_once")}</button>}{view.status&&<p role="status">{t("media.problem")} ({view.status})</p>}
    </>}
  </section>;
}

export type ModerateMic=(target:string,muted:boolean)=>void;
export function AvatarSoundControl({audio,updateAudio}:{audio:AudioPreferences;updateAudio:(change:Partial<AudioPreferences>)=>void}){
  const label=t(audio.masterMute?"media.master_unmute":"media.master_mute");
  return <button type="button" className={styles.avatarAudio} data-avatar-audio="sound" aria-label={label} title={label} aria-pressed={audio.masterMute} onClick={()=>updateAudio({masterMute:!audio.masterMute})}><RoomIcon name="audio" off={audio.masterMute}/></button>;
}
export function AvatarMicControl({person,view,onModerate}:{person?:Person;view?:MediaView;onModerate?:ModerateMic}){
  const peer=person&&!person.self&&view?.state?.joined?view.state.peers.find(p=>p.id===person.id):undefined;
  if(!person||!peer||!onModerate)return null;
  const label=`${t(peer.microphone?"media.moderate_mic":"media.mic_already_off")}: ${person.nickname}`;
  return <button type="button" className={styles.avatarAudio} data-avatar-audio="moderate" title={label} aria-label={label} aria-pressed={!peer.microphone} disabled={!peer.microphone||peer.muted} onClick={()=>onModerate(peer.id,true)}><RoomIcon name="mic" off={!peer.microphone}/></button>;
}

export function MediaSettings({provider,view,audio,updateAudio,people,canChannel,diagnostics,showFps=false,onShowFps}:Props & {diagnostics:boolean;showFps?:boolean;onShowFps?:(value:boolean)=>void}){
  const [devices,setDevices]=useState<MediaDeviceInfo[]>([]);
  const state=view.state;
  async function refreshDevices(){try{setDevices(await navigator.mediaDevices.enumerateDevices());}catch{setDevices([]);}}
  useEffect(()=>{let active=true;const refresh=()=>{void navigator.mediaDevices?.enumerateDevices().then(items=>{if(active)setDevices(items);}).catch(()=>undefined);};refresh();navigator.mediaDevices?.addEventListener("devicechange",refresh);return()=>{active=false;navigator.mediaDevices?.removeEventListener("devicechange",refresh);};},[]);
  return <section className={styles.panel} aria-label={t(diagnostics?"media.diagnostics":"media.settings")}>
    {<section className={styles.settings}><h3><RoomIcon name="camera"/> {t("media.settings")}</h3><BackgroundEffects provider={provider} view={view}/>{state&&canChannel&&<button type="button" className={styles.channelButton} title={t("ui.secret_hint")} aria-label={`${t("media.channel")}: ${t(state.mode==="room"?"media.room":"media.location")}`} onClick={()=>provider.current?.mode(state.mode==="room"?"location":"room")}><RoomIcon name={state.mode==="room"?"room":"locations"}/><span>{t(state.mode==="room"?"media.room":"media.location")}</span></button>}
      <label><RoomIcon name="audio"/> {t("media.voices")} <input type="range" min="0" max="100" value={audio.voices} onChange={e=>updateAudio({voices:Number(e.target.value)})}/></label>
      <label><RoomIcon name="music"/> {t("decor.volume")} <input type="range" min="0" max="100" value={audio.music} onChange={e=>updateAudio({music:Number(e.target.value)})}/></label>
      <label><input type="checkbox" checked={audio.duck} onChange={e=>updateAudio({duck:e.target.checked})}/>{t("media.duck")}</label>
      <button type="button" onClick={()=>void refreshDevices()}><RoomIcon name="retry"/> {t("media.devices")}</button>
      {(["microphone","camera"] as const).map(kind=><label key={kind}><RoomIcon name={kind==="microphone"?"mic":"camera"}/> {t(kind==="microphone"?"media.microphone":"media.camera")}<select disabled={kind==="microphone"?view.microphone:view.camera} value={audio[kind]} onChange={e=>updateAudio({[kind]:e.target.value})}><option value="">{t("media.default_device")}</option>{audio[kind]&&!devices.some(d=>d.deviceId===audio[kind])&&<option value={audio[kind]}>{t("media.saved_device")}</option>}{devices.filter(d=>d.kind===(kind==="microphone"?"audioinput":"videoinput")&&d.deviceId).map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||`${t("media.device")} ${i+1}`}</option>)}</select></label>)}
      {devices.some(d=>d.kind==="audiooutput"&&d.deviceId)&&<label>{t("media.output")}<select value={audio.output} onChange={e=>updateAudio({output:e.target.value})}><option value="">{t("media.default_device")}</option>{devices.filter(d=>d.kind==="audiooutput"&&d.deviceId).map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||`${t("media.device")} ${i+1}`}</option>)}</select></label>}
      <small>{t("ui.device_switch_note")}</small><small>{t("media.echo_note")}</small>
    </section>}
    {<section className={styles.settings}><h3><RoomIcon name="diagnostics"/> {t("media.diagnostics")}</h3>{onShowFps&&<button type="button" role="switch" aria-checked={showFps} className={styles.entrySwitch} onClick={()=>onShowFps(!showFps)}><span>{t("modern.fps")}</span><i className={styles.switchTrack}><i/></i></button>}{!showFps&&<Fps view={view} compact/>}<p>RTT: {view.stats.rttMs??"—"} ms · {t("media.loss")}: {view.stats.loss} · {view.stats.inboundKbps} kbps</p>{state?.peers.map(peer=><div className={styles.controls} key={peer.id}><span>{people.find(p=>p.id===peer.id)?.nickname||t("media.participant")}: {view.connections[peer.id]||"—"}</span></div>)}</section>}
  </section>;
}
