"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {useRouter} from "next/navigation";
import { ROOM_ROOT } from "../room-transport";
import { roomRequest, sharedRoomRead, type Room, type RoomPerson } from "../rooms/client";
import { openMeeting, type ConnectionStatus, type DisconnectDiagnostics } from "./realtime";
import { ActivityReentry, dominoRecoveryVisible, pendingExit, rememberExit, matchesExit, readLocationHint, rememberLocation } from "./activity-reentry";
import {localChatScope} from "./local-chat";
import {transitionProof} from "./transition-proof";
import {GossipReentry} from "./gossip-recovery";
import { RoomAccess } from "./RoomAccess";
import { DecorPanel } from "../decor/DecorPanel";
import { useMedia } from "../media/useMedia";
import { RoomVideoSettings } from "../media/RoomVideoSettings";
import { defaultVideoPreference } from "../media/video-policy";
import { AvatarSoundControl, MediaPanel, MediaSettings, RemoteAudio,type ModerateMic } from "../media/MediaPanel";
import {QualityMonitor} from "../experience/QualityMonitor";
import {AssistantChat} from "../assistant/AssistantChat";
import {AssistantConsentSettings} from "../assistant/AssistantConsentSettings";
import { MediaEntry } from "../media/MediaEntry";
import { RoomIcon } from "./RoomIcon";
import {RoomChats} from "./RoomChats.ru";
import {RoomRadio} from "../decor/RoomRadio.ru";
import {MusicToolbar} from "../music/MusicToolbar.ru";
import {MusicModeration} from "../music/MusicModeration.ru";
import {useChatToasts} from "./ChatToast";
import { CallFriends } from "./CallFriends";
import { Locations } from "./Locations";
import {scopeFromRoom,type RealtimeChannel} from "../activities/realtime-channel";
import {realtimeDepartureContext} from "../activities/realtime-party-model";
import {LocationNavigator,confirmRoomDeparture} from "./LocationNavigator.ru";
import { ActivityPanel } from "../activities/ActivityPanel";
import {ActivityWorkspace,SpaceInvitation,SpacePicker,UnfinishedTargetEntry} from "../activities/ActivitySpaces";
import {ActivityRecoveryBudget,dominoTurnAuthorityMissing,recoverableProjection} from "../activities/launch-defaults";
import {parseUnfinishedHash,type UnfinishedTarget} from "../activities/unfinished-target";
import PreferansLobby from "../activities/PreferansLobby.ru";
import {preloadPreferansSurface} from "../activities/ActivitySurface";
import {fatalActivityCode,firstTableReady,launchTarget,loungeScene,previewSeats,savedSetupReady} from "../activities/entry-policy";
import {RoomDialog} from "../design-system/RoomDialog";
import {RoomHeader,type NavigationTheme,type RenderRoomHeader} from "../design-system/NavigationChrome.ru";
import {RoomPanelScope,RoomSidePanel,useRoomPanelGeometry} from "../design-system/RoomSidePanel.ru";
import {resolveRoomTheme,roomPresentation,roomThemeStyle} from "../design-system/room-theme";
import {activityName} from "../activities/client-adapters";
import {acceptPacket,packetFor,recoveryScene,recoveryFor,type RecoveryScene,type ActivityUpdate} from "../activities/live-projection";
import {Gossip} from "./Gossip.ru";
import type {DecorView} from "../decor/types";
import spaceStyles from "../activities/activity-space.module.css";
import { t } from "./helpers";
import type { Snapshot } from "./types";
import styles from "./social.module.css";

