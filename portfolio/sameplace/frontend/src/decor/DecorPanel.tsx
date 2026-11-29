"use client";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {roomRequest,RoomRequestError,type Room,type RoomPerson} from "../rooms/client";
import {ParticipantLayout} from "../social/ParticipantLayout";
import type {Snapshot} from "../social/types";
import {AppearanceControls} from "./AppearanceControls";
import {sceneAppearance,normalizeAppearance,type Appearance} from "./appearance";
import {Ambience} from "./Ambience";
import {SceneEditor} from "./SceneEditor";
import {MusicPlayer} from "./MusicPlayer";
import type {MediaView} from "../media/types";
import type {AudioPreferences} from "../media/preferences";
import {name,t} from "./labels";
import type {DecorView,Location,MusicAction,Scope} from "./types";
import styles from "./decor.module.css";
import experienceStyles from "../experience/experience.module.css";
import {BackdropPicker,LocalBackdrop,roomBackdrop,templateBackdrop} from "../experience/Backdrop";

export function DecorPanel({uid,eco,objects,quality,room,snapshot,online,onDenied,media,audio,updateAudio,tool,drawer,selfControls,profiles,scale,exit,overlay}:{uid:string;eco:boolean;objects?:ReactNode;quality?:ReactNode;overlay?:ReactNode;exit?:ReactNode;room:Room;profiles:RoomPerson[];scale:number;snapshot:Snapshot|null;online:boolean;onDenied:()=>void;media:MediaView;audio:AudioPreferences;updateAudio:(change:Partial<AudioPreferences>)=>void;tool:string;drawer?:ReactNode;selfControls?:ReactNode}){
  const [view,setView]=useState<DecorView|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[refresh,setRefresh]=useState(0),[editing,setEditing]=useState<Location|null>(null),[hide,setHide]=useState(false),[contrast,setContrast]=useState(false),[zoom,setZoom]=useState(100);
  const revision=snapshot?.room_revision,meeting=snapshot?.meeting_id,location=snapshot?.people.find(p=>p.self)?.location??"lounge";
  const denied=useRef(onDenied);useEffect(()=>{denied.current=onDenied;},[onDenied]);
  const serial=useRef({value:0}),active=useRef(true);useEffect(()=>{const generation=serial.current;active.current=true;return()=>{active.current=false;generation.value++;};},[]);
  function showError(cause:unknown){if(cause instanceof RoomRequestError){if([401,403,404].includes(cause.status)){if(cause.status!==403||cause.code==="ROOM_NOT_FOUND"){setView(null);denied.current();return;}}if(["SCENE_CONFLICT","MUSIC_CONFLICT","SOURCE_UNAVAILABLE","TEMPLATE_LIMIT"].includes(cause.code)){setError(name(cause.code));return;}}setError(t("decor.error"));}
  const errorRef=useRef(showError);useEffect(()=>{errorRef.current=showError;});
  useEffect(()=>{const abort=new AbortController(),token=++serial.current.value;void roomRequest<DecorView>(`rooms/${room.slug}/decor`,undefined,abort.signal).then(data=>{if(!abort.signal.aborted&&token===serial.current.value&&data.id===room.id){setView(data);setError("");}},cause=>{if(!abort.signal.aborted&&token===serial.current.value){if(cause instanceof RoomRequestError&&[401,403,404].includes(cause.status)){setView(null);denied.current();}else errorRef.current(cause);}});return()=>abort.abort();},[room.slug,room.id,room.version,revision,meeting,refresh]);
  async function send(action:string,payload:object){if(busy)return false;setBusy(true);setError("");const token=++serial.current.value;try{const data=await roomRequest<DecorView>(`rooms/${room.slug}/decor/${action}`,{request_id:crypto.randomUUID(),...payload});if(active.current&&data.id===room.id){if(token===serial.current.value)setView(data);else setRefresh(v=>v+1);}return true;}catch(cause){if(active.current){showError(cause);if(cause instanceof RoomRequestError&&cause.status===409)setRefresh(v=>v+1);}return false;}finally{if(active.current)setBusy(false);}}
  function music(scope:Scope,action:MusicAction,extra:object={}){if(view)void send("music",{scope,action,revision:view.music_versions[scope]??0,...extra});}
  const scene=view?.scenes[location].scene;
  const [personal,setPersonal]=useState<Appearance|null>(null);
  const preferenceKey=`sameplace.appearance.${room.id}`;
  useEffect(()=>{let saved:Appearance|null=null;try{const raw=localStorage.getItem(preferenceKey);if(raw)saved=normalizeAppearance(JSON.parse(raw));}catch{/* storage optional */}queueMicrotask(()=>setPersonal(saved));},[preferenceKey]);
  function changeAppearance(value:Appearance|null){setPersonal(value);try{if(value)localStorage.setItem(preferenceKey,JSON.stringify(value));else localStorage.removeItem(preferenceKey);}catch{/* storage optional */}}
  const appearance=personal??sceneAppearance(scene);
  const [drawerWide,setDrawerWide]=useState(false);
  const editorOpen=Boolean(editing&&view?.can_design&&tool==="interior");
  return <div className={`${styles.workspace} ${tool&&!editorOpen&&tool!=="music"?styles.withDrawer:""} ${drawerWide?styles.wideDrawer:""}`}>
    <section className={`${styles.stage} ${eco?experienceStyles.eco:""}`} aria-label={t("retro.interior_preview")}><div className={styles.stageToolbar}>{exit}</div>{!editorOpen&&objects}{quality}
      {editing&&view?.can_design&&<div hidden={!editorOpen}><SceneEditor capacity={room.capacity} key={editing} location={editing} view={view} busy={busy} send={send} close={()=>setEditing(null)}/></div>}
      {editorOpen?null:scene?<><div className={styles.previewViewport}>{overlay}<div style={{width:`${zoom}%`,zoom:scale/100,filter:contrast?"contrast(1.35)":undefined}}>{snapshot?<ParticipantLayout capacity={room.capacity} profiles={profiles} selfControls={selfControls} media={media} people={snapshot.people.filter(p=>p.location===location)} surface={scene.surface} layout={scene.layout??"table"} appearance={appearance} backdrop={<><Ambience scene={scene} hide={hide||eco}/><LocalBackdrop assetKey={roomBackdrop(uid,room.id)} fallbackKey={templateBackdrop(uid,room.interior)} eco={hide||eco}/></>}/>:<div className={styles.emptyAppearance} style={{backgroundColor:appearance.color}}><div style={{opacity:appearance.opacity/100}}><Ambience scene={scene} hide={hide||eco}/></div></div>}</div></div></>:<><p role="status">{t("decor.loading")}</p>{snapshot&&<ParticipantLayout profiles={profiles} selfControls={selfControls} people={snapshot.people} media={media}/>}</>}
      {error&&<p role="alert">{error}</p>}
    </section>
    <aside className={`${styles.inspector} ${tool==="music"?experienceStyles.musicOverlay:""}`} hidden={!tool||editorOpen} aria-label={t("retro.tools")}><button type="button" className={styles.drawerResize} aria-pressed={drawerWide} aria-label={t(drawerWide?"room.drawer_narrow":"room.drawer_wide")} title={t(drawerWide?"room.drawer_narrow":"room.drawer_wide")} onClick={()=>setDrawerWide(v=>!v)}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 4h18v16H3zM15 4v16"/><path d={drawerWide?"m8 8 4 4-4 4":"m11 8-4 4 4 4"}/></svg></button>
      <div hidden={tool!=="interior"}>{tool==="interior"&&<BackdropPicker assetKey={roomBackdrop(uid,room.id)}/>}
        <section className={styles.panel}><h3>{t("retro.interior")}</h3><div className={styles.controls}><strong>{t("modern.local_appearance")}</strong><AppearanceControls value={appearance} onChange={changeAppearance} onReset={()=>changeAppearance(null)}/><button type="button" role="switch" aria-checked={hide} className={styles.displaySwitch} onClick={()=>setHide(v=>!v)}>{t("decor.hide")}<i aria-hidden="true"/></button><button type="button" role="switch" aria-checked={contrast} className={styles.displaySwitch} onClick={()=>setContrast(v=>!v)}>{t("decor.contrast")}<i aria-hidden="true"/></button><label>{t("decor.zoom")}<input type="range" min="75" max="150" value={zoom} onChange={e=>setZoom(Number(e.target.value))}/></label><button onClick={()=>setRefresh(v=>v+1)}>{t("decor.refresh")}</button>{view?.can_design&&<><button disabled={editing!==null} onClick={()=>setEditing("lounge")}>{t("decor.edit_lounge")}</button><button disabled={editing!==null} onClick={()=>setEditing("table")}>{t("decor.edit_table")}</button></>}</div></section>

      </div>
      <div hidden={tool!=="music"}>{view&&scene&&<MusicPlayer view={view} location={location} skin={scene.skin} online={online} busy={busy} send={music} preferences={audio} speaking={media.speaking} updateAudio={updateAudio}/>}</div>
      {drawer}
    </aside>
  </div>;
}
