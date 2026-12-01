"use client";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {roomRequest,type Room,type RoomPerson} from "../rooms/client";
import {command,failure,t} from "../social/helpers";
import type {Snapshot} from "../social/types";
import {PostcardDialog} from "../social/PostcardDialog";
import type {MediaView} from "../media/types";
import {VideoTile} from "../media/MediaPanel";
import type {ActivityManifest,ModuleRef,LobbyConfiguration,SessionSummary,SessionIntent} from "./wire.generated";
import type {ActivityCatalogue} from "./Catalogue";
import type {SpaceView} from "./space-model";
import {RulesEditor,moduleReference} from "./RulesEditor";
import {SessionCard,ResultCard} from "./ActivityPanel";
import {ActivitySurface} from "./ActivitySurface";
import styles from "./activity-space.module.css";

type Guest={id:string;name:string;intent:"play"|"watch"|"company"|"undecided";selected:boolean;invitable?:boolean};
type Status={can_organize:boolean;space_open:boolean;catalogue:ActivityCatalogue;modules:ActivityManifest[];saved_modules?:ActivityManifest[];session_page:{active:SessionSummary|null;sessions:SessionSummary[];next_offset:number|null};lobby:{revision:number;proposal_id:string|null;configuration:LobbyConfiguration|null;people:Guest[];my_intent?:Guest["intent"];promoting:boolean}};
function name(ref:ModuleRef){return ref.module_id==="preferans"?t("skill.game_preferans"):ref.module_id;}
function same(a:ModuleRef,b:ModuleRef){return a.module_id===b.module_id&&a.module_version===b.module_version&&a.contract_version===b.contract_version&&a.state_schema_version===b.state_schema_version&&a.rules_schema_version===b.rules_schema_version;}
function useStatus(room:Room,snapshot:Snapshot){
  const connection=snapshot.activity_runtime?.connection_id??"";
  const [counter,refresh]=useState(0),[loaded,setLoaded]=useState<{key:string;data:Status}|null>(null),[error,setError]=useState("");
  const key=`${connection}:${snapshot.activity_runtime?.revision}:${snapshot.room_revision}:${room.version}:${snapshot.people.map(p=>p.id).sort().join(":")}:${counter}`;
  useEffect(()=>{if(!connection)return;const abort=new AbortController();void roomRequest<Status>(`rooms/${room.slug}/activity/status`,{connection_id:connection},abort.signal).then(data=>{if(!abort.signal.aborted){setLoaded({key,data});setError("");}}).catch(e=>{if(!abort.signal.aborted)setError(failure(e));});return()=>abort.abort();},[room.slug,connection,key]);
  return {connection,key,data:loaded?.data,fresh:loaded?.key===key,error,refresh:()=>refresh(n=>n+1)};
}
function useMutation(slug:string,connection:string,refresh?:()=>void){const lock=useRef(false),[busy,setBusy]=useState(false),[error,setError]=useState("");async function send(path:string,payload:object){if(lock.current||!connection)return;lock.current=true;setBusy(true);setError("");try{await roomRequest(`rooms/${slug}/activity/${path}`,{connection_id:connection,...payload});}catch(e){setError(failure(e));}finally{lock.current=false;setBusy(false);refresh?.();}}return {send,busy,error};}
export function SpaceInvitation({room,space,connection}:{room:Room;space:SpaceView;connection:string}){
  const {send,busy,error}=useMutation(room.slug,connection);const answer=(accept:boolean)=>void send("space",{action:"answer",space_id:space.id,accept});
  return <PostcardDialog title={t("space.invitation")} close={()=>answer(false)}><p>{t("space.invite_message",{name:space.sender,activity:name(space.module)})}</p><p>{t("space.join_only")}</p><button type="button" disabled={busy} onClick={()=>answer(true)}>{t("space.enter")}</button><button type="button" disabled={busy} onClick={()=>answer(false)}>{t("space.stay")}</button>{error&&<p role="alert">{error}</p>}</PostcardDialog>;
}
export function SpacePicker({room,snapshot}:{room:Room;snapshot:Snapshot}){
  const status=useStatus(room,snapshot),{data,fresh}=status;const {send,busy,error}=useMutation(room.slug,status.connection,status.refresh);
  const [choice,setChoice]=useState(""),[excluded,setExcluded]=useState<string[]>([]),[isolate,setIsolate]=useState(true);
  const self=snapshot.people.find(p=>p.self)?.id;
  const eligible=(data?.lobby.people??[]).filter(p=>p.invitable!==false&&p.id!==self);
  const selected=eligible.filter(p=>!excluded.includes(p.id)).map(p=>p.id);
  const saved=[...(data?.session_page.sessions??[]),...(data?.session_page.active?[data.session_page.active]:[])].filter((s,i,a)=>a.findIndex(x=>x.activity_id===s.activity_id)===i&&s.can_organize&&s.compatible!==false&&["paused","configuring","ready"].includes(s.lifecycle));
  const resume=saved.find(s=>s.activity_id===choice),manifest=data?.modules.find(m=>m.module_id===choice);const ref=resume?.module??(manifest?moduleReference(manifest):null);
  const disabled=busy||!fresh||!data?.can_organize||data.space_open||!!(data.session_page.active&&data.session_page.active.activity_id!==resume?.activity_id);
  return <section className={styles.picker}><h3>{t("activity.panel")}</h3>{!data&&<p>{t("activity.loading_view")}</p>}{data&&!data.can_organize&&<p>{t("activity.organizer_required")}</p>}{data?.space_open&&<p>{t("space.occupied")}</p>}{data?.catalogue.items.map(item=><button key={item.id} type="button" aria-pressed={choice===item.id} disabled={busy||!fresh||!data.can_organize||data.space_open||!item.can_launch||!data.modules.some(m=>m.module_id===item.id)} onClick={()=>setChoice(item.id)}>{t(item.label)}{!item.can_launch?` — ${t("catalogue.not_in_room")}`:""}</button>)}{saved.map(s=><button key={s.activity_id} type="button" aria-pressed={choice===s.activity_id} disabled={busy||!fresh||!data?.can_organize||data.space_open} onClick={()=>setChoice(s.activity_id)}>{name(s.module)} — {t(`activity.phase_${s.lifecycle}`)}</button>)}{ref&&<><fieldset disabled={disabled}><legend>{t("catalogue.invite_people")}</legend>{eligible.map(p=><label key={p.id}><input type="checkbox" checked={!excluded.includes(p.id)} onChange={e=>setExcluded(old=>e.target.checked?old.filter(id=>id!==p.id):[...old,p.id])}/>{p.name}</label>)}<label><input type="checkbox" checked={isolate} onChange={e=>setIsolate(e.target.checked)}/>{t("catalogue.isolate")}</label><button type="button" disabled={!selected.length} onClick={()=>void send("space",{action:"invite",module:ref,recipients:selected,isolate,...(resume?{resume_id:resume.activity_id}:{})})}>{t("catalogue.send_invites")}</button></fieldset><p>{t("space.rules_inside")}</p></>}{(status.error||error)&&<p role="alert">{status.error||error}<button type="button" onClick={status.refresh}>{t("room.refresh")}</button></p>}</section>;
}
export function ActivityWorkspace({room,snapshot,space,media,profiles,controls}:{room:Room;snapshot:Snapshot;space:SpaceView;media:MediaView;profiles:RoomPerson[];controls:ReactNode}){
  const status=useStatus(room,snapshot),{data,fresh,key,connection}=status;const {send,busy,error}=useMutation(room.slug,connection,status.refresh);
  const people=snapshot.people.filter(p=>space.members.includes(p.id)),self=people.find(p=>p.self)?.id;
  const session=[data?.session_page.active,...(data?.session_page.sessions??[])].find(s=>s?.activity_id===space.activity_id);
  const manifest=[...(data?.modules??[]),...(data?.saved_modules??[])].find(m=>same(moduleReference(m),space.module));
  const lobby=data?.lobby,cfg=lobby?.configuration,selected=lobby?.people.filter(p=>p.selected).map(p=>p.id)??[];
  const disabled=busy||!fresh;
  const lobbyAction=(action:string,fields:object={})=>{if(lobby&&!disabled)void send("lobby",{action,expected_revision:lobby.revision,...fields});};
  const intent=(session:SessionSummary,action:SessionIntent["action"],extra:Pick<SessionIntent,"target"|"seat_id"|"roster">={})=>{if(!disabled)void send("intent",{command:{...command(),activity_id:session.activity_id,expected_revision:session.revision,action,...extra}});};
  const leave=()=>void send("space",{action:"leave",space_id:space.id});
  const mine=session?.seats.some(s=>s.participant_id===self)||session?.game_master?.participant_id===self;
  const showTable=!!session&&session.compatible!==false&&(mine||space.watching)&&["configuring","ready","running","final_review","paused"].includes(session.lifecycle);
  return <section className={styles.workspace} data-activity-workspace="true"><header className={styles.header} data-activity-space-header="true"><strong>{name(space.module)}</strong><span>{t("space.participants",{count:people.length})}</span>{controls}<button type="button" disabled={busy} onClick={leave}>{t("activity.lounge")}</button></header>
    {!fresh&&<p role="status">{t("activity.loading_view")}</p>}{(status.error||error)&&<p role="alert">{status.error||error}<button type="button" onClick={status.refresh}>{t("room.refresh")}</button></p>}
    {!showTable&&<div className={styles.members}>{people.map(p=>{const stream=p.self?media.local:media.remote[p.id],camera=p.self?media.camera:media.state?.peers.find(peer=>peer.id===p.id)?.camera;return <div key={p.id}><div className={styles.tile}>{camera&&stream?<VideoTile stream={stream}/>:<span>{p.nickname}</span>}</div><small>{p.nickname}</small></div>;})}</div>}
    {!space.activity_id&&data&&lobby&&<div className={styles.setup}>{data.can_organize&&manifest&&<RulesEditor key={space.id} slug={room.slug} connection={connection} modules={[manifest]} people={lobby.people} capacity={room.capacity} configuration={cfg??null} disabled={disabled||lobby.promoting} onConfigure={configuration=>lobbyAction("configure",{configuration})}/>}{cfg&&<section><h3>{t("activity.rules")}</h3><pre>{JSON.stringify(cfg.config,null,2)}</pre><button type="button" disabled={disabled} onClick={()=>lobbyAction("intent",{intent:"play"})}>{t("catalogue.play")}</button>{["public_summary","public_board"].includes(cfg.spectator_mode??"")&&<button type="button" disabled={disabled} onClick={()=>lobbyAction("intent",{intent:"watch"})}>{t("catalogue.watch")}</button>}<button type="button" disabled={disabled} onClick={()=>lobbyAction("intent",{intent:"company"})}>{t("activity.company")}</button><ul>{lobby.people.map(p=><li key={p.id}><label>{data.can_organize&&p.id!==cfg.game_master&&<input type="checkbox" disabled={disabled||p.intent!=="play"||(!p.selected&&selected.length>=cfg.player_count)} checked={p.selected} onChange={e=>lobbyAction("select",{selected:e.target.checked?[...selected,p.id]:selected.filter(id=>id!==p.id)})}/>} {p.name} — {t(`activity.intent_${p.intent}`)}</label></li>)}</ul>{data.can_organize&&<button type="button" disabled={disabled||lobby.promoting||selected.length!==cfg.player_count} onClick={()=>lobbyAction("promote")}>{t("activity.prepare")}</button>}</section>}</div>}
    {showTable&&session&&<ActivitySurface key={session.activity_id} slug={room.slug} connection={connection} session={session} revisionKey={key} authorized={fresh} onRefresh={status.refresh} onNavigate={leave} workspace={{media,people,profiles}}/>}
    {session&&<details open={!showTable||!["running","final_review"].includes(session.lifecycle)}><summary>{t("space.game_controls")}</summary><SessionCard session={session} people={people} self={self} module={manifest} slotFree={!data?.session_page.active} disabled={disabled} intent={intent}/>{!mine&&!space.watching&&<button type="button" disabled={disabled} onClick={()=>void send("space",{action:"watch",space_id:space.id})}>{t("catalogue.watch")}</button>}{session.result_available&&<ResultCard slug={room.slug} connection={connection} id={session.activity_id} close={leave}/>}</details>}
    {data?.can_organize&&<button type="button" disabled={busy} onClick={()=>void send("space",{action:"close",space_id:space.id})}>{t("space.close")}</button>}
  </section>;
}
