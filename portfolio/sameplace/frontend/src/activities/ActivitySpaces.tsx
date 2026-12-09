"use client";
import {lazy,Suspense,useEffect,useRef,useState,type ReactNode} from "react";
import {useRouter} from "next/navigation";
import {roomRequest,RoomRequestError,type Room,type RoomPerson} from "../rooms/client";
import {command,failure,t} from "../social/helpers";
import {confirmGameDeparture} from "../social/LocationNavigator.ru";
import type {Snapshot} from "../social/types";
import {RoomIcon} from "../social/RoomIcon";
import type {MediaView} from "../media/types";
import {VideoTile} from "../media/MediaPanel";
import type {ActivityManifest,ModuleRef,LobbyConfiguration,SessionSummary,SessionIntent} from "./wire.generated";
import type {ActivityCatalogue} from "./Catalogue";
import type {SpaceView} from "./space-model";
import {PredealSeats} from "./PredealSeats.ru";
import {validPool} from "./predeal-preview";
import {FinishChoices,finishLabels} from "./FinishChoices.ru";
import {moduleReference} from "./RulesEditor";
import {ActivityPreparation} from "./ActivityPreparation.ru";
import preparationStyles from "./preparation.module.css";
import {activityName,adapterFor,supportsManifest,RulesReview} from "./client-adapters";
import {launchReason} from "./catalogue-availability";
import {SessionCard,ResultCard} from "./ActivityPanel";
import {RoomDialog,DialogActions} from "../design-system/RoomDialog";

import {ROOM_ROOT} from "../room-transport";
import {ActivitySurface,preloadPreferansSurface} from "./ActivitySurface";
import {previewSeats} from "./entry-policy";
import type {ActivityUpdate} from "./live-projection";
import {scopeFromRoom,type RealtimeChannel} from "./realtime-channel";
import {RealtimeParty} from "./RealtimeParty.ru";
import {realtimeDepartureContext} from "./realtime-party-model";
import {SHEET_TEAR_MS} from "./preferans-ui/sheet-tear-timing";
const PreferansLobby=lazy(()=>import("./PreferansLobby.ru"));
import styles from "./activity-space.module.css";

