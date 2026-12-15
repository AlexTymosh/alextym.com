"use client";
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type RefObject,type ReactNode} from "react";
import {roomRequest,RoomRequestError} from "../rooms/client";
import type {MediaProvider,MediaView} from "../media/types";
import {musicGain,type AudioPreferences} from "../media/preferences";
import {demoWave} from "../decor/audio";
import {RadioOutput} from "../decor/location-radio";
import {newLibraryId} from "./library-files";
import {LocalAudio} from "./local-audio";
import {MusicControls} from "./MusicControls.ru";
import type {MeterInput} from "./music-meter";
import type {LocalQueueView} from "./queue-local";
import {parsePage,radioProjection,readContinuityHint,readyPageForContinuity,PersonalPlayback,type FileAccess,type Page,type Target,type Port} from "./shared-playback";

export type SharedPlaybackProps={onPlayingState?:(playing:boolean)=>void;target:Target;revision:number;version:string;continuityHint?:unknown;queueEnabled?:boolean;localQueue?:LocalQueueView;importZone?:ReactNode;media?:MediaView;provider?:RefObject<MediaProvider|null>;fileAccess:RefObject<FileAccess|null>;registerInvalidate:(callback:()=>void)=>()=>void;preferences:AudioPreferences;speaking:boolean;open:boolean;updateAudio:(change:Partial<AudioPreferences>)=>void;people:readonly {id:string;nickname:string;self:boolean}[];skinProfile?:{account:string;template:string}};
/** Session resources outlive membership-specific controls, but never an account,
 * meeting, connection or public/private boundary. Personal grants stay scoped. */
