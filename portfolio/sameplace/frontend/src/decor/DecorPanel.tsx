"use client";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {roomRequest,sharedRoomRead,RoomRequestError,type Room,type RoomPerson} from "../rooms/client";
import {ParticipantLayout} from "../social/ParticipantLayout";
import type {Snapshot} from "../social/types";
import {sceneAppearance,normalizeAppearance,type Appearance} from "./appearance";
import {Ambience} from "./Ambience";
import {MusicPlayer} from "./MusicPlayer";
import {TemplatePreview} from "./TemplateStage";
import type {GazeboTool} from "./templates/gazebo-v19/layout";
import type {MediaView} from "../media/types";
import type {AudioPreferences} from "../media/preferences";
import {name,t} from "./labels";
import type {DecorView,MusicAction,Scope} from "./types";
import styles from "./decor.module.css";
import sceneStyles from "./scene/scene.module.css";
import experienceStyles from "../experience/experience.module.css";
import {LocalBackdrop,roomBackdrop,templateBackdrop} from "../experience/Backdrop";

export function DecorPanel({uid,eco,objects,quality,room,snapshot,presentationSnapshot=snapshot,online,onDenied,media,audio,updateAudio,tool,onCloseTool,drawer,selfControls,profiles,scale,exit,overlay,onTableColor,showFps=false,onGossipDecor,selfAvatarControl,moderateMic,onOpenObject,sharedRadio=false,sharedTools=false}:{sharedTools?:boolean;sharedRadio?:boolean;onOpenObject?:(tool:GazeboTool)=>void;selfAvatarControl?:ReactNode;moderateMic?:import("../media/MediaPanel").ModerateMic;onGossipDecor?:(view:DecorView|null)=>void;showFps?:boolean;onTableColor?:(color:string|null)=>void;uid:string;eco:boolean;objects?:ReactNode;quality?:ReactNode;overlay?:ReactNode;exit?:ReactNode;room:Room;profiles:RoomPerson[];scale:number;snapshot:Snapshot|null;presentationSnapshot?:Snapshot|null;online:boolean;onDenied:()=>void;media:MediaView;audio:AudioPreferences;updateAudio:(change:Partial<AudioPreferences>)=>void;tool:string;onCloseTool:()=>void;drawer?:ReactNode;selfControls?:ReactNode}){
  const [view,setView]=useState<DecorView|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[refresh,setRefresh]=useState(0),[hide]=useState(false);
  const revision=snapshot?.room_revision,meeting=snapshot?.meeting_id,location=snapshot?.people.find(p=>p.self)?.location==="table"?"table":"lounge";
  const denied=useRef(onDenied);useEffect(()=>{denied.current=onDenied;},[onDenied]);
  const serial=useRef({value:0}),active=useRef(true);useEffect(()=>{const generation=serial.current;active.current=true;return()=>{active.current=false;generation.value++;};},[]);
  function showError(cause:unknown){if(cause instanceof RoomRequestError){if(cause.status===404||(cause.status===403&&cause.code==="ROOM_NOT_FOUND")){setView(null);denied.current();return;}if(["SCENE_CONFLICT","MUSIC_CONFLICT","SOURCE_UNAVAILABLE","TEMPLATE_LIMIT"].includes(cause.code)){setError(name(cause.code));return;}}setError(t("decor.error"));}
  const errorRef=useRef(showError);useEffect(()=>{errorRef.current=showError;});
  const seenMeeting=useRef(false);useEffect(()=>{if(!online&&seenMeeting.current)return;if(meeting&&online)seenMeeting.current=true;const abort=new AbortController(),token=++serial.current.value;void sharedRoomRead<DecorView>(`rooms/${room.slug}/decor`,[uid,room.id,room.version,revision,meeting,refresh,online],abort.signal).then(data=>{if(!abort.signal.aborted&&token===serial.current.value&&data.id===room.id){setView(data);setError("");}},cause=>{if(!abort.signal.aborted&&token===serial.current.value){if(cause instanceof RoomRequestError&&cause.status===403&&cause.code==="ACCESS_DENIED"){setView(null);denied.current();}else errorRef.current(cause);}});return()=>abort.abort();},[uid,room.slug,room.id,room.version,revision,meeting,refresh,online]);
  async function send(action:string,payload:object){if(busy)return false;setBusy(true);setError("");const token=++serial.current.value;try{const data=await roomRequest<DecorView>(`rooms/${room.slug}/decor/${action}`,{request_id:crypto.randomUUID(),...payload});if(active.current&&data.id===room.id){if(token===serial.current.value)setView(data);else setRefresh(v=>v+1);}return true;}catch(cause){if(active.current){showError(cause);if(cause instanceof RoomRequestError&&cause.status===409)setRefresh(v=>v+1);}return false;}finally{if(active.current)setBusy(false);}}
  function music(scope:Scope,action:MusicAction,extra:object={}){if(view)void send("music",{scope,action,revision:view.music_versions[scope]??0,...extra});}
  useEffect(()=>{onGossipDecor?.(view);},[onGossipDecor,view]);
  const presentationLocation=presentationSnapshot?.people.find(p=>p.self)?.location==="table"?"table":"lounge";
  const scene=view?.scenes[presentationLocation].scene;
  const memoryWall=scene?.layout==="memory_wall_v11"&&presentationLocation==="lounge"&&!!onOpenObject;
  const gazebo=room.interior==="gazebo_v19"&&scene?.layout==="gazebo_v19"&&presentationLocation==="lounge"&&!!onOpenObject&&room.capacity<=6&&(presentationSnapshot?.people.filter(p=>p.location===presentationLocation).length??0)<=6;
  const scenic=memoryWall||gazebo;
  const tableColor=view?.id===room.id&&view.scenes.table.scene.background_color?sceneAppearance(view.scenes.table.scene).color:null;
  useEffect(()=>{onTableColor?.(tableColor);},[onTableColor,tableColor]);
  const [personal,setPersonal]=useState<Appearance|null>(null);
  const preferenceKey=`sameplace.appearance.${room.id}`;
  useEffect(()=>{let saved:Appearance|null=null;try{const raw=localStorage.getItem(preferenceKey);if(raw)saved=normalizeAppearance(JSON.parse(raw));}catch{/* storage optional */}queueMicrotask(()=>setPersonal(saved));},[preferenceKey]);
  const appearance=personal??sceneAppearance(scene);
  const [drawerWide,setDrawerWide]=useState(false);
  return <div className={`${styles.workspace} ${!sharedTools&&tool&&tool!=="music"?styles.withDrawer:""} ${drawerWide?styles.wideDrawer:""}`}>
    <section className={`${styles.stage} ${eco?experienceStyles.eco:""}`} aria-label={t("retro.interior_preview")}>{exit&&<div className={`${styles.stageToolbar} ${gazebo?sceneStyles.toolbar:memoryWall?styles.memoryWallToolbar:""}`}>{exit}</div>}{!scenic&&objects}{quality}
      {scene?<><div className={`${styles.previewViewport} ${scenic?styles.memoryWallViewport:""} ${gazebo?styles.gazeboViewport:""}`}>{overlay}<div style={{width:"100%",zoom:gazebo?1:scale/100}}>{presentationSnapshot?<ParticipantLayout sceneScale={gazebo?scale:100} gazeboTools={gazebo&&onOpenObject?{active:tool,open:onOpenObject}:undefined} memoryTools={memoryWall&&onOpenObject?{active:tool,open:onOpenObject}:undefined} memoryEco={eco} selfAvatarControl={selfAvatarControl} moderateMic={moderateMic} showFps={showFps} capacity={room.capacity} profiles={profiles} selfControls={selfControls} media={media} people={presentationSnapshot.people.filter(p=>p.location===presentationLocation)} surface={scene.surface} layout={scene.layout??"table"} appearance={appearance} backdrop={scenic?undefined:<><Ambience scene={scene} hide={hide||eco}/><LocalBackdrop assetKey={roomBackdrop(uid,room.id)} fallbackKey={templateBackdrop(uid,room.interior)} eco={hide||eco}/></>}/>:scenic?<TemplatePreview scene={scene} capacity={room.capacity}/>:<div className={styles.emptyAppearance} style={{backgroundColor:appearance.color}}><div style={{opacity:appearance.opacity/100}}><Ambience scene={scene} hide={hide||eco}/></div></div>}</div></div></>:<><p role="status">{t("decor.loading")}</p>{snapshot&&<ParticipantLayout selfAvatarControl={selfAvatarControl} moderateMic={moderateMic} showFps={showFps} profiles={profiles} selfControls={selfControls} people={snapshot.people} media={media}/>}</>}
      {error&&<p role="alert">{error}</p>}
    </section>
    {!sharedTools&&<aside className={`${styles.inspector} ${tool==="music"?experienceStyles.musicOverlay:""} ${tool==="chat"||tool==="assistant"?styles.conversationDrawer:""}`} hidden={!tool} aria-label={t("retro.tools")}><button type="button" className={styles.drawerClose} onClick={onCloseTool} aria-label={t("company.close")}>×</button><button type="button" className={styles.drawerResize} aria-pressed={drawerWide} aria-label={t(drawerWide?"room.drawer_narrow":"room.drawer_wide")} title={t(drawerWide?"room.drawer_narrow":"room.drawer_wide")} onClick={()=>setDrawerWide(v=>!v)}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 4h18v16H3zM15 4v16"/><path d={drawerWide?"m8 8 4 4-4 4":"m11 8-4 4 4 4"}/></svg></button>
      <div hidden={tool!=="music"}>{!sharedRadio&&view&&scene&&<MusicPlayer view={view} location={location} skin={view.scenes[location].scene.skin} online={online&&snapshot?.people.find(p=>p.self)?.location!=="gossip"} busy={busy} send={music} preferences={audio} speaking={media.speaking} updateAudio={updateAudio}/>}</div>
      {drawer}
    </aside>}
  </div>;
}
