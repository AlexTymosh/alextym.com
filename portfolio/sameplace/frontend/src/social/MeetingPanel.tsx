"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ROOM_ROOT } from "../room-transport";
import { roomRequest, type Room, type RoomPerson } from "../rooms/client";
import { openMeeting, type ConnectionStatus } from "./realtime";
import { RoomAccess } from "./RoomAccess";
import { DecorPanel } from "../decor/DecorPanel";
import { useMedia } from "../media/useMedia";
import { MediaPanel, MediaSettings, TrackButtons } from "../media/MediaPanel";
import {QualityMonitor} from "../experience/QualityMonitor";
import {ActivityBook,AssistantPanel} from "../experience/Panels";
import experienceStyles from "../experience/experience.module.css";
import { MediaEntry } from "../media/MediaEntry";
import { RoomIcon } from "./RoomIcon";
import { ChatPanel } from "./ChatPanel";
import {useChatToasts} from "./ChatToast";
import { CallFriends } from "./CallFriends";
import { Locations } from "./Locations";
import { t, command, failure } from "./helpers";
import type { Snapshot } from "./types";
import styles from "./social.module.css";

export function MeetingPanel({uid,room,profiles,onProfiles,scale,onDenied,onRoomChange,manage,invite}:{uid:string;room:Room;profiles:RoomPerson[];onProfiles:(people:RoomPerson[])=>void;scale:number;onDenied:()=>void;onRoomChange:()=>Promise<void>;manage:ReactNode;invite:ReactNode}) {
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[status,setStatus]=useState<ConnectionStatus>("connecting"),[code,setCode]=useState(""),[generation,setGeneration]=useState(0),[favourite,setFavourite]=useState(""),[tool,setTool]=useState("");
  const media=useMedia();
  const [collapsed,setCollapsed]=useState(false);
  const [showFps,setShowFps]=useState(false);
  const [eco,setEco]=useState(false);
  useEffect(()=>{try{const value=localStorage.getItem("sameplace.fps")==="1";queueMicrotask(()=>setShowFps(value));}catch{/* storage optional */}},[]);
  function changeFps(value:boolean){setShowFps(value);try{localStorage.setItem("sameplace.fps",value?"1":"0");}catch{/* storage optional */}}
  useEffect(()=>{if(window.location.hash==="#interior"||window.location.hash==="#manage")queueMicrotask(()=>setTool(window.location.hash==="#manage"?"manage":"interior"));},[]);
  const mediaCallbacks=useRef(media);useEffect(()=>{mediaCallbacks.current=media;},[media]);
  const callbacks=useRef({onDenied,onRoomChange});useEffect(()=>{callbacks.current={onDenied,onRoomChange};},[onDenied,onRoomChange]);
  useEffect(()=>{let lastMeeting="",lastRoom=-1;return openMeeting(room.slug,room.id,{snapshot:value=>{if(lastRoom!==-1&&(lastMeeting!==value.meeting_id||lastRoom!==value.room_revision))void callbacks.current.onRoomChange();lastMeeting=value.meeting_id;lastRoom=value.room_revision;setSnapshot(value);},status:(value,reason)=>{setStatus(value);setCode(reason??"");if(value!=="online")setSnapshot(null);},denied:()=>{setSnapshot(null);callbacks.current.onDenied();},media:frame=>mediaCallbacks.current.receive(frame),transport:send=>mediaCallbacks.current.transport(send)});},[room.slug,room.id,generation]);
  const presenceKey=snapshot?.people.map(p=>p.id).sort().join(":")??"";
  useEffect(()=>{const abort=new AbortController();void roomRequest<{people:RoomPerson[]}>(`rooms/${room.slug}/people_profiles`,undefined,abort.signal).then(data=>{if(!abort.signal.aborted)onProfiles(data.people);}).catch(()=>{if(!abort.signal.aborted)onProfiles([]);});return()=>abort.abort();},[room.slug,room.version,presenceKey,onProfiles]);
  const me=snapshot?.people.find(p=>p.self);
  const chat=useChatToasts(snapshot?.meeting_id,status==="online");
  const detail=code==="OTHER_MEETING"?t("connection.other_meeting"):code==="TAB_LIMIT"?t("connection.tab_limit"):code==="WAIT_CAPACITY"?t("connection.wait_capacity"):code==="TICKET_TIMEOUT"?t("connection.ticket_timeout"):code==="SNAPSHOT_TIMEOUT"?t("connection.snapshot_timeout"):code;
  async function setFav(enabled:boolean){try{await roomRequest(`rooms/${room.slug}/favourite`,{...command(),enabled});setFavourite(t(enabled?"social.favourite_added":"social.favourite_removed"));}catch(cause){setFavourite(failure(cause));}}
  const tools=["locations","interior","friends","manage","audio","diagnostics","assistant"] as const;
  function toggle(value:string){if(value==="diagnostics"){changeFps(!showFps);return;}setTool(old=>old===value?"":value);}
  const panel=tool==="locations"&&snapshot&&me?<Locations room={room} snapshot={snapshot}/>:

    tool==="assistant"?<AssistantPanel slug={room.slug}/>:tool==="friends"?<><RoomAccess room={room} profiles={profiles} snapshot={snapshot} invite={invite}/>{room.can_invite&&<CallFriends room={room} online={status==="online"} people={snapshot?.people??[]}/>}</>:
    tool==="audio"?<><MediaSettings provider={media.provider} view={media.view} audio={media.audio} updateAudio={media.updateAudio} people={snapshot?.people??[]} canModerate={room.can_moderate} canChannel={room.can_moderate||room.roles.includes("organizer")} diagnostics={false} showFps={showFps} onShowFps={changeFps}/>{room.can_moderate&&<section className={styles.panel}>{media.view.state?.peers.map(peer=><div key={peer.id}><span>{snapshot?.people.find(person=>person.id===peer.id)?.nickname||t("media.participant")}</span><button type="button" onClick={()=>media.provider.current?.moderate(peer.id,!peer.muted)}>{t(peer.muted?"media.restore_mic":"media.moderate_mic")}</button></div>)}</section>}</>:
    tool==="manage"?<>{manage}<section className={styles.panel}><button onClick={()=>void setFav(true)}>{t("social.add_favourite")}</button><button onClick={()=>void setFav(false)}>{t("social.remove_favourite")}</button>{favourite&&<p role="status">{favourite}</p>}</section></>:null;
  return <div className={styles.meetingShell}>
    <MediaEntry provider={media.provider} view={media.view} audio={media.audio}/>
    <div className={`${styles.roomBody} ${collapsed?styles.collapsed:""}`}><aside className={styles.rail} aria-label={t("retro.tools")}>
      <button type="button" className={styles.collapseButton} onClick={()=>setCollapsed(v=>!v)} aria-expanded={!collapsed} title={t(collapsed?"ui.expand":"ui.collapse")} aria-label={t(collapsed?"ui.expand":"ui.collapse")}>{collapsed?">":"<"}<span className={styles.railRoomName} title={room.name}>{room.name}</span></button>
      <nav className={styles.toolList} aria-label={t("retro.tools")}>{tools.map(item=><button type="button" key={item} aria-pressed={item==="diagnostics"?showFps:tool===item} title={t(item==="friends"?"modern.room_access":item==="locations"?"experience.locations":`retro.${item}`)} aria-label={t(item==="friends"?"modern.room_access":item==="locations"?"experience.locations":`retro.${item}`)} onClick={()=>toggle(item)}><RoomIcon name={item==="locations"?"games":item}/><span>{t(item==="friends"?"modern.room_access":item==="locations"?"experience.locations":`retro.${item}`)}</span></button>)}</nav>
      <div className={styles.railBottom}>{status!=="online"&&<p role="status" title={`${t(`connection.${status}`)} ${code}`} className={styles.offline}><i className={styles.statusDot} aria-hidden="true"/><span>{t(`connection.${status}`)} {code?`(${code})`:""}</span></p>}{detail&&<p role="status" className={styles.connectionDetail}>{detail}</p>}{status!=="online"&&<button title={t("meeting.retry")} aria-label={t("meeting.retry")} onClick={()=>setGeneration(v=>v+1)}><RoomIcon name="retry"/><span>{t("connection.retry")}</span></button>}<MediaPanel provider={media.provider} view={media.view} audio={media.audio}/></div>
    </aside><div className={styles.roomMain}><DecorPanel uid={uid} eco={eco} objects={<div className={experienceStyles.objects}><ActivityBook slug={room.slug} snapshot={snapshot} online={status==="online"}/><button type="button" className={experienceStyles.notebook} onClick={()=>toggle("chat")} aria-label={t("chat.title")}><RoomIcon name="chat"/> {t("experience.notebook")}</button><button type="button" className={experienceStyles.stereo} onClick={()=>toggle("music")} aria-label={t("retro.music")}><RoomIcon name="music"/> {t("experience.stereo")}</button></div>} quality={<QualityMonitor view={media.view} diagnostics={showFps} eco={eco} onEco={setEco} onStopCamera={()=>{if(media.view.camera)void media.provider.current?.toggle("video",media.audio.camera);}}/>} exit={<Link className={styles.exit} href={`${ROOM_ROOT}/rooms#places`} aria-label={t("ui.exit_room")} title={t("ui.exit_room")}><RoomIcon name="exit"/> EXIT</Link>} room={room} profiles={profiles} scale={scale} snapshot={snapshot} online={status==="online"} onDenied={onDenied} media={media.view} audio={media.audio} updateAudio={media.updateAudio} tool={tool} drawer={<><div hidden={tool!=="chat"}><ChatPanel room={room} revision={snapshot?`${snapshot.meeting_id}:${snapshot.chat_revision}`:"manual"} online={status==="online"} me={me?.id??""} onLatest={chat.latest}/></div>{panel}</>} overlay={chat.overlay} selfControls={<><TrackButtons provider={media.provider} view={media.view} audio={media.audio}/><button type="button" className={styles.deviceGear} title={t("media.settings")} aria-label={t("media.settings")} onClick={()=>toggle("audio")}><RoomIcon name="manage"/></button></>}/></div></div>
  </div>;
}