export function SharedPlayback(props:SharedPlaybackProps){
 const {target,skinProfile}=props;
 const sessionKey=JSON.stringify([target.slug,target.proof.meeting_id,target.proof.connection_id,target.publisherId,skinProfile?.account??"",target.locationId==="gossip"?target.proof.membership_id:"public"]);
 return <PlaybackSession key={sessionKey} {...props}/>;
}
function PlaybackSession(props:SharedPlaybackProps){
 const ctx=useRef<AudioContext|null>(null),radioNode=useRef<HTMLAudioElement>(null),radio=useRef<RadioOutput|null>(null),issue=useRef<((value:string)=>void)|null>(null);
 const [unlocked,setUnlocked]=useState(false);
 // The session alone owns mutable refs. A scoped child gets capabilities,
 // not writable props; callbacks keep the ownership boundary explicit.
 const getContext=useCallback(()=>ctx.current,[]);
 const getRadio=useCallback(()=>radio.current,[]);
 const getRadioNode=useCallback(()=>radioNode.current,[]);
 const resumeContext=useCallback(async()=>{
  const context=ctx.current??(ctx.current=new AudioContext());
  let running=false;
  try{await context.resume();running=context.state==="running";}catch{/* User can retry unlock. */}
  if(ctx.current===context)setUnlocked(running);
  return running;
 },[]);
 const attachRadio=useCallback((listener:(value:string)=>void)=>{
  const audio=radioNode.current;if(!audio)return ()=>undefined;
  issue.current=listener;
  const emit=(value:string)=>{const current=issue.current;queueMicrotask(()=>{if(current&&issue.current===current)current(value);});};
  const output=radio.current??new RadioOutput(audio,id=>URL.createObjectURL(demoWave(id)),url=>URL.revokeObjectURL(url),()=>emit("unlock"),undefined,code=>emit(`stream:${code}`));radio.current=output;
  return()=>{if(issue.current===listener){issue.current=null;output.park();}};
 },[]);
 useLayoutEffect(()=>()=>{issue.current=null;radio.current?.dispose();radio.current=null;const context=ctx.current;ctx.current=null;if(context)void context.close().catch(()=>undefined);},[]);
 return <><audio ref={radioNode} preload="none" onPlaying={()=>issue.current?.("")} onLoadedMetadata={()=>radio.current?.sync(true)} onError={()=>radio.current?.failed()}/><ScopedPlayback key={props.target.key} {...props} getContext={getContext} getRadioNode={getRadioNode} getRadio={getRadio} attachRadio={attachRadio} resumeContext={resumeContext} unlocked={unlocked}/></>;
}
type SessionAudio={getContext:()=>AudioContext|null;getRadioNode:()=>HTMLAudioElement|null;getRadio:()=>RadioOutput|null;attachRadio:(listener:(value:string)=>void)=>()=>void;resumeContext:()=>Promise<boolean>;unlocked:boolean};
function ScopedPlayback({target,revision,version,continuityHint,queueEnabled,localQueue,importZone,media,provider,fileAccess,registerInvalidate,preferences,speaking,updateAudio,open,people,skinProfile,onPlayingState,getContext,getRadioNode,getRadio,attachRadio,resumeContext,unlocked}:SharedPlaybackProps&SessionAudio){
 const [loaded,setLoaded]=useState<{page:Page;received:number}|null>(null),[error,setError]=useState(""),[floor,setFloor]=useState(0),[reload,setReload]=useState(0),[ownerCheck,setOwnerCheck]=useState(0),[status,setStatus]=useState("");
 const [display,setDisplay]=useState<{page:Page;received:number}|null>(null),[radioIssue,setRadioIssue]=useState(""),[commandProof,setCommandProof]=useState<unknown>(null);
 const previewSupported=useRef(true),extendedQueueSupported=useRef(true),stopActorSupported=useRef(true),interactionsSupported=useRef(true),viewRetryAt=useRef(0);
 const alive=useRef(false),engine=useRef<PersonalPlayback|null>(null);
 const {slug,proof:{meeting_id,connection_id,membership_id}}=target;
 const port=useCallback<Port>((read,body,signal)=>roomRequest(`rooms/${slug}/decor/${read?"local_music_v2_page":"local_music_v2"}`,body,signal),[slug]);
 const refresh=useCallback((next?:number,continuity?:unknown)=>{if(!alive.current)return;if(next!==undefined)setFloor(old=>Math.max(old,next));setCommandProof(continuity??null);setReload(v=>v+1);},[]);
 const minimum=Math.max(revision,floor);
 // No stale playback after a snapshot announces a newer revision. Catalogue
 // version independently fences the list and generation-specific commands.
 const page=loaded&&loaded.page.state.revision>=minimum&&loaded.page.catalogue_version===version?loaded.page:null;
 const confirmedPlaying=page?.state.desired==="playing"&&page.state.readiness==="ready"&&!page.state.recovering;
 useEffect(()=>{onPlayingState?.(confirmedPlaying);return()=>onPlayingState?.(false);},[confirmedPlaying,onPlayingState]);
 useLayoutEffect(()=>{alive.current=true;if(!getRadioNode())return;
  const releaseRadio=attachRadio(value=>{if(alive.current)setRadioIssue(value);});
  const controller=new PersonalPlayback((id,signal)=>fileAccess.current?.(id,signal)??Promise.resolve(null),(ended,failed)=>{const context=getContext();if(!context||context.state!=="running")throw Error("MUSIC_AUDIO_LOCKED");return new LocalAudio(context,ended,failed);},port,newLibraryId,refresh,value=>queueMicrotask(()=>{if(alive.current)setStatus(value);}));engine.current=controller;
  const fence=()=>{controller.invalidateOwner();queueMicrotask(()=>{if(alive.current)setOwnerCheck(v=>v+1);});};const releaseFence=registerInvalidate(fence);
  return()=>{alive.current=false;releaseFence();controller.close();engine.current=null;releaseRadio();};
 },[fileAccess,registerInvalidate,port,refresh,getContext,getRadioNode,attachRadio]);
 useEffect(()=>{const abort=new AbortController();let retryTimer:ReturnType<typeof setTimeout>|undefined;let timer:ReturnType<typeof setTimeout>|undefined;const body={meeting_id,connection_id,membership_id,op:"view"};
  const unsupported=(cause:unknown)=>!abort.signal.aborted&&cause instanceof RoomRequestError&&cause.status===422&&cause.code==="INVALID_REQUEST";
  const readView=async(fields:object)=>{
   if(stopActorSupported.current){try{return await port(true,{...fields,include_stop_actor:true},abort.signal);}catch(cause){if(!unsupported(cause))throw cause;stopActorSupported.current=false;}}
   return port(true,fields,abort.signal);
  };
  const read=async()=>{
   if(queueEnabled&&interactionsSupported.current){try{return await port(true,{...body,include_upcoming:true,include_queue:true,include_queue_scope:true,include_interactions:true,...(stopActorSupported.current?{include_stop_actor:true}:{})},abort.signal);}catch(cause){if(!unsupported(cause))throw cause;interactionsSupported.current=false;}}
   if(queueEnabled&&extendedQueueSupported.current){try{return await readView({...body,include_upcoming:true,include_queue:true,include_queue_scope:true});}catch(cause){if(!unsupported(cause))throw cause;extendedQueueSupported.current=false;}}
   if(previewSupported.current){try{return await readView({...body,include_upcoming:true,...(queueEnabled?{include_queue:true}:{})});}catch(cause){if(!unsupported(cause))throw cause;previewSupported.current=false;}}
   return readView(body);
  };
  let attempts=0;const request=()=>{timer=setTimeout(()=>abort.abort(),15000);void read().then(raw=>{if(abort.signal.aborted)return;const value=parsePage(raw,target,0);if(!value){setLoaded(null);setDisplay(null);setError("Состояние музыки обновляется.");return;}if(value.state.revision<minimum||value.catalogue_version!==version){if(attempts++<3){retryTimer=setTimeout(request,180);return;}setLoaded(null);setError("Состояние музыки обновляется.");return;}const next={page:value,received:performance.now()};setLoaded(old=>old&&old.page.state.revision>value.state.revision?old:next);setDisplay(old=>old&&old.page.state.revision>value.state.revision?old:next);setError("");viewRetryAt.current=0;}).catch(cause=>{if(!abort.signal.aborted){setLoaded(null);if(cause instanceof RoomRequestError&&[401,403,404,409,422].includes(cause.status))setDisplay(null);if(cause instanceof RoomRequestError&&cause.status===429){const wait=Math.max(60,Math.min(600,cause.retryAfterSeconds||60))*1000;viewRetryAt.current=performance.now()+wait;setError("Слишком много команд. Музыка обновится автоматически.");retryTimer=setTimeout(()=>refresh(),wait);}else setError("Не удалось получить состояние музыки.");}}).finally(()=>clearTimeout(timer));};
  const wait=Math.max(0,viewRetryAt.current-performance.now());if(wait>0)retryTimer=setTimeout(request,wait);else request();
  return()=>{abort.abort();clearTimeout(timer);clearTimeout(retryTimer);};
 // The scoped child is keyed by exact membership, not snapshot object identity.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[port,meeting_id,connection_id,membership_id,minimum,version,reload,queueEnabled,refresh]);
 const gain=musicGain(preferences,speaking);
 useLayoutEffect(()=>{getRadio()?.gain(gain);engine.current?.gain(gain,preferences.output);},[gain,preferences.output,getRadio]);
 useEffect(()=>{const node=getRadioNode() as (HTMLAudioElement&{setSinkId?:(id:string)=>Promise<void>})|null;if(node?.setSinkId)void node.setSinkId(preferences.output).catch(()=>undefined);},[preferences.output,getRadioNode]);
 const projectedRadio=useMemo(()=>page?radioProjection(page):null,[page]);
 const source=page?.state.source;const own=source?.kind==="personal"&&source.publisher_id===target.publisherId;
 const audioSource=source??loaded?.page.state.source;
 const audioOwn=audioSource?.kind==="personal"&&audioSource.publisher_id===target.publisherId;
 const pairs=media?.state?.peers??[];const remote=audioSource?.kind==="personal"?pairs.find(p=>p.id===audioSource.publisher_id&&p.track_layout_version===2):undefined;
 const pair=audioOwn?pairs.filter(p=>p.track_layout_version===2).map(p=>`${p.id}:${p.pair}:${media?.connections[p.id]??""}`).sort().join("|"):remote&&!(["failed","disconnected","closed"].includes(media?.connections[remote.id]??""))?remote.pair:"";
 // Reading the live provider token inside the effect also checks the synchronous
 // SDK fence, not merely a cached React media view. No render-time provider calls.
 useLayoutEffect(()=>{const controller=engine.current,mesh=provider?.current,token=mesh?.musicScope?.();if(!controller)return;
  if(!page){const hint=minimum===revision?readContinuityHint(continuityHint,membership_id,revision,version):readContinuityHint(commandProof,membership_id,minimum,version);if(loaded&&!error&&mesh&&token&&hint&&(minimum===revision||loaded.page.state.revision+1===minimum)&&readyPageForContinuity(loaded.page,target,hint)){controller.hold(target,mesh,token,hint,pair);}else controller.suspend();return;}
  if(!loaded||!mesh||!token||source?.kind!=="personal"){controller.suspend();return;}
  getRadio()?.set(null,null);controller.observe({target,page,received:loaded.received,provider:mesh,token,unlocked,pair});
 // The scoped child is keyed by target.key; only the actual proof matters.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[page,loaded,provider,target.key,source,unlocked,pair,ownerCheck,media?.state?.joined,media?.state?.occupied,media?.state?.scope_revision,continuityHint,revision,version,minimum,error,commandProof,getRadio]);
 useLayoutEffect(()=>{getRadio()?.set(target.key,projectedRadio,!loaded&&!error);},[target.key,projectedRadio,loaded,error,getRadio]);
 useEffect(()=>{const timer=setInterval(()=>getRadio()?.sync(),2000);return()=>clearInterval(timer);},[getRadio]);
 const unlock=useCallback(()=>{void resumeContext().then(running=>{if(alive.current)setStatus(running?"":"unlock");},()=>{if(alive.current)setStatus("file_error");});},[resumeContext]);
 useEffect(()=>{if(own&&page?.state.desired==="playing"&&!getContext())queueMicrotask(()=>{if(alive.current)unlock();});},[own,page?.state.desired,unlock,getContext]);
 const selected=media?.selectedMusic,mediaState=media?.state,remoteMusic=media?.remoteMusic;
 // Read live refs when the meter samples, not during render.
 function signal():MeterInput|null {
  const hint=minimum===revision?readContinuityHint(continuityHint,membership_id,revision,version):readContinuityHint(commandProof,membership_id,minimum,version);const retained=loaded&&!error&&hint&&(minimum===revision||loaded.page.state.revision+1===minimum)&&readyPageForContinuity(loaded.page,target,hint)?loaded.page:null;
  const context=getContext(),s=(page??retained)?.state,token=provider?.current?.musicScope?.();
  if(!context||context.state!=="running"||!s||s.desired!=="playing"||s.readiness!=="ready"||s.source.kind!=="personal"||token?.meetingId!==meeting_id||token.locationId!==target.locationId)return null;
  if(s.source.publisher_id===target.publisherId){const track=engine.current?.meterTrack();return track?{context,track}:null;}
  if(!selected||selected.peerId!==s.source.publisher_id||!mediaState?.joined||mediaState.track_layout_max!==2||mediaState.meeting_id!==meeting_id||!mediaState.peers.some(peer=>peer.id===selected.peerId&&peer.pair===selected.pair&&peer.track_layout_version===2)||remoteMusic?.[selected.peerId]!==selected.stream)return null;
  const track=selected.stream.getAudioTracks()[0];return track?{context,track}:null;
 }
 function enable(){setRadioIssue("");getRadio()?.enable();unlock();}
 function userPlay(action:string){enable();if(queueEnabled&&(["queue_select","queue_select_owner"].includes(action)||source?.kind==="personal")&&!mediaState?.joined&&!mediaState?.occupied)provider?.current?.join();}
 const displayPage=display?.page??page,staleCatalogue=!!displayPage&&displayPage.catalogue_version!==version;
 const displayHint=minimum===revision?readContinuityHint(continuityHint,membership_id,revision,version):readContinuityHint(commandProof,membership_id,minimum,version);
 const continuityDisplay=!!(displayPage&&!error&&displayHint&&(minimum===revision||displayPage.state.revision+1===minimum)&&readyPageForContinuity(displayPage,target,displayHint));
 const radioSelected=displayPage?.state.source.kind==="radio";
 const radioMessage=radioSelected&&radioIssue?(radioIssue==="unlock"?"Нажми Play или включи локальный звук.":radioIssue==="stream:2"?"Радио: ошибка сети. Повтори включение.":radioIssue==="stream:3"?"Радио: браузер не декодирует поток.":radioIssue==="stream:4"?"Радио: поток недоступен или формат не поддерживается.":"Радио: поток прерван. Повтори включение."):"";
 const notice=error||radioMessage||(status==="file_error"?"Не удалось открыть локальный файл.":status==="event_error"?"Команда владельца не подтверждена.":status==="unlock"?"Включи локальный звук.":"");
 if(queueEnabled&&skinProfile)return <><div data-shared-music="true"><MusicControls target={target} page={page} displayPage={displayPage} staleCatalogue={staleCatalogue} continuityDisplay={continuityDisplay} queueEnabled port={port} open={open} people={people} refresh={refresh} localQueue={localQueue} importZone={importZone} onUserPlay={userPlay} notice={notice} unlocked={unlocked&&status!=="unlock"&&!(radioSelected&&radioIssue)} unlock={enable} skin={{...skinProfile,volume:preferences.music,muted:preferences.musicMute,setVolume:value=>updateAudio({music:value}),setMuted:value=>updateAudio({musicMute:value}),signal,received:display?.received??loaded?.received??0}}/></div></>;
 return <><div data-shared-music="true">{(!queueEnabled||!unlocked||status==="unlock"||!!radioIssue)&&<button type="button" onClick={enable}>{unlocked?"Возобновить локальный звук":"Включить звук музыки"}</button>}{!queueEnabled&&<button type="button" onClick={()=>refresh()}>Обновить музыку</button>}{!skinProfile&&<><label>Громкость музыки <input type="range" min="0" max="100" value={preferences.music} onChange={e=>updateAudio({music:Number(e.target.value)})}/></label><label><input type="checkbox" checked={preferences.musicMute} onChange={e=>updateAudio({musicMute:e.target.checked})}/>Отключить музыку</label></>}<p role="status">{page?`${({playing:"Играет",paused:"Пауза",stopped:"Остановлено"})[page.state.desired]} · ${({idle:"Ожидание",preparing:"Подготовка",ready:"Готово",recovering:"Восстановление",failed:"Ошибка"})[page.state.readiness]}`:"Ожидаем состояние музыки"}</p>{status==="unlock"&&<p>Для воспроизведения локального файла включи звук.</p>}{status==="file_error"&&<p role="alert">Локальный файл не удалось воспроизвести.</p>}{status==="event_error"&&<p role="alert">Команда владельца не подтверждена.</p>}{error&&<p role="alert">{error}</p>}<MusicControls target={target} page={page} port={port} open={open} people={people} refresh={refresh} localQueue={localQueue} importZone={importZone} onUserPlay={userPlay} skin={skinProfile?{...skinProfile,volume:preferences.music,muted:preferences.musicMute,setVolume:value=>updateAudio({music:value}),setMuted:value=>updateAudio({musicMute:value}),signal,received:loaded?.received??0}:undefined}/></div></>;
}