type Guest={id:string;name:string;intent:"play"|"watch"|"company"|"undecided";selected:boolean;invitable?:boolean};
type RoomRow={id:string;module:ModuleRef;activity_id:string|null;phase:SessionSummary["lifecycle"];occupants:number;can_enter:boolean};
type Status={room_directory?:RoomRow[];slot_occupied?:boolean;can_organize:boolean;space_open:boolean;catalogue:ActivityCatalogue;modules:ActivityManifest[];saved_modules?:ActivityManifest[];session_page:{active:SessionSummary|null;sessions:SessionSummary[];next_offset:number|null};lobby:{revision:number;proposal_id:string|null;configuration:LobbyConfiguration|null;people:Guest[];my_intent?:Guest["intent"];promoting:boolean}};
function name(ref:ModuleRef){return activityName(ref.module_id);}
function same(a:ModuleRef,b:ModuleRef){return a.module_id===b.module_id&&a.module_version===b.module_version&&a.contract_version===b.contract_version&&a.state_schema_version===b.state_schema_version&&a.rules_schema_version===b.rules_schema_version;}
function useStatus(room:Room,snapshot:Snapshot,streaming=false,recovering=false){
  const connection=recovering?"":snapshot.activity_runtime?.connection_id??"";
  const [counter,refresh]=useState(0),[loaded,setLoaded]=useState<{key:string;data:Status}|null>(null),[error,setError]=useState("");
  const key=`${connection}:${streaming?"live":snapshot.activity_runtime?.revision}:${snapshot.room_revision}:${room.version}:${snapshot.people.map(p=>p.id).sort().join(":")}:${counter}`;
  useEffect(()=>{if(!connection)return;const abort=new AbortController();void roomRequest<Status>(`rooms/${room.slug}/activity/status`,{connection_id:connection},abort.signal).then(data=>{if(!abort.signal.aborted){setLoaded({key,data});setError("");}}).catch(e=>{if(!abort.signal.aborted)setError(failure(e));});return()=>abort.abort();},[room.slug,connection,key]);
  return {connection,key,data:loaded?.data,fresh:loaded?.key===key,error,refresh:()=>refresh(n=>n+1)};
}
function useMutation(slug:string,connection:string,refresh?:()=>void){const lock=useRef(false),[busy,setBusy]=useState(false),[error,setError]=useState("");async function send(path:string,payload:object,onRejected?:(cause:unknown)=>void){if(lock.current||!connection)return false;lock.current=true;setBusy(true);setError("");try{await roomRequest(`rooms/${slug}/activity/${path}`,{connection_id:connection,...payload});return true;}catch(e){setError(failure(e));onRejected?.(e);return false;}finally{lock.current=false;setBusy(false);refresh?.();}}return {send,busy,error};}
function InvitationCards(){return <svg className={styles.invitationCards} viewBox="0 0 150 62" aria-hidden="true">{["\u2660","\u2665","\u2663","\u2666"].map((s,i)=><g key={s} transform={`translate(${29+i*31},31) rotate(${[-12,-4,4,12][i]})`}><rect x="-17" y="-24" width="34" height="48" rx="4" fill="#fffdf4" stroke="#b6a383"/><text textAnchor="middle" y="7" fontSize="23" fill={i%2?"#b23838":"#233a30"}>{s}</text></g>)}</svg>;}
export function SpaceInvitation({room,space,connection,organizerPending=false}:{room:Room;space:SpaceView;connection:string;organizerPending?:boolean}){
  const {send,busy,error}=useMutation(room.slug,connection);const answer=(accept:boolean)=>void send("space",{action:"answer",space_id:space.id,accept});
  return <RoomDialog modal={!organizerPending} title={organizerPending?t("space.game_title"):t("space.invitation")} icon={<InvitationCards/>} className={styles.invitation} onDismiss={()=>{if(!busy)answer(false);}}>
    <p>{organizerPending?"\u041f\u0440\u0438\u0433\u043b\u0430\u0448\u0435\u043d\u0438\u044f \u043e\u0442\u043f\u0440\u0430\u0432\u043b\u0435\u043d\u044b. \u041f\u0435\u0440\u0435\u0445\u043e\u0434 \u043f\u043e \u0442\u0432\u043e\u0435\u043c\u0443 \u0440\u0435\u0448\u0435\u043d\u0438\u044e.":space.module.module_id==="preferans"?t("space.invite_preferans",{name:space.sender}):t("space.invite_message",{name:space.sender,activity:name(space.module)})}</p>
    <button className={styles.invitePrimary} type="button" disabled={busy} onClick={()=>answer(true)}>{t("space.enter")}</button>
    <button className={styles.inviteSecondary} type="button" disabled={busy} onClick={()=>answer(false)}>{t("space.stay")}</button>
    {error&&<p role="alert">{error}</p>}
  </RoomDialog>;
}
export function SpacePicker({room,snapshot,initialChoice=""}:{room:Room;snapshot:Snapshot;initialChoice?:string}){
  const status=useStatus(room,snapshot),{data,fresh}=status;const {send,busy,error}=useMutation(room.slug,status.connection,status.refresh);
  const [filter,setFilter]=useState<"all"|"games"|"unfinished">("all");
  const [choice,setChoice]=useState(initialChoice),[excluded,setExcluded]=useState<string[]>([]),isolate=true;
  const self=snapshot.people.find(p=>p.self)?.id;
  const eligible=(data?.lobby.people??[]).filter(p=>p.invitable!==false&&p.id!==self);
  const selected=eligible.filter(p=>!excluded.includes(p.id)).map(p=>p.id);
  const saved=[...(data?.session_page.sessions??[]),...(data?.session_page.active?[data.session_page.active]:[])].filter((s,i,a)=>a.findIndex(x=>x.activity_id===s.activity_id)===i&&s.can_organize&&s.compatible!==false&&["paused","configuring","ready"].includes(s.lifecycle));
  const resume=saved.find(s=>s.activity_id===choice),manifest=data?.catalogue.items.some(item=>item.id===choice&&item.can_launch)?data.modules.find(m=>m.module_id===choice&&supportsManifest(m)):undefined;const ref=resume?(adapterFor(resume.module)?resume.module:null):(manifest?moduleReference(manifest):null);
  const allowSolo=!resume&&manifest?.kind==="realtime"&&manifest.players.allowed.includes(1);
  const disabled=busy||!fresh||!data?.can_organize||data.space_open||!!(data.slot_occupied&&(!resume||data.session_page.active?.activity_id!==resume.activity_id));
  const rows=(data?.room_directory??[]).filter(r=>filter!=="unfinished"||!!r.activity_id);
  const loungeCount=snapshot.people.filter(p=>p.location==="lounge").length;
  return <section className={styles.picker}><section className={styles.directory} aria-label={t("space.directory")}><h3>{t("space.directory")}</h3><div className={styles.filters}>{(["all","games","unfinished"] as const).map(f=><button type="button" key={f} aria-pressed={f===filter} onClick={()=>setFilter(f)}>{t(`space.filter_${f}`)}</button>)}</div>
    {filter==="all"&&<div className={styles.directoryRow}><span className={styles.directoryIcon}><RoomIcon name="interior"/></span><span><strong>{t("space.lounge_name")}</strong><small>{t("space.participants",{count:loungeCount})}</small></span><span aria-label={t("space.current")}>&#10003;</span></div>}
    {rows.map(row=><button key={row.id} type="button" className={styles.directoryRow} disabled={busy||!fresh||!row.can_enter} onClick={()=>void send("space",{action:"join",space_id:row.id})}><span className={styles.directoryIcon}><RoomIcon name="games"/></span><span><strong>{name(row.module)}</strong><small>{t("space.participants",{count:row.occupants})} · {t(`activity.phase_${row.phase}`)}{!row.can_enter?` · ${t("space.occupied")}`:""}</small></span><span aria-hidden="true">›</span></button>)}
    {data&&rows.length===0&&filter!=="all"&&<p>{t("space.directory_empty")}</p>}
    </section><h3>{t("activity.panel")}</h3>{!data&&<p>{t("activity.loading_view")}</p>}{data&&!data.can_organize&&<p>{t("activity.organizer_required")}</p>}{data?.space_open&&<p>{t("space.occupied")}</p>}{data?.slot_occupied&&!data.space_open&&<p>{t("space.slot_busy")}</p>}{data?.catalogue.items.map(item=>{const m=data.modules.find(value=>value.module_id===item.id),reason=launchReason(item,!!m,!!m&&supportsManifest(m));return <button key={item.id} type="button" aria-pressed={choice===item.id} disabled={busy||!fresh||!data.can_organize||data.space_open||!item.can_launch||!!reason} onClick={()=>setChoice(item.id)}>{t(item.label)}{reason?` — ${t(reason)}`:""}</button>;})}{saved.map(s=><button key={s.activity_id} type="button" aria-pressed={choice===s.activity_id} disabled={busy||!fresh||!data?.can_organize||data.space_open||!adapterFor(s.module)} onClick={()=>setChoice(s.activity_id)}>{name(s.module)} — {s.module.module_id==="preferans"&&s.lifecycle==="paused"?t("activity.resume"):t(`activity.phase_${s.lifecycle}`)}</button>)}{ref&&<><fieldset disabled={disabled}><legend>{t("catalogue.invite_people")}</legend>{eligible.map(p=><label key={p.id}><input type="checkbox" checked={!excluded.includes(p.id)} onChange={e=>setExcluded(old=>e.target.checked?old.filter(id=>id!==p.id):[...old,p.id])}/>{p.name}</label>)}<button type="button" disabled={!selected.length&&!allowSolo} onClick={()=>void send("space",{action:"invite",module:ref,recipients:selected,isolate,...(resume?{resume_id:resume.activity_id}:{})})}>{t("catalogue.send_invites")}</button></fieldset><p>{t("space.rules_inside")}</p></>}{(status.error||error)&&<p role="alert">{status.error||error}<button type="button" onClick={status.refresh}>{t("room.refresh")}</button></p>}</section>;
}
export function ActivityWorkspace({room,snapshot,space,media,profiles,controls,onLounge,onLeaveIntent,onLeaveRejected,livePacket,realtimeChannel=null,audio,hintSend,tableColor,scale=100,showFps=false,recovering=false,inLounge=false,entryChunkError=false,retryEntryChunk,retryLiveEntry,moderateMic}:{entryChunkError?:boolean;retryEntryChunk?:()=>void;retryLiveEntry?:()=>void;inLounge?:boolean;moderateMic?:import("../media/MediaPanel").ModerateMic;recovering?:boolean;showFps?:boolean;tableColor?:string|null;hintSend?:(frame:object)=>boolean;scale?:number;room:Room;snapshot:Snapshot;space:SpaceView;media:MediaView;profiles:RoomPerson[];controls:ReactNode;onLounge:()=>void;onLeaveIntent?:()=>void;onLeaveRejected?:(id:string,connection:string)=>void;livePacket?:ActivityUpdate|null;realtimeChannel?:RealtimeChannel|null;audio?:import("../media/preferences").AudioPreferences}){
  const router=useRouter();
  const RealtimeBoard=adapterFor(space.module)?.RealtimeBoard;
  const streaming=!RealtimeBoard&&!!snapshot.activity_runtime?.live_views&&!!space.activity_id;
  // The pre-deal configuration and live game state already arrive on the socket.
  const stableStatus=streaming||!!snapshot.activity_runtime?.live_views&&space.module.module_id==="preferans";
  const status=useStatus(room,snapshot,stableStatus,recovering),{data,key,connection}=status;
  const streamFresh=!!livePacket?.view&&!livePacket.code&&livePacket.runtime_revision===snapshot.activity_runtime?.revision;
  const fresh=!recovering&&(streaming?streamFresh:status.fresh);
  const {send,busy,error}=useMutation(room.slug,connection,stableStatus?undefined:status.refresh);
  const people=snapshot.people.filter(p=>space.members.includes(p.id)),self=people.find(p=>p.self)?.id;
  const session=streaming?livePacket?.session??undefined:[data?.session_page.active,...(data?.session_page.sessions??[])].find(s=>s?.activity_id===space.activity_id);
  const manifest=[...(data?.modules??[]),...(data?.saved_modules??[])].find(m=>same(moduleReference(m),space.module));
  const lobby=data?.lobby;
  const disabled=busy||!fresh;
  const lobbyAction=(action:string,fields:object={})=>lobby&&!disabled?send("lobby",{action,expected_revision:lobby.revision,...fields}):Promise.resolve(false);
  const intent=(session:SessionSummary,action:SessionIntent["action"],extra:Pick<SessionIntent,"target"|"seat_id"|"roster">={})=>{if(!disabled&&!recovering)void send("intent",{command:{...command(),activity_id:session.activity_id,expected_revision:session.revision,action,...extra}});};
  const departureConnection=snapshot.activity_runtime?.space?.id===space.id&&snapshot.activity_runtime.space.state==="joined"?snapshot.activity_runtime.connection_id:connection;
  const departure=useMutation(room.slug,departureConnection);
  const depart=async(exit:boolean):Promise<boolean|null>=>{
    if(!departureConnection||departure.busy)return false;
    if(!confirmDeparture())return null;
    onLeaveIntent?.();
    const ok=await departure.send("space",{action:"leave",space_id:space.id},cause=>{if(cause instanceof RoomRequestError&&cause.status>=400&&cause.status<500&&cause.status!==408&&cause.status!==429)onLeaveRejected?.(space.id,departureConnection);});
    if(ok){onLounge();if(exit)router.push(`${ROOM_ROOT}/rooms#places`);}
    return ok;
  };
  const leave=()=>{void depart(false);};
  const mine=session?.seats.some(s=>s.participant_id===self)||session?.game_master?.participant_id===self;
  function confirmDeparture(){
    const realtime=RealtimeBoard&&space.activity_id?realtimeDepartureContext(realtimeChannel,scopeFromRoom(snapshot),space.activity_id):null;
    return confirmGameDeparture(space.activity_id,realtime?.lifecycle??(fresh?session?.lifecycle:undefined),realtime?.role??(fresh&&session&&self?(mine?"player":"spectator"):undefined));
  }
  const showTable=!!session&&session.compatible!==false&&(mine||space.watching||livePacket?.view?.role==="spectator"&&Object.keys(livePacket.view.view).length>0)&&["running","final_review","paused","completed"].includes(session.lifecycle);
  const preferansSetup=!!snapshot.activity_runtime?.live_views&&space.module.module_id==="preferans"&&!space.activity_id;
  useEffect(()=>{if(preferansSetup)preloadPreferansSurface();},[preferansSetup]);
  const [manage,setManage]=useState(false);
  const preferans=space.module.module_id==="preferans";
  const params=space.setup?.config.parameters;
  const pool=params&&typeof params==="object"&&!Array.isArray(params)&&typeof params.pool_target==="number"?params.pool_target:20;
  const [poolEdit,setPoolEdit]=useState<{base:number;text:string}|null>(null);
  const poolText=poolEdit?.base===pool?poolEdit.text:String(pool);
  const draftPool=validPool(poolText);
  const dealer=space.predeal?.dealer??(typeof space.setup?.config.dealer==="number"?space.setup.config.dealer:2);
  const finished=session?.lifecycle==="completed";
  const [finishReady,setFinishReady]=useState<string|null>(null);
  const loser=livePacket?.view?.view.sheet_loser;
  const finishedId=finished?session?.activity_id:null;
  useEffect(()=>{if(!finishedId)return;const timer=setTimeout(()=>setFinishReady(finishedId),typeof loser==="number"&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches?SHEET_TEAR_MS+100:0);return()=>clearTimeout(timer);},[finishedId,loser]);
  const startRequest=useRef<{fingerprint:string;id:string}|null>(null);
  const seats=space.predeal?.order??[];
  const isOrganizer=session?.can_organize??(!!data?.can_organize&&(!space.organizer_id||space.organizer_id===self));
  const organizerArrived=!space.organizer_id||space.members.includes(space.organizer_id);
  const startEnabled=!recovering&&status.fresh&&!busy&&isOrganizer&&!!manifest&&!!space.predeal&&!space.predeal.proposal&&seats.length===3&&seats.every(id=>space.members.includes(id))&&draftPool===pool;
  function updateSetup(nextPool:number,nextDealer:number){if(!isOrganizer||busy||!status.fresh||space.predeal?.proposal)return;void send("space",{action:"setup",space_id:space.id,configuration:{module:space.module,player_count:3,config:{dealer:nextDealer,parameters:{pool_target:nextPool}},spectator_mode:"public_board",game_master:null}});}
  function start(){if(!startEnabled)return;const config=space.setup?.config??{dealer,parameters:{pool_target:pool}};const roster={module:space.module,config,participants:seats,spectator_mode:"public_board",game_master:null};const fingerprint=JSON.stringify([space.setup_generation??0,roster]);if(startRequest.current?.fingerprint!==fingerprint)startRequest.current={fingerprint,id:crypto.randomUUID()};void send("create",{command:{...roster,request_id:startRequest.current.id}});}
  const inviteRows=space.invitation_statuses??people.map(p=>({id:p.id,name:p.nickname,status:"joined" as const}));
  const setup=<RoomDialog modal={false} title={t("space.start_title")} className={styles.setupCard} icon={<InvitationCards/>}><p>{t("space.preferans_rules")}</p><ul className={styles.invitationStatuses} hidden={seats.length===3&&inviteRows.every(row=>row.status==="joined")}>{inviteRows.map(row=><li key={row.id} data-status={row.status}><span>{snapshot.people.find(p=>p.id===row.id)?.nickname??(row.name||t("space.unknown_guest"))}</span><small>{t(`space.invitation_${row.status}`)}</small></li>)}</ul><label>{t("preferans.rule_pool_target")}<input type="number" min={2} max={40} step={2} inputMode="numeric" value={poolText} aria-invalid={draftPool===null} disabled={busy||!isOrganizer||!status.fresh||!!space.predeal?.proposal} onChange={e=>setPoolEdit({base:pool,text:e.target.value})} onBlur={()=>{if(draftPool!==null&&draftPool!==pool)updateSetup(draftPool,dealer);else if(draftPool===null)setPoolEdit(null);}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur();}if(e.key==="Escape"){setPoolEdit(null);}}}/>{draftPool!==null&&draftPool!==pool&&<small>{finishLabels.applyPool}</small>}</label><label>{t("preferans.dealer")}<select value={dealer} disabled={busy||!isOrganizer||!status.fresh||!!space.predeal?.proposal} onChange={e=>updateSetup(pool,Number(e.target.value))}>{[0,1,2].map(i=><option key={i} value={i}>{people.find(p=>p.id===seats[i])?.nickname??i+1}</option>)}</select></label>{space.predeal&&<PredealSeats view={space.predeal} people={people} self={self} organizer={isOrganizer} disabled={busy||!status.fresh} send={(action,fields)=>void send("space",{action,space_id:space.id,...fields})}/>}{seats.length!==3&&<p role="status">{t("space.seats_ready",{count:seats.length})}</p>}<FinishChoices choices={space.finish_choices}/><button className={styles.invitePrimary} type="button" disabled={!startEnabled} onClick={start}>{t("activity.start")}</button><button type="button" disabled={busy} onClick={leave}>{inLounge?"\u041e\u0442\u043a\u0430\u0437\u0430\u0442\u044c\u0441\u044f \u043e\u0442 \u0443\u0447\u0430\u0441\u0442\u0438\u044f":t("activity.lounge")}</button>{inLounge&&isOrganizer&&<button type="button" disabled={busy||!status.fresh} onClick={()=>void send("space",{action:"close",space_id:space.id})}>{t("space.close")}</button>}{!isOrganizer&&<p role="status">{t("space.wait_start")}</p>}{(status.error||error)&&<p role="alert">{status.error||error}</p>}</RoomDialog>;
  const sessionAdapter=session?adapterFor(session.module):undefined;
  const Consent=sessionAdapter?.Consent;
  const adaptedActiveSeats=session&&fresh&&livePacket?.view?sessionAdapter?.activeSeats?.(livePacket.view,session):undefined;
   const sessionControls=session?<>{Consent&&mine&&connection&&["configuring","ready"].includes(session.lifecycle)&&<Consent key={`${session.activity_id}:${connection}:${JSON.stringify(session.config)}`} slug={room.slug} connection={connection} activityId={session.activity_id}/>}<SessionCard autoContinue={preferans||session.module.module_id==="domino"&&["participant_unavailable","organizer_unavailable","restart"].includes(session.pause_reason??"")} compactPreparation={!preferans&&!showTable} activeSeatIds={sessionAdapter?.activeSeats?adaptedActiveSeats:session.module.module_id==="domino"&&fresh&&Array.isArray(livePacket?.view?.view.active)?livePacket.view.view.active.filter((x):x is string=>typeof x==="string"):undefined} session={session} people={people} self={self} module={manifest} slotFree={!data?.session_page.active||(session.module.module_id==="domino"||!!sessionAdapter?.activeSeats)&&session.lifecycle==="paused"&&data.session_page.active.activity_id===session.activity_id} disabled={disabled} intent={intent}/>{!mine&&!space.watching&&<button type="button" disabled={disabled} onClick={()=>void send("space",{action:"watch",space_id:space.id})}>{t("catalogue.watch")}</button>}{!preferans&&!(showTable&&session.module.module_id==="domino")&&session.result_available&&<ResultCard slug={room.slug} connection={connection} id={session.activity_id} module={session.module} close={leave}/>}</>:null;
  const menuActions=<>{(preferans||space.module.module_id==="domino")&&showTable?sessionControls:session&&<button type="button" onClick={()=>setManage(v=>!v)} aria-expanded={manage}>{t("space.game_controls")}</button>}{!preferans&&!(showTable&&adapterFor(space.module)?.ownsGameChrome)&&<button type="button" disabled={busy} onClick={leave}><RoomIcon name="locations"/> {t("space.directory")} · {t("activity.lounge")}</button>}{preferans&&isOrganizer&&!space.activity_id&&<button type="button" disabled={busy} onClick={()=>void send("space",{action:"close",space_id:space.id})}>{t("space.close")}</button>}</>;
  const rematch=space.rematch??[];
  const othersReady=people.every(p=>p.self||rematch.includes(p.id));
  const canRestart=isOrganizer&&othersReady&&people.length>=(space.module.module_id==="domino"?2:3);
  function finishLeave(exit:boolean){if(!session||busy||!fresh)return;void send("space",{action:exit?"finish_exit":"finish_leave",space_id:space.id,expected_activity_id:session.activity_id}).then(ok=>{if(!ok)return;onLeaveIntent?.();if(exit)router.push(`${ROOM_ROOT}/rooms#places`);else onLounge();});}
  const dominoFinish=space.module.module_id==="domino"&&finished&&session? <><DialogActions><button className={styles.invitePrimary} type="button" disabled={busy||!fresh||(!canRestart&&!!self&&rematch.includes(self))} onClick={()=>void send("space",{action:canRestart?"restart":"again",space_id:space.id,expected_activity_id:session.activity_id})}>{finishLabels.again}</button><button type="button" disabled={busy||!fresh} onClick={()=>finishLeave(false)}>{finishLabels.lounge}</button><button className={styles.goodbye} type="button" disabled={busy||!fresh} onClick={()=>finishLeave(true)}>{finishLabels.exit}</button></DialogActions><FinishChoices choices={space.finish_choices}/>{!canRestart&&<p role="status">{t("space.rematch_wait")}</p>}{error&&<p role="alert">{error}</p>}</>:null;
  const terminalDialog=preferans&&finished&&!!space.activity_id&&finishReady===session?.activity_id?<RoomDialog title={t("space.finished")} icon={<InvitationCards/>}><p>{t("space.result_saved")}</p><DialogActions><button className={styles.invitePrimary} type="button" disabled={busy||!fresh||(!canRestart&&!!self&&rematch.includes(self))} onClick={()=>void send("space",{action:canRestart?"restart":"again",space_id:space.id,expected_activity_id:session?.activity_id})}>{finishLabels.again}</button><button type="button" disabled={busy||!fresh} onClick={()=>finishLeave(false)}>{finishLabels.lounge}</button><button className={styles.goodbye} type="button" disabled={busy||!fresh} onClick={()=>finishLeave(true)}>{finishLabels.exit}</button></DialogActions><FinishChoices choices={space.finish_choices}/>{!canRestart&&<p role="status">{t("space.rematch_wait")}</p>}{error&&<p role="alert">{error}</p>}</RoomDialog>:null;

  // Keep the same workspace mounted during preparation and the first live packet.
  // Admission is not a scene change; no new transport or status polling.
  if(RealtimeBoard&&space.activity_id){
    const scopedSession=manifest?.kind==="realtime"&&session&&same(session.module,space.module)&&session.activity_id===space.activity_id?session:null;
    const scope=scopeFromRoom(snapshot);
    return <section className={styles.workspace} data-activity-workspace="true">{fresh&&scopedSession?.config&&["configuring","ready"].includes(scopedSession.lifecycle)&&<RulesReview moduleId={space.module.module_id} config={scopedSession.config} expanded/>}<RealtimeParty key={`${connection}:${space.activity_id}`} channel={realtimeChannel} scope={scope} session={scopedSession} fresh={fresh} self={self} watching={space.watching} busy={busy||departure.busy} Board={RealtimeBoard} workspace={{media,people,profiles,showFps,audio}} controls={controls} title={name(space.module)} onReady={ready=>{if(scopedSession)intent(scopedSession,ready?"ready":"unready");}} onWatch={()=>void send("space",{action:"watch",space_id:space.id})} onLeave={()=>scope?.space===space.id&&scope.connection===departureConnection?depart(false):Promise.resolve(false)} onRefresh={status.refresh} rematch={{members:space.members,accepted:space.rematch??[],canOrganize:data?.can_organize===true,onAction:action=>{if(scopedSession&&fresh&&!busy)void send("space",{action,space_id:space.id,expected_activity_id:scopedSession.activity_id});}}} result={close=>scopedSession?.result_available?<ResultCard slug={room.slug} connection={connection} id={scopedSession.activity_id} module={scopedSession.module} close={close}/>:null}/>{(status.error||error)&&<p role="alert">{status.error||error}</p>}</section>;
  }
  if(inLounge){
    const statuses=<ul className={styles.invitationStatuses}>{inviteRows.map(row=><li key={row.id} data-status={row.status}><span>{snapshot.people.find(p=>p.id===row.id)?.nickname??(row.name||t("space.unknown_guest"))}</span><small>{t(`space.invitation_${row.status}`)}</small></li>)}</ul>;
    const organizerStatus=inviteRows.find(row=>row.id===space.organizer_id)?.status;
    const waitingCopy=organizerStatus==="declined"||organizerStatus==="expired"||organizerStatus==="left"?"\u041e\u0440\u0433\u0430\u043d\u0438\u0437\u0430\u0442\u043e\u0440 \u043d\u0435 \u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u043b \u0443\u0447\u0430\u0441\u0442\u0438\u0435. \u0422\u044b \u043c\u043e\u0436\u0435\u0448\u044c \u043e\u0442\u043a\u0430\u0437\u0430\u0442\u044c\u0441\u044f \u043e\u0442 \u0443\u0447\u0430\u0441\u0442\u0438\u044f.":"\u041e\u0436\u0438\u0434\u0430\u0435\u043c \u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043d\u0438\u044f \u043e\u0440\u0433\u0430\u043d\u0438\u0437\u0430\u0442\u043e\u0440\u0430. \u041c\u043e\u0436\u043d\u043e \u043f\u0440\u043e\u0434\u043e\u043b\u0436\u0430\u0442\u044c \u043e\u0431\u0449\u0430\u0442\u044c\u0441\u044f.";
    return <section className={styles.loungePreparation} data-activity-preparation="true">{preferansSetup?(organizerArrived?setup:<RoomDialog modal={false} title={"\u041f\u0440\u0438\u0433\u043b\u0430\u0448\u0435\u043d\u0438\u0435 \u0432 \u043f\u0440\u0435\u0444\u0435\u0440\u0430\u043d\u0441"} className={styles.setupCard}><p role="status">{waitingCopy}</p>{statuses}<button type="button" disabled={busy} onClick={leave}>{"\u041e\u0442\u043a\u0430\u0437\u0430\u0442\u044c\u0441\u044f \u043e\u0442 \u0443\u0447\u0430\u0441\u0442\u0438\u044f"}</button>{(status.error||error)&&<p role="alert">{status.error||error}</p>}</RoomDialog>):<RoomDialog modal={false} title={"\u041f\u0440\u0435\u0444\u0435\u0440\u0430\u043d\u0441"} className={styles.setupCard}><p role="status">{"\u041f\u043e\u0434\u043a\u043b\u044e\u0447\u0430\u0435\u043c \u0438\u0433\u0440\u043e\u0432\u043e\u0439 \u0441\u0442\u043e\u043b\u2026"}</p>{entryChunkError&&<p role="alert">{"\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044c \u0438\u0433\u0440\u043e\u0432\u043e\u0439 \u0438\u043d\u0442\u0435\u0440\u0444\u0435\u0439\u0441. "}<button type="button" onClick={retryEntryChunk}>{"\u041f\u043e\u0432\u0442\u043e\u0440\u0438\u0442\u044c \u0437\u0430\u0433\u0440\u0443\u0437\u043a\u0443"}</button></p>}{(status.error||error||departure.error||livePacket?.code)&&<p role="alert">{status.error||error||departure.error||t("error.UNAVAILABLE")}<button type="button" onClick={retryLiveEntry}>{t("connection.retry")}</button></p>}<button type="button" disabled={busy||recovering||!connection} onClick={leave}>{"\u0412\u0435\u0440\u043d\u0443\u0442\u044c\u0441\u044f \u0432 \u0433\u043e\u0441\u0442\u0438\u043d\u0443\u044e"}</button></RoomDialog>}</section>;
  }
  return <section className={styles.workspace} data-activity-workspace="true">{!(showTable&&(preferans||(fresh||streaming&&!!livePacket?.view&&!livePacket.code)&&adapterFor(space.module)?.ownsGameChrome))&&<header className={preferans?styles.gameHeader:styles.header} data-activity-space-header="true"><strong>{preferans?t("space.game_title"):name(space.module)}</strong><details data-dismiss-outside="true" className={styles.tableMenu}><summary>{t("space.menu")}</summary><div className={styles.tableMenuBody}>{menuActions}</div></details><span role="status">{fresh?t("space.live"):t("space.syncing")}</span>{!preferansSetup&&(!showTable||!mine)&&controls}</header>}
    {space.module.module_id==="domino"&&departureConnection&&recovering&&<button type="button" disabled={departure.busy} onClick={leave}>{t("activity.lounge")}</button>}{departure.error&&<p role="alert">{departure.error}</p>}
    {!fresh&&!(space.module.module_id==="domino"&&showTable&&livePacket?.view&&!livePacket.code)&&<span className={styles.syncStatus} role="status">{t("space.syncing")}</span>}{(status.error||error||departure.error||livePacket?.code)&&<p role="alert">{status.error||error||departure.error||(livePacket?.code?t("error.UNAVAILABLE"):"")}<button type="button" onClick={status.refresh}>{t("room.refresh")}</button></p>}
    {preferansSetup&&!isOrganizer&&organizerArrived&&<p className={styles.setupNotice} role="status">{"\u0410\u0434\u043c\u0438\u043d\u0438\u0441\u0442\u0440\u0430\u0442\u043e\u0440 \u043d\u0430\u0441\u0442\u0440\u0430\u0438\u0432\u0430\u0435\u0442 \u043f\u0430\u0440\u0442\u0438\u044e"}</p>}{preferansSetup&&<Suspense fallback={<div role="status">{t("activity.loading_view")}{controls}</div>}><PreferansLobby slug={room.slug} tableColor={tableColor} connected={!recovering} showFps={showFps} moderateMic={recovering?undefined:moderateMic} scale={scale} spaceId={space.id} people={people} profiles={profiles} media={media} seats={previewSeats(seats,people)} controls={controls} waiting={!organizerArrived}>{organizerArrived?setup:null}</PreferansLobby></Suspense>}{!preferansSetup&&!showTable&&!(preferans&&streaming)&&<div className={styles.members}>{people.map(p=>{const stream=p.self?media.local:media.remote[p.id],camera=p.self?media.camera:media.state?.peers.find(peer=>peer.id===p.id)?.camera;return <div key={p.id}><div className={styles.tile}>{camera&&stream?<VideoTile stream={stream}/>:<span>{p.nickname}</span>}</div><small>{p.nickname}</small></div>;})}</div>}
    {preferans&&streaming&&!showTable&&<Suspense fallback={<div className={styles.waitingTable} role="status">{t("space.syncing")}{controls}</div>}><PreferansLobby slug={room.slug} tableColor={tableColor} connected={!recovering} scale={scale} spaceId={space.id} people={people} profiles={profiles} media={media} seats={previewSeats(session?.seats.map(s=>s.participant_id).filter((id):id is string=>typeof id==="string")??space.predeal?.order,people)} controls={recovering?null:controls} waiting statusMessage={t("space.syncing")}>{null}</PreferansLobby></Suspense>}
    {!preferansSetup&&!space.activity_id&&data&&lobby&&<ActivityPreparation key={space.id} slug={room.slug} connection={connection} manifest={manifest} capacity={room.capacity} lobby={lobby} canOrganize={data.can_organize} self={self} fresh={fresh} busy={busy} slotOccupied={!!data.slot_occupied} onAction={lobbyAction}/>}
    {session&&(!showTable||!preferans&&space.module.module_id!=="domino"&&(manage||["paused","final_review"].includes(session.lifecycle)))&&<section className={!preferans&&!showTable?preparationStyles.sessionPreparation:styles.manageOverlay} role="region" aria-label={t("space.game_controls")}>{!preferans&&!showTable&&<h2>{t("activity.confirm")}</h2>}{sessionControls}</section>}
    {showTable&&session&&<ActivitySurface key={session.activity_id} slug={room.slug} connection={connection} session={session} revisionKey={streaming?String(snapshot.activity_runtime?.revision):key} authorized={fresh} onRefresh={streaming?()=>undefined:status.refresh} onNavigate={leave} streamed={streaming} liveView={livePacket?.view??null} livePresentations={livePacket?.presentations} events={livePacket?.events??[]} workspace={{scale,tableColor,showFps,recovering,moderateMic:recovering?undefined:moderateMic,hints:snapshot.activity_runtime?.hints,hintSend:recovering?undefined:hintSend,serverNowMs:snapshot.server_now_ms,media,people,profiles,controls:recovering?null:controls,menu:recovering?null:menuActions,leave:departureConnection?leave:undefined,exit:departureConnection?()=>depart(true):undefined,exitHref:`${ROOM_ROOT}/rooms#places`,onExitIntent:()=>{if(!confirmDeparture())return false;onLeaveIntent?.();return true;},review:()=>intent(session,"review_confirm"),finish:dominoFinish}}/>}
    {terminalDialog}
    {!preferans&&(space.module.module_id!=="domino"||!showTable)&&(manage||!space.activity_id)&&data?.can_organize&&<button type="button" disabled={busy} onClick={()=>void send("space",{action:"close",space_id:space.id})}>{t("space.close")}</button>}
  </section>;
}