export function MeetingPanel({uid,room,profiles,onProfiles,scale,onDenied,onRoomChange,invite,reauthenticate,navigationTheme="warm",navigationReduced,navigationPreferences}:{navigationTheme?:NavigationTheme;navigationReduced?:boolean;navigationPreferences?:ReactNode;reauthenticate?:(onSuccess:()=>void)=>ReactNode;uid:string;room:Room;profiles:RoomPerson[];onProfiles:(people:RoomPerson[])=>void;scale:number;onDenied:()=>void;onRoomChange:()=>Promise<void>;invite:ReactNode}) {
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[status,setStatus]=useState<ConnectionStatus>("connecting"),[code,setCode]=useState(""),[generation,setGeneration]=useState(0),[tool,setTool]=useState("");
  // One owner for room tools, including chat and music; visibility never owns audio.
  const chatOpen=tool==="chat",radioOpen=tool==="music";
  const router=useRouter();
  const roomShellRef=useRef<HTMLDivElement>(null),roomMainRef=useRef<HTMLDivElement>(null);
  useRoomPanelGeometry(roomShellRef,roomMainRef);
  const [locationPanelKey,setLocationPanelKey]=useState<string|null>(null);
  const [musicPlaying,setMusicPlaying]=useState(false);
  const [unfinishedTarget,setUnfinishedTarget]=useState<UnfinishedTarget|null>(null);
  useEffect(()=>{let active=true;const sync=()=>{const target=parseUnfinishedHash(window.location.hash);queueMicrotask(()=>{if(active)setUnfinishedTarget(target);});};sync();window.addEventListener("hashchange",sync);window.addEventListener("popstate",sync);return()=>{active=false;window.removeEventListener("hashchange",sync);window.removeEventListener("popstate",sync);};},[room.id,uid]);
  const dismissUnfinished=useCallback(()=>{if(parseUnfinishedHash(window.location.hash))window.history.replaceState(window.history.state,"",window.location.pathname+window.location.search);setUnfinishedTarget(null);},[]);
  const media=useMedia();
  const roomVideoMode=room.video_preferences?.mode??defaultVideoPreference.mode;
  const roomVideoFallback=room.video_preferences?.fallback??defaultVideoPreference.fallback;
  useEffect(()=>{media.provider.current?.configureRoomVideo({mode:roomVideoMode,fallback:roomVideoFallback,gazebo:room.interior==="gazebo_v19"});},[media.provider,roomVideoMode,roomVideoFallback,room.interior]);
  const reentry=useRef<ActivityReentry|null>(null);
  const gossipReentry=useRef<GossipReentry|null>(null);
  const [reentryFailed,setReentryFailed]=useState(false),[disconnect,setDisconnect]=useState<DisconnectDiagnostics|null>(null);
  const [livePacket,setLivePacket]=useState<ActivityUpdate|null>(null);
  const [realtimeChannel,setRealtimeChannel]=useState<RealtimeChannel|null>(null);
  const [recovery,setRecovery]=useState<RecoveryScene|null>(null);
  const [waitingTable,setWaitingTable]=useState<{id:string;people:Snapshot["people"];seats:string[]}|null>(null);
  const [loungeLaunchId,setLoungeLaunchId]=useState<string|null>(null);
  const observedPreferansId=useRef<string|null>(null);
  const confirmedActivityId=useRef<string|null>(null);
  const latestRoomSnapshot=useRef<Snapshot|null>(null);
  const explicitDominoExit=useRef<string|null>(null);
  const explicitExitScope=useRef<string|null>(null);
  const [exitRestoring,setExitRestoring]=useState(false);
  const exitKey=`sameplace:domino-exit:${uid}:${room.id}`;
  const locationKey=`sameplace:location:${uid}:${room.id}`;
  const gossipKey=`sameplace:gossip-recovery:${uid}:${room.id}`;
  const [reconnectPending,setReconnectPending]=useState(false);
  const [preferansChunk,setPreferansChunk]=useState<"loading"|"ready"|"error">("loading");
  const [soundBlocked,setSoundBlocked]=useState(false),[assistantMeeting,setAssistantMeeting]=useState("");
  const soundRetry=useRef<(()=>void)|null>(null);
  const onSoundBlocked=useCallback(()=>setSoundBlocked(true),[]);
  const [showFps,setShowFps]=useState(false);
  const [eco,setEco]=useState(false);
  const [dominoVisit,setDominoVisit]=useState(false);
  const networkBad=useRef(false);
  // Diagnostics are opt-in for the current room visit, not inherited from an older visit.
  function changeFps(value:boolean){setShowFps(value);}

  const hintTransport=useRef<((frame:object)=>boolean)|null>(null);
  const [tableColor,setTableColor]=useState<string|null>(null);
  const [gossipDecor,setGossipDecor]=useState<DecorView|null>(null);
  const mediaCallbacks=useRef(media);useEffect(()=>{mediaCallbacks.current=media;},[media]);
  const callbacks=useRef({onDenied,onRoomChange});useEffect(()=>{callbacks.current={onDenied,onRoomChange};},[onDenied,onRoomChange]);
  useEffect(()=>{
    const controller=new ActivityReentry((target,link,signal,existingOnly,transition)=>roomRequest(`rooms/${room.slug}/activity/space`,{action:"join",space_id:target,connection_id:link,transition,...(existingOnly?{existing_only:true}:{})},signal),()=>{rememberLocation(sessionStorage,locationKey,null);setReentryFailed(true);setWaitingTable(null);setRecovery(null);setLoungeLaunchId(null);observedPreferansId.current=null;confirmedActivityId.current=null;setReconnectPending(false);setDominoVisit(false);setTool("activity");});
    reentry.current=controller;
    const hint=readLocationHint(sessionStorage,locationKey);
    if(hint&&!pendingExit(sessionStorage,exitKey)){controller.restoreHint(hint.id,hint.existingOnly);confirmedActivityId.current=hint.id;}
    return()=>{controller.dispose();reentry.current=null;};
  },[uid,room.slug,room.id,locationKey,exitKey]);
  useEffect(()=>{
    const controller=reentry.current;
    let lastMeeting="",lastRoom=-1;let latest:Snapshot|null=null;let recovering=!!confirmedActivityId.current;
    let queuedExit=pendingExit(sessionStorage,exitKey), attemptedExit="", active=true;
    const exitAbort=new AbortController();
    const privateReturn=new GossipReentry(sessionStorage,gossipKey,(recoveryId,transition,signal)=>roomRequest(`rooms/${room.slug}/location/recover_gossip`,{request_id:transition.request_id,recovery_id:recoveryId,transition},signal));
    gossipReentry.current=privateReturn;
    const close=openMeeting(room.slug,room.id,{
      snapshot:value=>{
        if(lastRoom!==-1&&(lastMeeting!==value.meeting_id||lastRoom!==value.room_revision))void callbacks.current.onRoomChange();
        lastMeeting=value.meeting_id;lastRoom=value.room_revision;setAssistantMeeting(value.meeting_id);latest=value;latestRoomSnapshot.current=value;
        mediaCallbacks.current.provider.current?.applyRoomScope(value.media_scope,value.meeting_id,value.sequence);setLivePacket(old=>packetFor(old,value));setSnapshot(value);
        const runtime=value.activity_runtime;
        const nextSpace=runtime?.space;
        const scope=localChatScope(value);
        const joinedId=nextSpace?.state==="joined"?nextSpace.id:null;
        const self=value.people.find(p=>p.self);
        const pendingProposal=!!self&&value.proposals.some(p=>p.responses[self.id]==="pending");
        if(privateReturn.observe({source:scope,raw:value.gossip_recovery,blocked:!!nextSpace||pendingProposal||!!queuedExit||!!explicitDominoExit.current})||scope?.locationId==="gossip"){
          controller?.cancel();rememberLocation(sessionStorage,locationKey,null);confirmedActivityId.current=null;
          recovering=false;setReconnectPending(false);setWaitingTable(null);setRecovery(null);setLoungeLaunchId(null);setDominoVisit(false);
        }
        if(!scope||(joinedId&&scope.locationId!==joinedId)){
          controller?.cancel();rememberLocation(sessionStorage,locationKey,null);confirmedActivityId.current=null;
          if(recovering)setReentryFailed(true);
          recovering=false;setReconnectPending(false);setWaitingTable(null);setRecovery(null);setLoungeLaunchId(null);setDominoVisit(false);return;
        }
        if(queuedExit&&explicitDominoExit.current!==queuedExit&&!pendingExit(sessionStorage,exitKey))queuedExit=null;
        const leavingId=explicitDominoExit.current??queuedExit;
        // A successful explicit leave is acknowledged by the authoritative roster.
        // Do not re-arm a reconnect from an old joined snapshot in the meantime.
        const sameExit=leavingId&&joinedId===leavingId&&(explicitDominoExit.current===leavingId
          ?explicitExitScope.current===`${scope.meetingId}:${scope.membershipId}`
          :matchesExit(sessionStorage,exitKey,leavingId,scope));
        if(leavingId&&!sameExit){
          explicitDominoExit.current=null;explicitExitScope.current=null;queuedExit=null;rememberExit(sessionStorage,exitKey,null);setExitRestoring(false);controller?.cancel();
        }
        if(joinedId&&(joinedId===explicitDominoExit.current||joinedId===queuedExit||controller?.isLeaving(joinedId))){
          controller?.leaveIntent(joinedId);confirmedActivityId.current=null;observedPreferansId.current=null;recovering=false;
          setReconnectPending(false);setDominoVisit(false);setWaitingTable(null);setRecovery(null);setLoungeLaunchId(null);
          // Only a queued exit from a previous transport/visit is sent here; the
          // live workspace owns the ordinary leave request. One attempt per link.
          if(queuedExit===joinedId&&runtime?.connection_id&&attemptedExit!==runtime.connection_id){
            const transition=transitionProof(value,crypto.randomUUID());
            if(!transition){setReentryFailed(true);return;}
            attemptedExit=runtime.connection_id;setExitRestoring(true);
            void roomRequest(`rooms/${room.slug}/activity/space`,{action:"leave",space_id:joinedId,connection_id:runtime.connection_id,transition},exitAbort.signal).catch(()=>{
              if(active&&!exitAbort.signal.aborted){setExitRestoring(false);setReentryFailed(true);}
            });
          }
          return;
        }
        const previousSpaceId=observedPreferansId.current;
        const pendingReconnect=recovering&&!!confirmedActivityId.current;
        if(!pendingReconnect)recovering=false;
        setLoungeLaunchId(old=>launchTarget(previousSpaceId,old,nextSpace,pendingReconnect));
        if(nextSpace||!recovering)observedPreferansId.current=nextSpace?.module.module_id==="preferans"?nextSpace.id:null;
        if(nextSpace?.state==="joined"){
          confirmedActivityId.current=nextSpace.id;
          rememberLocation(sessionStorage,locationKey,{id:nextSpace.id,existingOnly:nextSpace.activity_id===null});
        }
        else if(nextSpace||!recovering){confirmedActivityId.current=null;recovering=false;rememberLocation(sessionStorage,locationKey,null);}
        if(nextSpace||!recovering){setReconnectPending(false);setDominoVisit(nextSpace?.state==="joined"&&nextSpace.module.module_id==="domino"&&!!nextSpace.activity_id);}
        if(runtime?.space?.state==="joined"){
          setReentryFailed(false);recovering=false;
          const child=runtime.space;
          if(child.module.module_id==="preferans"&&value.people.find(p=>p.self)?.location==="table"){
            const people=value.people.filter(p=>child.members.includes(p.id));
            setWaitingTable(old=>({id:child.id,people,seats:previewSeats(child.predeal?.order?.length?child.predeal.order:child.activity_id&&old?.id===child.id?old.seats:undefined,people)}));
          }else setWaitingTable(null);
        }else if(!recovering){setWaitingTable(null);setRecovery(null);}
        controller?.observe({connection:runtime?.connection_id,child:runtime?.space,source:scope});
      },
      activity:value=>{setLivePacket(old=>acceptPacket(old,value,latest));if(latest&&packetFor(value,latest)){
        const safe=recoveryScene(value,latest);if(safe)setRecovery(safe);else if(fatalActivityCode(value.code)){rememberLocation(sessionStorage,locationKey,null);controller?.cancel();setRecovery(null);setWaitingTable(null);setLoungeLaunchId(null);observedPreferansId.current=null;confirmedActivityId.current=null;setReconnectPending(false);setDominoVisit(false);}
      }if(packetFor(value,latest)&&value.session&&value.view?.module.module_id==="preferans"){const seats=value.session.seats.map(s=>s.participant_id).filter((id):id is string=>typeof id==="string");setWaitingTable(old=>old?.id===value.space_id?{...old,seats}:old);}},
      status:(value,reason)=>{setStatus(value);setCode(reason??"");if(value!=="online"){if(value==="disabled")privateReturn.forget();else privateReturn.disconnected();if(value==="disabled"){rememberLocation(sessionStorage,locationKey,null);controller?.cancel();setWaitingTable(null);setRecovery(null);setLoungeLaunchId(null);observedPreferansId.current=null;confirmedActivityId.current=null;setReconnectPending(false);setDominoVisit(false);}else{if(explicitDominoExit.current)queuedExit=explicitDominoExit.current;controller?.disconnected();recovering=!!confirmedActivityId.current;setReconnectPending(recovering);}latest=null;latestRoomSnapshot.current=null;setLivePacket(null);setSnapshot(null);}},
      diagnostics:setDisconnect,
      networkBad:()=>networkBad.current,
      denied:()=>{privateReturn.forget();rememberLocation(sessionStorage,locationKey,null);controller?.cancel();setWaitingTable(null);setRecovery(null);setLoungeLaunchId(null);observedPreferansId.current=null;confirmedActivityId.current=null;setReconnectPending(false);setDominoVisit(false);latest=null;latestRoomSnapshot.current=null;setLivePacket(null);setSnapshot(null);callbacks.current.onDenied();},
      realtimeChannel:setRealtimeChannel,
      media:frame=>mediaCallbacks.current.receive(frame),transport:send=>{hintTransport.current=send;mediaCallbacks.current.transport(send);}
    });
    return()=>{active=false;latestRoomSnapshot.current=null;exitAbort.abort();privateReturn.dispose();gossipReentry.current=null;controller?.disconnected();close();};
  },[uid,room.slug,room.id,generation,exitKey,locationKey,gossipKey]);
  const presenceKey=snapshot?.people.map(p=>p.id).sort().join(":")??"";
  useEffect(()=>{if(!presenceKey)return;const abort=new AbortController();void sharedRoomRead<{people:RoomPerson[]}>(`rooms/${room.slug}/people_profiles`,[uid,room.id,room.version,presenceKey,snapshot?.meeting_id,generation],abort.signal).then(data=>{if(!abort.signal.aborted)onProfiles(data.people);}).catch(()=>{/* A transient profile fetch must not erase seated names. */});return()=>abort.abort();},[uid,room.id,room.slug,room.version,presenceKey,snapshot?.meeting_id,generation,onProfiles]);
  const me=snapshot?.people.find(p=>p.self);
  const activityInvitation=snapshot?.activity_runtime?.invitation;
  const space=snapshot?.activity_runtime?.space;
  const invitedSpace=space?.state==="invited"?space:snapshot?.activity_runtime?.pending_space;
  const joined=space?.state==="joined"?space:null;
  const activePacket=packetFor(livePacket,snapshot);
  const deniedActivity=!!space&&fatalActivityCode(activePacket?.code);
  // Two bounded retries per incident. A fresh socket alone cannot reset the budget.
  const automaticRecovery=useRef(new ActivityRecoveryBudget());
  const liveActivity=joined?.activity_id??null;
  const recoveryScope=liveActivity&&snapshot&&joined?JSON.stringify([snapshot.room_id,snapshot.meeting_id,joined.id,liveActivity]):null;
  const projectionGap=!!liveActivity&&!!snapshot?.activity_runtime?.live_views&&recoverableProjection(activePacket?.code)&&(!activePacket?.view||!!activePacket.code||activePacket.runtime_revision!==snapshot.activity_runtime.revision||dominoTurnAuthorityMissing(activePacket.view));
  const mayAutoRecover=!!recoveryScope&&!deniedActivity&&status==="online"&&recoverableProjection(activePacket?.code);
  // Publish only committed policy. Both recovery timers share one stable callback;
  // do not close over mutable projection-derived render values in useCallback.
  const recoveryPolicy=useRef<{scope:string|null;enabled:boolean}>({scope:null,enabled:false});
  useLayoutEffect(()=>{
    recoveryPolicy.current={scope:recoveryScope,enabled:mayAutoRecover};
    return()=>{recoveryPolicy.current={scope:null,enabled:false};};
  },[recoveryScope,mayAutoRecover]);
  const recoverAutomatically=useCallback(()=>{
    const {scope,enabled}=recoveryPolicy.current;
    const current=latestRoomSnapshot.current,space=current?.activity_runtime?.space;
    if(!enabled||!scope||document.visibilityState!=="visible"||explicitDominoExit.current||!current||space?.state!=="joined"||JSON.stringify([current.room_id,current.meeting_id,space.id,space.activity_id])!==scope)return;
    if(automaticRecovery.current.take(scope,Date.now()))setGeneration(v=>v+1);
  },[]);
  useEffect(()=>{
    const gate=automaticRecovery.current;
    const healthy=mayAutoRecover&&!projectionGap;
    gate.observe(recoveryScope,healthy,Date.now());
    if(!mayAutoRecover||!recoveryScope)return;
    if(healthy){const timer=setTimeout(()=>gate.observe(recoveryScope,true,Date.now()),20050);return()=>clearTimeout(timer);}
    const delay=gate.delay(recoveryScope,Date.now());if(delay===null)return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const schedule=()=>{clearTimeout(timer);if(document.visibilityState==="visible")timer=setTimeout(recoverAutomatically,Math.max(12000,gate.delay(recoveryScope,Date.now())??0));};
    schedule();document.addEventListener("visibilitychange",schedule);
    return()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",schedule);};
  },[recoveryScope,projectionGap,mayAutoRecover,recoverAutomatically]);
  const retained=!deniedActivity&&(!snapshot||joined||reconnectPending)?recoveryFor(recovery,waitingTable?.id??null,snapshot):null;
  const sceneRecovering=!!retained&&(!joined||!activePacket?.view||!!activePacket.code)&&!deniedActivity;
  const sceneSnapshot=sceneRecovering?(joined?snapshot:retained?.snapshot):snapshot;
  const sceneSpace=deniedActivity?null:joined??(sceneRecovering?retained?.snapshot.activity_runtime?.space:null);
  const scenePacket=sceneRecovering?retained?.packet:activePacket;
  const firstReady=preferansChunk==="ready"&&(firstTableReady(joined,activePacket,snapshot?.activity_runtime?.revision)||savedSetupReady(joined,activePacket,snapshot?.activity_runtime?.revision));
  const inLounge=!!joined&&!deniedActivity&&me?.location==="lounge";
  const recoveringLaunch=!joined&&reconnectPending;
  const dominoRecovery=dominoRecoveryVisible(dominoVisit,status,reconnectPending,!!joined,deniedActivity,reentryFailed);
  function clearLeaveIntent(expectedId?:string){
    if(!expectedId)gossipReentry.current?.forget();
    const current=latestRoomSnapshot.current;
    const child=current?.activity_runtime?.space;
    const id=current?(child?.state==="joined"?child.id:null):confirmedActivityId.current;
    if(expectedId&&id!==expectedId)return;
    rememberLocation(sessionStorage,locationKey,null);
    if(id){const scope=localChatScope(current);explicitDominoExit.current=id;explicitExitScope.current=scope?.locationId===id?`${scope.meetingId}:${scope.membershipId}`:null;rememberExit(sessionStorage,exitKey,id,scope);}
    reentry.current?.leaveIntent(id??undefined);setWaitingTable(null);setRecovery(null);setLoungeLaunchId(null);observedPreferansId.current=null;confirmedActivityId.current=null;setReconnectPending(false);setDominoVisit(false);
  }
  function rejectLeaveIntent(id:string,connection:string){
    const current=latestRoomSnapshot.current,runtime=current?.activity_runtime,child=runtime?.space;
    const scope=localChatScope(current);
    if(explicitDominoExit.current!==id||runtime?.connection_id!==connection||child?.state!=="joined"||child.id!==id||!scope||scope.locationId!==id||explicitExitScope.current!==`${scope.meetingId}:${scope.membershipId}`)return;
    explicitDominoExit.current=null;explicitExitScope.current=null;rememberExit(sessionStorage,exitKey,null);setExitRestoring(false);
    confirmedActivityId.current=id;rememberLocation(sessionStorage,locationKey,{id,existingOnly:child.activity_id===null});
    reentry.current?.cancel();reentry.current?.observe({connection,child,source:scope});
  }
  const loungeSnapshot=loungeScene(snapshot,joined,inLounge||deniedActivity);
  useEffect(()=>{if(firstReady&&joined?.id===loungeLaunchId)queueMicrotask(()=>setLoungeLaunchId(old=>old===joined?.id?null:old));},[firstReady,joined?.id,loungeLaunchId]);
  useEffect(()=>{if(space?.module.module_id!=="preferans")return;let active=true;void preloadPreferansSurface().then(ok=>{if(active)setPreferansChunk(ok?"ready":"error");});return()=>{active=false;};},[space?.module.module_id]);
  function retryPreferansChunk(){setPreferansChunk("loading");void preloadPreferansSurface().then(ok=>setPreferansChunk(ok?"ready":"error"));}
  const gossip=me?.location==="gossip"&&!joined;
  // A stored recovery, another activity or gossip takes precedence. Never force departure.
  const targetVisible=!!unfinishedTarget&&status==="online"&&!!snapshot&&me?.location==="lounge"&&localChatScope(snapshot)?.locationId==="lounge"&&!!snapshot.activity_runtime?.spaces&&!space&&!invitedSpace&&!reconnectPending&&!dominoRecovery&&!exitRestoring&&!reentryFailed&&!waitingTable&&!recoveringLaunch;
  useEffect(()=>{if(!unfinishedTarget||!joined)return;let active=true;queueMicrotask(()=>{if(active)dismissUnfinished();});return()=>{active=false;};},[unfinishedTarget,joined,dismissUnfinished]);
  const shownInvitation=useRef<string|null>(null);
  useEffect(()=>{if(!activityInvitation||shownInvitation.current===activityInvitation)return;shownInvitation.current=activityInvitation;queueMicrotask(()=>setTool("activity"));},[activityInvitation]);
  useEffect(()=>{if(inLounge)queueMicrotask(()=>setTool(old=>old==="activity"||old==="preferans"?"":old));},[inLounge]);
  const chat=useChatToasts(snapshot?.meeting_id,status==="online",me?.id);
  const detail=code==="AUTH_REQUIRED"?t("error.AUTH_REQUIRED"):code==="OTHER_MEETING"?t("connection.other_meeting"):code==="TAB_LIMIT"?t("connection.tab_limit"):code==="WAIT_CAPACITY"?t("connection.wait_capacity"):code==="TICKET_TIMEOUT"?t("connection.ticket_timeout"):code==="SNAPSHOT_TIMEOUT"?t("connection.snapshot_timeout"):code;
  const locationScope=localChatScope(snapshot);
  const locationsOpen=tool==="locations"&&!!locationScope&&locationPanelKey===locationScope.key;
  function toggle(value:string){
    if(value==="locations"){setLocationPanelKey(locationScope?.key??null);setTool(locationsOpen?"":"locations");return;}
    if((value==="activity"||value==="preferans")&&(joined||gossip))return;
    setTool(old=>old===value?"":value);
  }
  const moderateMic:ModerateMic|undefined=status==="online"&&room.can_moderate?(target,muted)=>media.provider.current?.moderate(target,muted):undefined;
  const soundControl=<AvatarSoundControl audio={media.audio} updateAudio={media.updateAudio}/>;
  const launchOverlay=!!snapshot?.activity_runtime?.spaces&&(tool==="activity"||tool==="preferans")&&!joined;
  const panel=joined&&(!inLounge||tool==="activity"||tool==="preferans")?null:launchOverlay?null:tool==="activity"||tool==="preferans"?<>{snapshot&&me&&<Locations room={room} snapshot={snapshot}/>}{snapshot?.activity_runtime&&me?<ActivityPanel key={`${snapshot.meeting_id}:${snapshot.activity_runtime.connection_id}`} room={room} snapshot={snapshot} onLounge={()=>setTool("")}/>:<section className={styles.panel}><h3>{t("activity.panel")}</h3><button type="button" disabled>{t("location.title")}</button><p role="status">{t(snapshot?"activity.runtime_missing":"activity.realtime_required")}</p></section>}</>:tool==="friends"?<><RoomAccess room={room} profiles={profiles} snapshot={snapshot} invite={invite} changed={onRoomChange}/>{room.can_invite&&<CallFriends room={room} online={status==="online"} people={snapshot?.people??[]}/>}</>:
    null;
  const available=status==="online"&&!!snapshot&&!!me&&!dominoRecovery&&!exitRestoring&&!deniedActivity;
  const workspaceHeader=!!(!dominoRecovery&&!exitRestoring&&!recoveringLaunch&&sceneSnapshot&&sceneSpace&&!inLounge);
  const themeWaiting=!deniedActivity&&!sceneSpace&&!!waitingTable&&!recoveringLaunch;
  const presentation=roomPresentation({blocked:deniedActivity||exitRestoring||recoveringLaunch&&!dominoRecovery,dominoRecovery,workspace:workspaceHeader,waiting:themeWaiting,inLounge,locationId:locationScope?.locationId});
  const roomTheme=resolveRoomTheme({site:navigationTheme,roomId:room.id,decor:gossipDecor,presentation,moduleId:dominoRecovery?"domino":workspaceHeader?sceneSpace?.module.module_id:themeWaiting?"preferans":undefined,reduced:navigationReduced});
  function exitRoom(){
    const id=joined?.activity_id??confirmedActivityId.current??(dominoVisit?"pending":null);
    const packet=activePacket?.runtime_revision===snapshot?.activity_runtime?.revision&&!activePacket?.code?activePacket:null;
    if(!confirmRoomDeparture(id,packet?.session?.lifecycle,packet?.view?.role))return;
    gossipReentry.current?.forget();clearLeaveIntent();router.push(`${ROOM_ROOT}/rooms#places`);
  }
  const renderHeader:RenderRoomHeader=(title,context,exit,exitDisabled)=> <RoomHeader theme={navigationTheme} reduced={navigationReduced} title={title} social={!workspaceHeader&&!waitingTable&&!dominoVisit&&!dominoRecovery&&!exitRestoring&&!recoveringLaunch} context={context} preferences={navigationPreferences} overlay={!workspaceHeader&&available&&!waitingTable&&!recoveringLaunch} locations={<button type="button" data-nav-context-button="true" aria-label={"\u041b\u043e\u043a\u0430\u0446\u0438\u0438"} title={"\u041b\u043e\u043a\u0430\u0446\u0438\u0438"} disabled={!available||!locationScope} aria-expanded={locationsOpen} onClick={()=>toggle("locations")}><RoomIcon name="locations"/><span data-room-action-label="true">{"\u041b\u043e\u043a\u0430\u0446\u0438\u0438"}</span></button>} activities={{open:tool==="activity"||tool==="preferans",run:()=>toggle("activity"),disabled:!available||!!joined||gossip,count:activityInvitation?1:undefined,unavailable:joined||gossip?"\u0410\u043a\u0442\u0438\u0432\u043d\u043e\u0441\u0442\u0438 \u0434\u043e\u0441\u0442\u0443\u043f\u043d\u044b \u0438\u0437 \u0433\u043e\u0441\u0442\u0438\u043d\u043e\u0439":undefined}} assistant={{open:tool==="assistant"&&!gossip,run:()=>toggle("assistant"),disabled:!available||gossip}} chat={{open:chatOpen,run:()=>toggle("chat"),disabled:!available,count:chat.unread}} music={<MusicToolbar open={radioOpen} toggle={()=>toggle("music")} preferences={media.audio} update={media.updateAudio} disabled={!available} playing={available&&musicPlaying}/>} exit={exit??exitRoom} exitDisabled={exitDisabled}/>;
  const fallbackTitle=dominoRecovery||dominoVisit&&!sceneSpace?"\u0414\u041e\u041c\u0418\u041d\u041e":gossip?"\u0423\u0435\u0434\u0438\u043d\u0435\u043d\u0438\u0435":!inLounge&&sceneSpace?activityName(sceneSpace.module.module_id):waitingTable&&!inLounge?t("space.game_title"):room.name;
  const loungeContext=available&&!gossip&&!joined?<button type="button" data-nav-context-button="true" onClick={()=>toggle("friends")} aria-expanded={tool==="friends"} aria-label={t("modern.room_access")} title={t("modern.room_access")}><RoomIcon name="friends"/><span data-room-action-label="true">{t("modern.room_access")}</span></button>:null;
  return <div ref={roomShellRef} className={styles.meetingShell} data-unified-room-chrome="true" data-room-reduced={navigationReduced===true} data-room-theme={roomTheme.id} data-room-theme-source={roomTheme.source} style={roomThemeStyle(roomTheme) as CSSProperties}>
    {!workspaceHeader&&renderHeader(fallbackTitle,loungeContext)}
    <MediaEntry provider={media.provider} view={media.view} audio={media.audio}/>
    {targetVisible&&unfinishedTarget&&snapshot&&<UnfinishedTargetEntry key={`${unfinishedTarget.spaceId}:${unfinishedTarget.binding}`} room={room} snapshot={snapshot} target={unfinishedTarget} onDismiss={dismissUnfinished}/>}
    <RemoteAudio view={media.view} audio={media.audio} retryRef={soundRetry} onBlocked={onSoundBlocked}/>
    {status!=="online"&&!dominoRecovery&&<div className={styles.reconnect} role="status"><span>{t(`connection.${status}`)} {detail}</span><button type="button" onClick={()=>setGeneration(v=>v+1)}>{t("connection.retry")}</button></div>}
    {reentryFailed&&<div className={styles.reconnect} role="status"><span>{t("space.reentry_failed")}</span><button type="button" onClick={()=>setReentryFailed(false)}>{t("company.close")}</button></div>}
    {disconnect&&!dominoRecovery&&(status!=="online"||showFps)&&<details className={styles.reconnect}><summary>{t("connection.diagnostics")}</summary><span>{disconnect.traceId&&`trace ${disconnect.traceId} · `}{disconnect.code} · WS {disconnect.closeCode??"—"} · pong {disconnect.pongAgeMs??"—"} ms · timer {disconnect.timerLagMs} ms · max lag {disconnect.maxTimerLagMs??"—"} ms · ping {disconnect.lastPingAgeMs??"—"} ms · buffer {disconnect.bufferedBytes??"—"} B · online {disconnect.onlineMs} ms · {new Date(disconnect.atMs).toISOString()} · frame {disconnect.lastFrameAgeMs??"—"} ms · {disconnect.visibility} · browser {disconnect.browserOnline?"online":"offline"}</span></details>}
    {status==="auth_required"&&reauthenticate&&<RoomDialog title={t("auth.title")} icon={<RoomIcon name="manage"/>}>{reauthenticate(()=>setGeneration(v=>v+1))}</RoomDialog>}
    <div ref={roomMainRef} className={styles.roomMain} data-room-panel-host="true" data-domino-recovery={dominoRecovery||exitRestoring&&!deniedActivity}>
      <RoomPanelScope.Provider value={JSON.stringify([uid,room.id,snapshot?.meeting_id??null,locationScope?.key??null])}>
      {(dominoRecovery||exitRestoring&&!deniedActivity)&&<div className={styles.dominoRecovery} role="status"><strong>{exitRestoring?"\u0412\u043e\u0437\u0432\u0440\u0430\u0449\u0430\u0435\u043c\u0441\u044f \u0432 \u0433\u043e\u0441\u0442\u0438\u043d\u0443\u044e":""}{!exitRestoring&&`${t("connection.degraded")}…`}</strong></div>}
      <QualityMonitor view={media.view} diagnostics={false} overlay={dominoVisit&&!dominoRecovery} onEco={setEco} onNetwork={value=>{networkBad.current=value;}}/>
      {snapshot&&invitedSpace?.state==="invited"&&snapshot.activity_runtime&&<SpaceInvitation key={invitedSpace.id} room={room} space={invitedSpace} snapshot={snapshot} connection={snapshot.activity_runtime.connection_id} organizerPending={invitedSpace.organizer_id===me?.id}/>}
      {launchOverlay&&snapshot&&!dominoRecovery&&!exitRestoring&&!deniedActivity&&!invitedSpace&&<SpacePicker key={tool} room={room} snapshot={snapshot} initialChoice={tool==="preferans"?"preferans":""} onDismiss={()=>setTool("")} onInvited={()=>setTool("")}/>}
      <div className={spaceStyles.lounge} hidden={!deniedActivity&&!inLounge&&!recoveringLaunch&&(!!joined||!!waitingTable||gossip)}>
      <DecorPanel sharedRadio onOpenObject={toggle} selfAvatarControl={soundControl} moderateMic={moderateMic} onGossipDecor={setGossipDecor} showFps={showFps} onTableColor={setTableColor} uid={uid} eco={eco} sharedTools
      room={room} profiles={profiles} scale={scale} snapshot={snapshot} presentationSnapshot={loungeSnapshot} online={status==="online"} onDenied={onDenied} media={media.view} audio={media.audio} updateAudio={media.updateAudio} tool={launchOverlay||["gossip","audio","chat","music"].includes(tool)?"":tool} onCloseTool={()=>setTool("")}
      overlay={<>{chat.overlay}{activityInvitation&&tool!=="activity"&&<button type="button" onClick={()=>setTool("activity")}>{t("catalogue.invited")}</button>}</>} selfControls={<><MediaPanel provider={media.provider} view={media.view} audio={media.audio} blocked={soundBlocked} retrySound={()=>{setSoundBlocked(false);soundRetry.current?.();}}/><button type="button" className={styles.deviceGear} title={t("media.settings")} aria-label={t("media.settings")} onClick={()=>toggle("audio")}><RoomIcon name="manage"/></button>{!joined&&me?.location==="lounge"&&<button type="button" className={styles.deviceGear} title={"\u041f\u043e\u0441\u0435\u043a\u0440\u0435\u0442\u043d\u0438\u0447\u0430\u0442\u044c"} aria-label={"\u041f\u043e\u0441\u0435\u043a\u0440\u0435\u0442\u043d\u0438\u0447\u0430\u0442\u044c"} onClick={()=>toggle("gossip")}><RoomIcon name="friends"/></button>}</>}/>
      </div>
      {snapshot&&<Gossip unifiedNavigation onLeaveIntent={()=>gossipReentry.current?.forget()} selfAvatarControl={soundControl} moderateMic={moderateMic} decor={gossipDecor} onDecor={setGossipDecor} room={room} snapshot={snapshot} profiles={profiles} media={media.view} controls={<><MediaPanel provider={media.provider} view={media.view} audio={media.audio} blocked={soundBlocked} retrySound={()=>{setSoundBlocked(false);soundRetry.current?.();}}/><button type="button" className={styles.deviceGear} onClick={()=>toggle("audio")} aria-label={t("media.settings")}><RoomIcon name="manage"/></button></>} scale={scale} showFps={showFps} inviteOpen={tool==="gossip"} onClose={()=>setTool("")}/>}
      {!deniedActivity&&!sceneSpace&&waitingTable&&!recoveringLaunch&&<section className={spaceStyles.workspace} data-activity-workspace="true"><PreferansLobby slug={room.slug} tableColor={tableColor} connected={false} scale={scale} spaceId={waitingTable.id} people={waitingTable.people} profiles={profiles} media={media.view} seats={waitingTable.seats} controls={null} waiting statusMessage={t(status==="auth_required"?"connection.auth_required":"space.syncing")}>{null}</PreferansLobby></section>}
      {deniedActivity&&<p role="alert" className={styles.reconnect}>{t("error.ACCESS_DENIED")}</p>}
      {recoveringLaunch&&!dominoRecovery&&<p role="status" className={styles.reconnect}>{t("space.syncing")}</p>}
      {!dominoRecovery&&!exitRestoring&&!recoveringLaunch&&sceneSnapshot&&sceneSpace&&<ActivityWorkspace renderHeader={renderHeader} realtimeChannel={realtimeChannel} audio={media.audio} inLounge={inLounge} entryChunkError={preferansChunk==="error"} retryEntryChunk={retryPreferansChunk} retryLiveEntry={()=>setGeneration(v=>v+1)} recoverAutomatically={recoverAutomatically} moderateMic={sceneRecovering?undefined:moderateMic} recovering={sceneRecovering} showFps={showFps} key={sceneSpace.id} tableColor={tableColor} hintSend={frame=>hintTransport.current?.(frame)??false} scale={scale} room={room} snapshot={sceneSnapshot} space={sceneSpace} livePacket={scenePacket} profiles={profiles} media={media.view} onLounge={()=>setTool("activity")} onLeaveIntent={()=>clearLeaveIntent(sceneSpace.id)} onLeaveRejected={rejectLeaveIntent} controls={<>{soundControl}<MediaPanel provider={media.provider} view={media.view} audio={media.audio} blocked={soundBlocked} retrySound={()=>{setSoundBlocked(false);soundRetry.current?.();}}/><button type="button" className={styles.deviceGear} title={t("media.settings")} aria-label={t("media.settings")} onClick={()=>toggle("audio")}><RoomIcon name="manage"/></button></>}/>}
      {available&&snapshot&&locationScope&&<LocationNavigator snapshot={snapshot} room={room} open={locationsOpen} onClose={()=>setTool(old=>old==="locations"?"":old)} packet={activePacket?.runtime_revision===snapshot.activity_runtime?.revision&&!activePacket?.code?activePacket:null} onCatalogue={()=>setTool("activity")} onLeaveIntent={()=>clearLeaveIntent(joined?.id)} onGossipLeaveIntent={()=>gossipReentry.current?.forget()} onLeaveRejected={rejectLeaveIntent} resolveDeparture={(activityId,id,connection)=>{const scope=scopeFromRoom(latestRoomSnapshot.current);return scope?.space===id&&scope.connection===connection?realtimeDepartureContext(realtimeChannel,scope,activityId):null;}}/>}
      <RoomRadio onPlayingState={setMusicPlaying} room={room} snapshot={snapshot} mediaState={media.view.state} mediaView={media.view} mediaProvider={media.provider} online={status==="online"&&!deniedActivity&&!exitRestoring} open={radioOpen&&!dominoRecovery&&!exitRestoring&&!deniedActivity} onClose={()=>setTool(old=>old==="music"?"":old)} preferences={media.audio} speaking={media.view.speaking} updateAudio={media.updateAudio} libraryAccount={status==="auth_required"||deniedActivity?undefined:uid}/>
      <RoomChats room={room} snapshot={snapshot} online={status==="online"} me={me?.id??""} open={chatOpen&&!dominoRecovery&&!exitRestoring&&!deniedActivity} onClose={()=>setTool(old=>old==="chat"?"":old)} onLatest={chat.latest} onCommonVisible={chat.commonVisible}/>
      <RoomSidePanel kind={tool==="assistant"?"assistant":tool==="friends"?"friends":"activities"} title={t(tool==="assistant"?"experience.assistant":tool==="friends"?"modern.room_access":"activity.panel")} open={available&&(tool==="assistant"||!!panel)} onClose={()=>setTool(old=>old===tool?"":old)} conversation={tool==="assistant"}><div hidden={tool!=="assistant"}><AssistantChat key={`${assistantMeeting}:${locationScope?.key??me?.location??"unavailable"}:${snapshot?.assistant_revision??0}`} slug={room.slug} online={available&&!gossip}/></div>{panel}</RoomSidePanel>
      {tool==="audio"&&<RoomDialog title={t("space.settings_title")} icon={<RoomIcon name="manage"/>} className={styles.mediaSettingsDialog} dismissOutside onDismiss={()=>setTool("")}><AssistantConsentSettings key={snapshot?.meeting_id??"offline"} slug={room.slug} meetingId={snapshot?.meeting_id??""} online={available&&!gossip} consents={snapshot?.assistant_consents}/><RoomVideoSettings room={room} onSaved={pref=>{media.provider.current?.configureRoomVideo({...pref,gazebo:room.interior==="gazebo_v19"},true);void onRoomChange();}}/><MediaSettings provider={media.provider} view={media.view} audio={media.audio} updateAudio={media.updateAudio} people={snapshot?.people??[]} canModerate={room.can_moderate} canChannel={false} diagnostics={showFps} showFps={showFps} onShowFps={changeFps}/>{room.can_moderate&&status==="online"&&<MusicModeration room={room} snapshot={snapshot}/>}</RoomDialog>}
      </RoomPanelScope.Provider>
    </div>
  </div>;
}
