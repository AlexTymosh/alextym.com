"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ROOM_ROOT } from "../room-transport";
import { roomRequest, sharedRoomRead, type Room, type RoomPerson } from "../rooms/client";
import { openMeeting, type ConnectionStatus, type DisconnectDiagnostics } from "./realtime";
import { ActivityReentry } from "./activity-reentry";
import { RoomAccess } from "./RoomAccess";
import { DecorPanel } from "../decor/DecorPanel";
import { useMedia } from "../media/useMedia";
import { RoomVideoSettings } from "../media/RoomVideoSettings";
import { defaultVideoPreference } from "../media/video-policy";
import { AvatarSoundControl, MediaPanel, MediaSettings, RemoteAudio,type ModerateMic } from "../media/MediaPanel";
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
import PreferansLobby from "../activities/PreferansLobby.ru";
import {RoomDialog} from "../design-system/RoomDialog";
import {acceptPacket,packetFor,recoveryScene,recoveryFor,type RecoveryScene,type ActivityUpdate} from "../activities/live-projection";
import {Gossip} from "./Gossip.ru";
import type {DecorView} from "../decor/types";
import spaceStyles from "../activities/activity-space.module.css";
import { t } from "./helpers";
import type { Snapshot } from "./types";
import styles from "./social.module.css";

