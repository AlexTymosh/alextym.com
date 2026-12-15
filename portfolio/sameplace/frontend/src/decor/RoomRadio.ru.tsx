"use client";
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type RefObject,type ReactNode} from "react";
import {roomRequest,RoomRequestError,type Room} from "../rooms/client";
import {MusicDrawer} from "./MusicDrawer.ru";
import {command,failure} from "../social/helpers";
import type {Snapshot} from "../social/types";
import {musicGain,type AudioPreferences} from "../media/preferences";
import {demoWave} from "./audio";
import {name,t} from "./labels";
import {RadioOutput,radioPage,radioProof,radioScope,type RadioPage} from "./location-radio";
import type {MusicAction} from "./types";
import styles from "./room-radio.module.css";
import {MusicLibraryPanel} from "../music/MusicLibrary.ru";
import {MusicAudioSettings} from "../music/MusicAudioSettings.ru";
import type {LocalQueueView} from "../music/queue-local";
import {publicationTarget,type PublicationTransport} from "../music/publication-runtime";
import type {MediaState,MediaView,MediaProvider} from "../media/types";
import {acceptsMediaState,readScopeFence} from "../media/scope-fence";
import {SharedPlayback} from "../music/SharedPlayback.ru";
import {sharedTarget,hintVersion,readContinuityHint,registerPlaybackCallback,type FileAccess} from "../music/shared-playback";

const sendPublication:PublicationTransport=(target,read,body,signal)=>roomRequest(`rooms/${target.slug}/decor/${read?"local_music_v2_page":"local_music_v2"}`,body,signal);

