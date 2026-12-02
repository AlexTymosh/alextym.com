"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ROOM_ROOT } from "../room-transport";
import { roomRequest, type Room, type RoomPerson } from "../rooms/client";
import { openMeeting, type ConnectionStatus } from "./realtime";
import { RoomAccess } from "./RoomAccess";
import { DecorPanel } from "../decor/DecorPanel";
import { useMedia } from "../media/useMedia";
import { MediaPanel, MediaSettings, RemoteAudio } from "../media/MediaPanel";
import {QualityMonitor} from "../experience/QualityMonitor";
import {AssistantChat} from "../assistant/AssistantChat";
import experienceStyles from "../experience/experience.module.css";
import { MediaEntry } from "../media/MediaEntry";
import { RoomIcon } from "./RoomIcon";
import { ChatPanel } from "./ChatPanel";
import {useChatToasts} from "./ChatToast";
import { CallFriends } from "./CallFriends";
import { Locations } from "./Locations";
import { ActivityPanel } from "../activities/ActivityPanel";
import {ActivityWorkspace,SpaceInvitation,SpacePicker} from "../activities/ActivitySpaces";
import {RoomDialog} from "../design-system/RoomDialog";
import {acceptPacket,packetFor,type ActivityUpdate} from "../activities/live-projection";
import spaceStyles from "../activities/activity-space.module.css";
import { t } from "./helpers";
import type { Snapshot } from "./types";
import styles from "./social.module.css";