export function MeetingPanel({uid,room,profiles,onProfiles,scale,onDenied,onRoomChange,invite,reauthenticate}:{reauthenticate?:(onSuccess:()=>void)=>ReactNode;uid:string;room:Room;profiles:RoomPerson[];onProfiles:(people:RoomPerson[])=>void;scale:number;onDenied:()=>void;onRoomChange:()=>Promise<void>;invite:ReactNode}) {
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[status,setStatus]=useState<ConnectionStatus>("connecting"),[code,setCode]=useState(""),[generation,setGeneration]=useState(0),[tool,setTool]=useState("");
  const media=useMedia();
  const roomVideoMode=room.video_preferences?.mode??defaultVideoPreference.mode;
  const roomVideoFallback=room.video_preferences?.fallback??defaultVideoPreference.fallback;
  useEffect(()=>{media.provider.current?.configureRoomVideo({mode:roomVideoMode,fallback:roomVideoFallback,gazebo:room.interior==="gazebo_v19"});},[media.provider,roomVideoMode,roomVideoFallback,room.interior]);
  const reentry=useRef<ActivityReentry|null>(null);
  const [reentryFailed,setReentryFailed]=useState(false),[disconnect,setDisconnect]=useState<DisconnectDiagnostics|null>(null);
  const [livePacket,setLivePacket]=useState<ActivityUpdate|null>(null);
  const [recovery,setRecovery]=useState<RecoveryScene|null>(null);
  const [waitingTable,setWaitingTable]=useState<{id:string;people:Snapshot["people"];seats:string[]}|null>(null);
  const [soundBlocked,setSoundBlocked]=useState(false),[assistantMeeting,setAssistantMeeting]=useState("");
  const soundRetry=useRef<(()=>void)|null>(null);
  const onSoundBlocked=useCallback(()=>setSoundBlocked(true),[]);
  const [showFps,setShowFps]=useState(false);
  const [eco,setEco]=useState(false);
  const networkBad=useRef(false);
  // Diagnostics are opt-in for the current room visit, not inherited from an older visit.
  function changeFps(value:boolean){setShowFps(value);}

  const hintTransport=useRef<((frame:object)=>boolean)|null>(null);
  const [tableColor,setTableColor]=useState<string|null>(null);
  const [gossipDecor,setGossipDecor]=useState<DecorView|null>(null);
  const mediaCallbacks=useRef(media);useEffect(()=>{mediaCallbacks.current=media;},[media]);
  const callbacks=useRef({onDenied,onRoomChange});useEffect(()=>{callbacks.current={onDenied,onRoomChange};},[onDenied,onRoomChange]);
  useEffect(()=>{
    const controller=new ActivityReentry((target,link,signal)=>roomRequest(`rooms/${room.slug}/activity/space`,{action:"join",space_id:target,connection_id:link},signal),()=>{setReentryFailed(true);setWaitingTable(null);setRecovery(null);setTool("activity");});
    reentry.current=controller;
    return()=>{controller.dispose();reentry.current=null;};
  },[uid,room.slug,room.id]);
  useEffect(()=>{
    const controller=reentry.current;
    let lastMeeting="",lastRoom=-1;let latest:Snapshot|null=null;let recovering=false;
    const close=openMeeting(room.slug,room.id,{
      snapshot:value=>{
        if(lastRoom!==-1&&(lastMeeting!==value.meeting_id||lastRoom!==value.room_revision))void callbacks.current.onRoomChange();
        lastMeeting=value.meeting_id;lastRoom=value.room_revision;setAssistantMeeting(value.meeting_id);latest=value;
        mediaCallbacks.current.provider.current?.restrictGossip(value.people,value.activity_runtime?.space?.state==="joined"?`activity:${value.activity_runtime.space.id}`:(value.people.find(p=>p.self)?.location==="gossip"?`gossip:${value.people.filter(p=>p.location==="gossip").map(p=>p.id).sort().join(":")}`:value.people.find(p=>p.self)?.location??""));setLivePacket(old=>packetFor(old,value));setSnapshot(value);
        const runtime=value.activity_runtime;
        if(runtime?.space?.state==="joined"){
          setReentryFailed(false);recovering=false;
          const child=runtime.space;
          if(child.module.module_id==="preferans"){
            const people=value.people.filter(p=>child.members.includes(p.id));
            setWaitingTable(old=>({id:child.id,people,seats:child.predeal?.order??(old?.id===child.id?old.seats:people.map(p=>p.id).slice(0,3))}));
          }else setWaitingTable(null);
        }else if(!recovering){setWaitingTable(null);setRecovery(null);}
        controller?.observe({connection:runtime?.connection_id,child:runtime?.space});
      },
      activity:value=>{setLivePacket(old=>acceptPacket(old,value,latest));if(latest&&packetFor(value,latest)){
        const safe=recoveryScene(value,latest);if(safe)setRecovery(safe);else if(value.code&&["ACCESS_DENIED","ROOM_NOT_FOUND","REALTIME_REVOKED","ACTIVITY_NOT_FOUND"].includes(value.code)){setRecovery(null);setWaitingTable(null);}
      }if(packetFor(value,latest)&&value.session&&value.view?.module.module_id==="preferans"){const seats=value.session.seats.map(s=>s.participant_id).filter((id):id is string=>typeof id==="string");setWaitingTable(old=>old?.id===value.space_id?{...old,seats}:old);}},
      status:(value,reason)=>{setStatus(value);setCode(reason??"");if(value!=="online"){if(value==="disabled"){controller?.cancel();setWaitingTable(null);setRecovery(null);}else{controller?.disconnected();recovering=true;}latest=null;setLivePacket(null);setSnapshot(null);}},
      diagnostics:setDisconnect,
      networkBad:()=>networkBad.current,
      denied:()=>{controller?.cancel();setWaitingTable(null);setRecovery(null);latest=null;setLivePacket(null);setSnapshot(null);callbacks.current.onDenied();},
      media:frame=>mediaCallbacks.current.receive(frame),transport:send=>{hintTransport.current=send;mediaCallbacks.current.transport(send);}
    });
    return()=>{controller?.disconnected();close();};
  },[uid,room.slug,room.id,generation]);
  const presenceKey=snapshot?.people.map(p=>p.id).sort().join(":")??"";
  useEffect(()=>{if(!presenceKey)return;const abort=new AbortController();void sharedRoomRead<{people:RoomPerson[]}>(`rooms/${room.slug}/people_profiles`,[uid,room.id,room.version,presenceKey,snapshot?.meeting_id,generation],abort.signal).then(data=>{if(!abort.signal.aborted)onProfiles(data.people);}).catch(()=>{/* A transient profile fetch must not erase seated names. */});return()=>abort.abort();},[uid,room.id,room.slug,room.version,presenceKey,snapshot?.meeting_id,generation,onProfiles]);
  const me=snapshot?.people.find(p=>p.self);
  const activityInvitation=snapshot?.activity_runtime?.invitation;
  const space=snapshot?.activity_runtime?.space;
  const joined=space?.state==="joined"?space:null;
  const activePacket=packetFor(livePacket,snapshot);
  const retained=recoveryFor(recovery,waitingTable?.id??null,snapshot);
  const sceneRecovering=!!retained&&(!joined||!activePacket?.view||!!activePacket.code)&&!activePacket?.code?.match(/^(ACCESS_DENIED|ROOM_NOT_FOUND|REALTIME_REVOKED|ACTIVITY_NOT_FOUND)$/);
  const sceneSnapshot=sceneRecovering?(joined?snapshot:retained?.snapshot):snapshot;
  const sceneSpace=joined??(sceneRecovering?retained?.snapshot.activity_runtime?.space:null);
  const scenePacket=sceneRecovering?retained?.packet:activePacket;
  const gossip=me?.location==="gossip"&&!joined;
  const shownInvitation=useRef<string|null>(null);
  useEffect(()=>{if(!activityInvitation||shownInvitation.current===activityInvitation)return;shownInvitation.current=activityInvitation;queueMicrotask(()=>setTool("activity"));},[activityInvitation]);
  const chat=useChatToasts(snapshot?.meeting_id,status==="online");
  const detail=code==="AUTH_REQUIRED"?t("error.AUTH_REQUIRED"):code==="OTHER_MEETING"?t("connection.other_meeting"):code==="TAB_LIMIT"?t("connection.tab_limit"):code==="WAIT_CAPACITY"?t("connection.wait_capacity"):code==="TICKET_TIMEOUT"?t("connection.ticket_timeout"):code==="SNAPSHOT_TIMEOUT"?t("connection.snapshot_timeout"):code;
  function toggle(value:string){setTool(old=>old===value?"":value);}
  const moderateMic:ModerateMic|undefined=status==="online"&&room.can_moderate?(target,muted)=>media.provider.current?.moderate(target,muted):undefined;
  const soundControl=<AvatarSoundControl audio={media.audio} updateAudio={media.updateAudio}/>;
  const panel=joined?null:(tool==="activity"||tool==="preferans")&&snapshot?.activity_runtime?.spaces?<SpacePicker key={tool} room={room} snapshot={snapshot} initialChoice={tool==="preferans"?"preferans":""}/>:tool==="activity"||tool==="preferans"?<>{snapshot&&me&&<Locations room={room} snapshot={snapshot}/>}{snapshot?.activity_runtime&&me?<ActivityPanel key={`${snapshot.meeting_id}:${snapshot.activity_runtime.connection_id}`} room={room} snapshot={snapshot} onLounge={()=>setTool("")}/>:<section className={styles.panel}><h3>{t("activity.panel")}</h3><button type="button" disabled>{t("location.title")}</button><p role="status">{t(snapshot?"activity.runtime_missing":"activity.realtime_required")}</p></section>}</>:tool==="friends"?<><RoomAccess room={room} profiles={profiles} snapshot={snapshot} invite={invite} changed={onRoomChange}/>{room.can_invite&&<CallFriends room={room} online={status==="online"} people={snapshot?.people??[]}/>}</>:
    null;
  return <div className={styles.meetingShell}>
    <MediaEntry provider={media.provider} view={media.view} audio={media.audio}/>
    <RemoteAudio view={media.view} audio={media.audio} retryRef={soundRetry} onBlocked={onSoundBlocked}/>
    {status!=="online"&&<div className={styles.reconnect} role="status"><span>{t(`connection.${status}`)} {detail}</span><button type="button" onClick={()=>setGeneration(v=>v+1)}>{t("connection.retry")}</button></div>}
    {reentryFailed&&<div className={styles.reconnect} role="status"><span>{t("space.reentry_failed")}</span><button type="button" onClick={()=>setReentryFailed(false)}>{t("company.close")}</button></div>}
    {disconnect&&(status!=="online"||showFps)&&<details className={styles.reconnect}><summary>{t("connection.diagnostics")}</summary><span>{disconnect.traceId&&`trace ${disconnect.traceId} · `}{disconnect.code} · WS {disconnect.closeCode??"—"} · pong {disconnect.pongAgeMs??"—"} ms · timer {disconnect.timerLagMs} ms · max lag {disconnect.maxTimerLagMs??"—"} ms · ping {disconnect.lastPingAgeMs??"—"} ms · buffer {disconnect.bufferedBytes??"—"} B · online {disconnect.onlineMs} ms · {new Date(disconnect.atMs).toISOString()} · frame {disconnect.lastFrameAgeMs??"—"} ms · {disconnect.visibility} · browser {disconnect.browserOnline?"online":"offline"}</span></details>}
    {status==="auth_required"&&reauthenticate&&<RoomDialog title={t("auth.title")} icon={<RoomIcon name="manage"/>}>{reauthenticate(()=>setGeneration(v=>v+1))}</RoomDialog>}
    <div className={styles.roomMain}>
      <QualityMonitor view={media.view} diagnostics={false} onEco={setEco} onNetwork={value=>{networkBad.current=value;}}/>
      {snapshot&&space?.state==="invited"&&snapshot.activity_runtime&&<SpaceInvitation key={space.id} room={room} space={space} connection={snapshot.activity_runtime.connection_id}/>}
      <div className={spaceStyles.lounge} hidden={!!joined||!!waitingTable||gossip}>
      <DecorPanel onOpenObject={toggle} selfAvatarControl={soundControl} moderateMic={moderateMic} onGossipDecor={setGossipDecor} showFps={showFps} onTableColor={setTableColor} uid={uid} eco={eco} objects={<div className={experienceStyles.objects}>
        <button type="button" className={experienceStyles.bookIcon} onClick={()=>toggle("activity")} aria-label={t("location.title")}><RoomIcon name="games"/> {t("location.title")}</button>
        <button type="button" className={experienceStyles.notebook} onClick={()=>toggle("chat")} aria-label={t("chat.title")}><RoomIcon name="chat"/> {t("experience.notebook")}</button>
        <button type="button" className={experienceStyles.assistantObject} onClick={()=>toggle("assistant")}><RoomIcon name="assistant"/> {t("experience.assistant")}</button>
        <button type="button" className={experienceStyles.stereo} onClick={()=>toggle("music")} aria-label={t("retro.music")}><RoomIcon name="music"/> {t("experience.stereo")}</button>
      </div>}
      exit={<><strong className={styles.stageRoomName}>{room.name}</strong>{snapshot?.activity_runtime?.spaces&&<button type="button" onClick={()=>toggle("activity")} aria-label={t("space.directory")} title={t("space.directory")}><RoomIcon name="locations"/></button>}<button type="button" className={styles.whoHere} onClick={()=>toggle("friends")} aria-label={t("modern.room_access")}><RoomIcon name="friends"/> {snapshot?.people.length??0}</button><Link className={styles.exit} href={`${ROOM_ROOT}/rooms#places`} aria-label={t("ui.exit_room")} title={t("ui.exit_room")}><RoomIcon name="exit"/> EXIT</Link></>}
      room={room} profiles={profiles} scale={scale} snapshot={snapshot} online={status==="online"} onDenied={onDenied} media={media.view} audio={media.audio} updateAudio={media.updateAudio} tool={["gossip","audio"].includes(tool)?"":tool} onCloseTool={()=>setTool("")}
      drawer={<><div hidden={tool!=="chat"}><ChatPanel room={room} revision={snapshot?`${snapshot.meeting_id}:${snapshot.chat_revision}`:"manual"} online={status==="online"} me={me?.id??""} onLatest={chat.latest}/></div><div hidden={tool!=="assistant"}><AssistantChat key={assistantMeeting} slug={room.slug} online={status==="online"&&!!snapshot} nameConsent={!!snapshot?.assistant_name_consent}/></div>{panel}</>}
      overlay={<>{chat.overlay}{activityInvitation&&tool!=="activity"&&<button type="button" onClick={()=>setTool("activity")}>{t("catalogue.invited")}</button>}</>} selfControls={<><MediaPanel provider={media.provider} view={media.view} audio={media.audio} blocked={soundBlocked} retrySound={()=>{setSoundBlocked(false);soundRetry.current?.();}}/><button type="button" className={styles.deviceGear} title={t("media.settings")} aria-label={t("media.settings")} onClick={()=>toggle("audio")}><RoomIcon name="manage"/></button>{!joined&&me?.location==="lounge"&&<button type="button" className={styles.deviceGear} title={"\u041f\u043e\u0441\u0435\u043a\u0440\u0435\u0442\u043d\u0438\u0447\u0430\u0442\u044c"} aria-label={"\u041f\u043e\u0441\u0435\u043a\u0440\u0435\u0442\u043d\u0438\u0447\u0430\u0442\u044c"} onClick={()=>toggle("gossip")}><RoomIcon name="friends"/></button>}</>}/>
      </div>
      {snapshot&&<Gossip selfAvatarControl={soundControl} moderateMic={moderateMic} decor={gossipDecor} onDecor={setGossipDecor} room={room} snapshot={snapshot} profiles={profiles} media={media.view} controls={<><MediaPanel provider={media.provider} view={media.view} audio={media.audio} blocked={soundBlocked} retrySound={()=>{setSoundBlocked(false);soundRetry.current?.();}}/><button type="button" className={styles.deviceGear} onClick={()=>toggle("audio")} aria-label={t("media.settings")}><RoomIcon name="manage"/></button></>} scale={scale} showFps={showFps} inviteOpen={tool==="gossip"} onClose={()=>setTool("")}/>}
      {!sceneSpace&&waitingTable&&<PreferansLobby scale={scale} spaceId={waitingTable.id} people={waitingTable.people} profiles={profiles} media={media.view} seats={waitingTable.seats} controls={null} waiting statusMessage={t(status==="auth_required"?"connection.auth_required":"space.syncing")}>{null}</PreferansLobby>}
      {sceneSnapshot&&sceneSpace&&<ActivityWorkspace moderateMic={sceneRecovering?undefined:moderateMic} recovering={sceneRecovering} showFps={showFps} key={sceneSpace.id} tableColor={tableColor} hintSend={frame=>hintTransport.current?.(frame)??false} scale={scale} room={room} snapshot={sceneSnapshot} space={sceneSpace} livePacket={scenePacket} profiles={profiles} media={media.view} onLounge={()=>{reentry.current?.leaveIntent();setWaitingTable(null);setRecovery(null);setTool("activity");}} onLeaveIntent={()=>{reentry.current?.leaveIntent();setWaitingTable(null);setRecovery(null);}} controls={<>{soundControl}<MediaPanel provider={media.provider} view={media.view} audio={media.audio} blocked={soundBlocked} retrySound={()=>{setSoundBlocked(false);soundRetry.current?.();}}/><button type="button" className={styles.deviceGear} title={t("media.settings")} aria-label={t("media.settings")} onClick={()=>toggle("audio")}><RoomIcon name="manage"/></button></>}/>}
      {tool==="audio"&&<RoomDialog title={t("space.settings_title")} icon={<RoomIcon name="manage"/>} className={styles.mediaSettingsDialog} dismissOutside onDismiss={()=>setTool("")}><RoomVideoSettings room={room} onSaved={pref=>{media.provider.current?.configureRoomVideo({...pref,gazebo:room.interior==="gazebo_v19"},true);void onRoomChange();}}/><MediaSettings provider={media.provider} view={media.view} audio={media.audio} updateAudio={media.updateAudio} people={snapshot?.people??[]} canModerate={room.can_moderate} canChannel={false} diagnostics={showFps} showFps={showFps} onShowFps={changeFps}/></RoomDialog>}
    </div>
  </div>;
}