export function RoomRadio({room,snapshot,online,open,onClose,preferences,speaking,updateAudio,libraryAccount,mediaState,mediaView,mediaProvider,onPlayingState}:{onPlayingState?:(playing:boolean)=>void;room:Room;snapshot:Snapshot|null;online:boolean;open:boolean;onClose:()=>void;preferences:AudioPreferences;speaking:boolean;updateAudio:(change:Partial<AudioPreferences>)=>void;libraryAccount?:string;mediaState?:MediaState|null;mediaView?:MediaView;mediaProvider?:RefObject<MediaProvider|null>}){
  const scope=online&&snapshot?.room_id===room.id?radioScope(snapshot):null;
  const queueEnabled=snapshot?.shared_music_queue===1;
  const queueScope=queueEnabled&&scope?JSON.stringify([scope.meetingId,scope.locationId]):undefined;
  const target=publicationTarget({slug:room.slug,scope,hint:snapshot?.shared_music,self:snapshot?.people.find(p=>p.self)?.id,media:mediaState,queue:queueEnabled,preserveReady:snapshot?.shared_music_continuity!==undefined});
  const sharedMode=!!(online&&snapshot?.room_id===room.id&&snapshot.shared_music!==undefined);
  const shared=sharedMode?sharedTarget(room.slug,scope,snapshot?.shared_music,snapshot?.people.find(p=>p.self)?.id):null;
  const fileAccess=useRef<FileAccess|null>(null),playbackInvalidate=useRef<(()=>void)|null>(null);
  const registerFileAccess=useCallback((access:FileAccess)=>registerPlaybackCallback(fileAccess,access),[]);
  const registerInvalidate=useCallback((invalidate:()=>void)=>registerPlaybackCallback(playbackInvalidate,invalidate),[]);
  const invalidatePlayback=useCallback(()=>playbackInvalidate.current?.(),[]);
  const fence=readScopeFence(snapshot?.media_scope,snapshot?.meeting_id??"",snapshot?.sequence??-1);
  const autoJoinKey=queueScope&&scope&&mediaProvider&&mediaState&&mediaState.track_layout_max===2&&!mediaState.occupied&&acceptsMediaState(fence,mediaState)?JSON.stringify([scope.meetingId,scope.connectionId,scope.membershipId,scope.locationId]):undefined;
  const sharedPeople=snapshot?.people.filter(p=>p.self||fence?.peers.has(p.id))??[];
  const key=sharedMode?"":scope?.key??"",meetingId=scope?.meetingId??"",locationId=scope?.locationId??"",membershipId=scope?.membershipId??"",connectionId=scope?.connectionId??"",revision=scope?.radioRevision??0;
  const [loaded,setLoaded]=useState<{key:string;page:RadioPage}|null>(null),[error,setError]=useState<{key:string;text:string}|null>(null),[reload,setReload]=useState(0),[busy,setBusy]=useState(""),[enabled,setEnabled]=useState(false);
  // Retain only the last valid state of this membership while a revision refreshes.
  // No old location can render or play during a new membership's pending request.
  const page=key&&loaded?.key===key&&loaded.page.state.revision>=revision?loaded.page:null;
  const legacyPlaying=!!(online&&!sharedMode&&scope&&page?.state.playback==="playing");
  const sharedAvailable=!!shared;
  useEffect(()=>{if(!sharedMode||!sharedAvailable)onPlayingState?.(legacyPlaying);},[sharedMode,sharedAvailable,legacyPlaying,onPlayingState]);
  const fresh=!!page&&page.state.revision>=revision;
  const node=useRef<HTMLAudioElement>(null),output=useRef<RadioOutput|null>(null);
  const active=useRef<AbortController|null>(null),retry=useRef<{key:string;fingerprint:string;id:string}|null>(null);
  useLayoutEffect(()=>{const audio=node.current;if(!audio)return;const player=new RadioOutput(audio,id=>URL.createObjectURL(demoWave(id)),url=>URL.revokeObjectURL(url),()=>setEnabled(false));output.current=player;return()=>{player.dispose();output.current=null;};},[]);
  useLayoutEffect(()=>{output.current?.set(key||null,page);},[key,page]);
  const gain=musicGain(preferences,speaking);
  useLayoutEffect(()=>{output.current?.gain(gain);},[gain]);
  useEffect(()=>{const audio=node.current as (HTMLAudioElement&{setSinkId?:(id:string)=>Promise<void>})|null;if(audio?.setSinkId)void audio.setSinkId(preferences.output).catch(()=>undefined);},[preferences.output]);
  useEffect(()=>{const timer=setInterval(()=>output.current?.sync(),2000);return()=>clearInterval(timer);},[]);
  useLayoutEffect(()=>()=>{active.current?.abort();active.current=null;retry.current=null;},[key]);
  useEffect(()=>{
    if(!key)return;
    const abort=new AbortController(),current={key,meetingId,locationId,membershipId,connectionId,revision:0,radioRevision:revision};
    void roomRequest<unknown>(`rooms/${room.slug}/decor/local_music_page`,radioProof(current),abort.signal).then(raw=>{
      if(abort.signal.aborted)return;
      const value=radioPage(raw,current);
      if(!value){setLoaded(old=>old?.key===key?null:old);setError({key,text:"Радио обновляется. Повтори запрос."});return;}
      setLoaded(old=>old?.key===key&&old.page.state.revision>value.state.revision?old:{key,page:value});setError(null);
    }).catch(cause=>{if(!abort.signal.aborted){setLoaded(old=>old?.key===key?null:old);setError({key,text:failure(cause)});}});
    return()=>abort.abort();
  },[room.slug,key,meetingId,locationId,membershipId,connectionId,revision,reload]);
  async function change(action:Exclude<MusicAction,"inherit">,extra:object={}){
    if(!scope||!page?.can_dj||!fresh||active.current)return;
    const body={...radioProof(scope),revision:page.state.revision,action,...extra};
    const fingerprint=JSON.stringify(body),old=retry.current,id=old?.key===key&&old.fingerprint===fingerprint?old.id:command().request_id;
    retry.current={key,fingerprint,id};
    const abort=new AbortController();active.current=abort;setBusy(key);setError(null);
    const timer=setTimeout(()=>abort.abort(),15000);
    try{
      await roomRequest(`rooms/${room.slug}/decor/local_music`,{...body,request_id:id},abort.signal);
      if(active.current!==abort||abort.signal.aborted)return;
      retry.current=null;setReload(v=>v+1);
    }catch(cause){
      if(active.current!==abort)return;
      if(cause instanceof RoomRequestError&&cause.status>=400&&cause.status<500&&cause.status!==408&&cause.status!==429)retry.current=null;
      if(cause instanceof RoomRequestError&&[403,404,409].includes(cause.status))setLoaded(old=>old?.key===key?null:old);
      setError({key,text:abort.signal.aborted?"Ответ не получен. Обнови радио.":failure(cause)});setReload(v=>v+1);
    }finally{clearTimeout(timer);if(active.current===abort){active.current=null;setBusy("");}}
  }
  const source=page?.sources[page.state.source_id];
  const waiting=busy===key||!fresh;
  const continuity=shared?readContinuityHint(snapshot?.shared_music_continuity,shared.proof.membership_id,revision,hintVersion(snapshot?.shared_music)):null;
  const drawer=(settings?:ReactNode,importZone?:ReactNode,local?:LocalQueueView)=><MusicDrawer open={open} onClose={onClose} title={sharedMode?"Музыка":"Радио локации"} scopeKey={JSON.stringify([libraryAccount,shared?.key??key])} settings={settings} winamp={queueEnabled&&!!shared&&!!libraryAccount} skinProfile={libraryAccount?{account:libraryAccount,template:room.interior}:undefined} soundSettings={<MusicAudioSettings preferences={preferences} update={updateAudio}/>}>
    {sharedMode?(shared?<SharedPlayback key={shared.key} onPlayingState={onPlayingState} target={shared} revision={revision} version={hintVersion(snapshot?.shared_music)} continuityHint={snapshot?.shared_music_continuity} queueEnabled={queueEnabled} localQueue={local} importZone={queueEnabled?importZone:undefined} media={mediaView} provider={mediaProvider} fileAccess={fileAccess} registerInvalidate={registerInvalidate} preferences={preferences} speaking={speaking} open={open} people={sharedPeople} updateAudio={updateAudio} skinProfile={libraryAccount?{account:libraryAccount,template:room.interior}:undefined}/>:<p>Ожидаем подтверждения музыкального доступа.</p>):!scope?<p>Ожидаем подтверждения локации.</p>:<><p>{locationId==="lounge"?"Гостиная":locationId==="gossip"?"Уединение":"Игровая комната"} · {page?`${page.sources[page.state.source_id]?.name??name(page.state.source_id)} · ${name(page.state.playback)}`:"Загрузка…"}</p>
    {error?.key===key&&<p role="alert">{error.text}</p>}
    <button type="button" onClick={()=>setReload(v=>v+1)}>Обновить</button>
    {!enabled&&<button type="button" disabled={!page} onClick={()=>{setEnabled(true);output.current?.enable();}}>{t("decor.enable_audio")}</button>}
    <label>{t("decor.volume")} <input type="range" min="0" max="100" value={preferences.music} onChange={e=>updateAudio({music:Number(e.target.value)})}/></label>
    <label><input type="checkbox" checked={preferences.musicMute} onChange={e=>updateAudio({musicMute:e.target.checked})}/>{t("decor.mute")}</label>
    {page?.can_dj&&<div className={styles.controls}><label>{t("decor.source")}<select disabled={waiting} value={page.state.source_id} onChange={e=>void change("select",{source_id:e.target.value})}>{Object.values(page.sources).map(s=><option key={s.id} value={s.id} disabled={!s.available}>{s.name??name(s.id)}{s.available?"":" — недоступно"}</option>)}</select></label><div className={styles.actions}>{(["play","pause","stop"] as const).map(action=><button type="button" key={action} disabled={waiting||action==="play"&&!source?.available} onClick={()=>void change(action)}>{name(action)}</button>)}{source?.mode==="recorded"&&<button type="button" disabled={waiting} onClick={()=>void change("seek",{position_ms:0})}>{t("decor.rewind")}</button>}</div></div>}
    <small>Источник общий только для участников этой локации. Громкость и отключение звука — личные.</small></>}
    {!queueEnabled||!shared?importZone:null}
  </MusicDrawer>;
  return <><audio ref={node} preload="none" onLoadedMetadata={()=>output.current?.sync(true)} onError={()=>output.current?.failed()}/>{libraryAccount?<MusicLibraryPanel key={libraryAccount} account={libraryAccount} queueScope={queueScope} autoJoinKey={autoJoinKey} joinMedia={()=>{if(!mediaState?.joined&&!mediaState?.occupied)mediaProvider?.current?.join();}} activePlaylist={continuity?.own_playlist_id} publication={{target,send:sendPublication}} registerPlaybackAccess={registerFileAccess} invalidatePlayback={invalidatePlayback} renderLayout={drawer}/>:drawer()}</>;
}