export function MeetingPanel({uid,room,profiles,onProfiles,scale,onDenied,onRoomChange,invite}:{uid:string;room:Room;profiles:RoomPerson[];onProfiles:(people:RoomPerson[])=>void;scale:number;onDenied:()=>void;onRoomChange:()=>Promise<void>;invite:ReactNode}) {
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[status,setStatus]=useState<ConnectionStatus>("connecting"),[code,setCode]=useState(""),[generation,setGeneration]=useState(0),[tool,setTool]=useState("");
  const media=useMedia();
  const lastChild=useRef<string|null>(null),returning=useRef(false),attempted=useRef("");
  const [livePacket,setLivePacket]=useState<ActivityUpdate|null>(null);
  const [soundBlocked,setSoundBlocked]=useState(false),[assistantMeeting,setAssistantMeeting]=useState("");
  const soundRetry=useRef<(()=>void)|null>(null);
  const onSoundBlocked=useCallback(()=>setSoundBlocked(true),[]);
  const [showFps,setShowFps]=useState(false);
  const [eco,setEco]=useState(false);
  useEffect(()=>{try{const value=localStorage.getItem("sameplace.fps")==="1";queueMicrotask(()=>setShowFps(value));}catch{/* storage optional */}},[]);
  function changeFps(value:boolean){setShowFps(value);try{localStorage.setItem("sameplace.fps",value?"1":"0");}catch{/* storage optional */}}

  const mediaCallbacks=useRef(media);useEffect(()=>{mediaCallbacks.current=media;},[media]);
  const callbacks=useRef({onDenied,onRoomChange});useEffect(()=>{callbacks.current={onDenied,onRoomChange};},[onDenied,onRoomChange]);
  useEffect(()=>{let lastMeeting="",lastRoom=-1;let latest:Snapshot|null=null;return openMeeting(room.slug,room.id,{snapshot:value=>{if(lastRoom!==-1&&(lastMeeting!==value.meeting_id||lastRoom!==value.room_revision))void callbacks.current.onRoomChange();lastMeeting=value.meeting_id;lastRoom=value.room_revision;setAssistantMeeting(value.meeting_id);latest=value;setLivePacket(old=>packetFor(old,value));setSnapshot(value);const runtime=value.activity_runtime,child=runtime?.space;if(child?.state==="joined"){lastChild.current=child.id;returning.current=false;}else if(returning.current&&lastChild.current&&runtime?.connection_id&&!child&&attempted.current!==runtime.connection_id){const target=lastChild.current,link=runtime.connection_id;attempted.current=link;void roomRequest(`rooms/${room.slug}/activity/space`,{action:"join",space_id:target,connection_id:link}).catch(()=>{if(attempted.current===link){lastChild.current=null;returning.current=false;setTool("activity");}});}else if(!returning.current){lastChild.current=null;}},activity:value=>setLivePacket(old=>acceptPacket(old,value,latest)),status:(value,reason)=>{setStatus(value);setCode(reason??"");if(value!=="online"){if(lastChild.current)returning.current=true;latest=null;setLivePacket(null);setSnapshot(null);}},denied:()=>{lastChild.current=null;returning.current=false;latest=null;setLivePacket(null);setSnapshot(null);callbacks.current.onDenied();},media:frame=>mediaCallbacks.current.receive(frame),transport:send=>mediaCallbacks.current.transport(send)});},[room.slug,room.id,generation]);
  const presenceKey=snapshot?.people.map(p=>p.id).sort().join(":")??"";
  useEffect(()=>{const abort=new AbortController();void roomRequest<{people:RoomPerson[]}>(`rooms/${room.slug}/people_profiles`,undefined,abort.signal).then(data=>{if(!abort.signal.aborted)onProfiles(data.people);}).catch(()=>{if(!abort.signal.aborted)onProfiles([]);});return()=>abort.abort();},[room.slug,room.version,presenceKey,onProfiles]);
  const me=snapshot?.people.find(p=>p.self);
  const activityInvitation=snapshot?.activity_runtime?.invitation;
  const space=snapshot?.activity_runtime?.space;
  const joined=space?.state==="joined"?space:null;
  const shownInvitation=useRef<string|null>(null);
  useEffect(()=>{if(!activityInvitation||shownInvitation.current===activityInvitation)return;shownInvitation.current=activityInvitation;queueMicrotask(()=>setTool("activity"));},[activityInvitation]);
  const chat=useChatToasts(snapshot?.meeting_id,status==="online");
  const detail=code==="OTHER_MEETING"?t("connection.other_meeting"):code==="TAB_LIMIT"?t("connection.tab_limit"):code==="WAIT_CAPACITY"?t("connection.wait_capacity"):code==="TICKET_TIMEOUT"?t("connection.ticket_timeout"):code==="SNAPSHOT_TIMEOUT"?t("connection.snapshot_timeout"):code;
  function toggle(value:string){setTool(old=>old===value?"":value);}
  const panel=joined?null:tool==="activity"&&snapshot?.activity_runtime?.spaces?<SpacePicker room={room} snapshot={snapshot}/>:tool==="activity"?<>{snapshot&&me&&<Locations room={room} snapshot={snapshot}/>}{snapshot?.activity_runtime&&me?<ActivityPanel key={`${snapshot.meeting_id}:${snapshot.activity_runtime.connection_id}`} room={room} snapshot={snapshot} onLounge={()=>setTool("")}/>:<section className={styles.panel}><h3>{t("activity.panel")}</h3><button type="button" disabled>{t("location.title")}</button><p role="status">{t(snapshot?"activity.runtime_missing":"activity.realtime_required")}</p></section>}</>:tool==="friends"?<><RoomAccess room={room} profiles={profiles} snapshot={snapshot} invite={invite} changed={onRoomChange}/>{room.can_invite&&<CallFriends room={room} online={status==="online"} people={snapshot?.people??[]}/>}</>:
    tool==="audio"?<MediaSettings provider={media.provider} view={media.view} audio={media.audio} updateAudio={media.updateAudio} people={snapshot?.people??[]} canModerate={room.can_moderate} canChannel={room.can_moderate||room.roles.includes("organizer")} diagnostics={showFps} showFps={showFps} onShowFps={changeFps}/>:null;
  return <div className={styles.meetingShell}>
    <MediaEntry provider={media.provider} view={media.view} audio={media.audio}/>
    <RemoteAudio view={media.view} audio={media.audio} retryRef={soundRetry} onBlocked={onSoundBlocked}/>
    {status!=="online"&&<div className={styles.reconnect} role="status"><span>{t(`connection.${status}`)} {detail}</span><button type="button" onClick={()=>setGeneration(v=>v+1)}>{t("connection.retry")}</button></div>}
    <div className={styles.roomMain}>
      {snapshot&&space?.state==="invited"&&snapshot.activity_runtime&&<SpaceInvitation key={space.id} room={room} space={space} connection={snapshot.activity_runtime.connection_id}/>}
      <div className={spaceStyles.lounge} hidden={!!joined}>
      <DecorPanel uid={uid} eco={eco} objects={<div className={experienceStyles.objects}>
        <button type="button" className={experienceStyles.bookIcon} onClick={()=>toggle("activity")} aria-label={t("location.title")}><RoomIcon name="games"/> {t("location.title")}</button>
        <button type="button" className={experienceStyles.notebook} onClick={()=>toggle("chat")} aria-label={t("chat.title")}><RoomIcon name="chat"/> {t("experience.notebook")}</button>
        <button type="button" className={experienceStyles.assistantObject} onClick={()=>toggle("assistant")}><RoomIcon name="assistant"/> {t("experience.assistant")}</button>
        <button type="button" className={experienceStyles.stereo} onClick={()=>toggle("music")} aria-label={t("retro.music")}><RoomIcon name="music"/> {t("experience.stereo")}</button>
      </div>} quality={<QualityMonitor view={media.view} diagnostics={showFps} eco={eco} onEco={setEco} onStopCamera={()=>{if(media.view.camera)void media.provider.current?.toggle("video",media.audio.camera);}}/>}
      exit={<><strong className={styles.stageRoomName}>{room.name}</strong>{snapshot?.activity_runtime?.spaces&&<button type="button" onClick={()=>toggle("activity")} aria-label={t("space.directory")} title={t("space.directory")}><RoomIcon name="locations"/></button>}<button type="button" className={styles.whoHere} onClick={()=>toggle("friends")} aria-label={t("modern.room_access")}><RoomIcon name="friends"/> {snapshot?.people.length??0}</button><Link className={styles.exit} href={`${ROOM_ROOT}/rooms#places`} aria-label={t("ui.exit_room")} title={t("ui.exit_room")}><RoomIcon name="exit"/> EXIT</Link></>}
      room={room} profiles={profiles} scale={scale} snapshot={snapshot} online={status==="online"} onDenied={onDenied} media={media.view} audio={media.audio} updateAudio={media.updateAudio} tool={tool} onCloseTool={()=>setTool("")}
      drawer={<><div hidden={tool!=="chat"}><ChatPanel room={room} revision={snapshot?`${snapshot.meeting_id}:${snapshot.chat_revision}`:"manual"} online={status==="online"} me={me?.id??""} onLatest={chat.latest}/></div><div hidden={tool!=="assistant"}><AssistantChat key={assistantMeeting} slug={room.slug} online={status==="online"&&!!snapshot} nameConsent={!!snapshot?.assistant_name_consent}/></div>{panel}</>}
      overlay={<>{chat.overlay}{activityInvitation&&tool!=="activity"&&<button type="button" onClick={()=>setTool("activity")}>{t("catalogue.invited")}</button>}</>} selfControls={<><MediaPanel provider={media.provider} view={media.view} audio={media.audio} blocked={soundBlocked} retrySound={()=>{setSoundBlocked(false);soundRetry.current?.();}}/><button type="button" className={styles.deviceGear} title={t("media.settings")} aria-label={t("media.settings")} onClick={()=>toggle("audio")}><RoomIcon name="manage"/></button></>}/>
      </div>
      {snapshot&&joined&&<ActivityWorkspace key={joined.id} room={room} snapshot={snapshot} space={joined} livePacket={packetFor(livePacket,snapshot)} profiles={profiles} media={media.view} onLounge={()=>{lastChild.current=null;returning.current=false;setTool("activity");}} onLeaveIntent={()=>{lastChild.current=null;returning.current=false;}} controls={<><MediaPanel provider={media.provider} view={media.view} audio={media.audio} blocked={soundBlocked} retrySound={()=>{setSoundBlocked(false);soundRetry.current?.();}}/><button type="button" className={styles.deviceGear} title={t("media.settings")} aria-label={t("media.settings")} onClick={()=>toggle("audio")}><RoomIcon name="manage"/></button></>}/>}
      {joined&&tool==="audio"&&<RoomDialog title={t("space.settings_title")} onDismiss={()=>setTool("")}><MediaSettings provider={media.provider} view={media.view} audio={media.audio} updateAudio={media.updateAudio} people={snapshot?.people??[]} canModerate={room.can_moderate} canChannel={room.can_moderate||room.roles.includes("organizer")} diagnostics={showFps} showFps={showFps} onShowFps={changeFps}/><button type="button" onClick={()=>setTool("")}>{t("company.close")}</button></RoomDialog>}
    </div>
  </div>;
}
