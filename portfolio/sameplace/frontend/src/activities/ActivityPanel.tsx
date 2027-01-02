"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import type {MessageKey} from "../i18n/messages";
import {roomRequest,RoomRequestError,type Room} from "../rooms/client";
import {command,failure,t,label} from "../social/helpers";
import type {Snapshot} from "../social/types";
import type {SessionSummary,ActivityManifest,LobbyConfiguration,SessionIntent,JsonValue} from "./wire.generated";
import {RulesEditor} from "./RulesEditor";
import {activityName,adapterFor,RulesReview} from "./client-adapters";
import {InviteTree,type InviteGuest} from "./InviteTree";
import type {ActivityCatalogue} from "./Catalogue";
import {ActivitySurface} from "./ActivitySurface";
import type {HostNavigation} from "./presentation";
import styles from "../social/social.module.css";

type Lobby = {revision:number;proposal_id:string|null;people:(InviteGuest&{intent:"play"|"company"|"undecided"|"watch";selected:boolean})[];arrivals:{id:string;name:string}[];configuration:LobbyConfiguration|null;configured:boolean;promoting:boolean;invited?:boolean;my_intent?:"play"|"company"|"undecided"|"watch";rules_label?:MessageKey|null;isolate?:boolean;invitation_ids?:string[];watch_available?:boolean};
type Data = {lobby:Lobby;can_organize:boolean;catalogue?:ActivityCatalogue};
type Sessions = {active:SessionSummary|null;sessions:SessionSummary[];next_offset:number|null};
type Guest = Snapshot["people"][number];
type Intent = SessionIntent["action"];
type IntentFields = Pick<SessionIntent,"target"|"seat_id"|"roster"|"early_rated_choices">;
function activityFailure(cause:unknown){
  const text=failure(cause);
  return cause instanceof RoomRequestError&&cause.requestId ? `${text} ${t("activity.request_id",{id:cause.requestId})}` : text;
}

/** Room-owned drawer. It never owns or disposes room AV, chat, music or the room socket. */
export function ActivityPanel({room,snapshot,onLounge}:{room:Room;snapshot:Snapshot;onLounge:()=>void}) {
  const router=useRouter();
  const connection=snapshot.activity_runtime?.connection_id??"";
  const revision=snapshot.activity_runtime?.revision??0;
  const membership=snapshot.people.map(p=>p.id).sort().join(":");
  const self=snapshot.people.find(p=>p.self)?.id;
  const [data,setData]=useState<Data|null>(null),[sessions,setSessions]=useState<Sessions|null>(null),[modules,setModules]=useState<ActivityManifest[]>([]),[savedModules,setSavedModules]=useState<ActivityManifest[]>([]);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0),[viewResult,setViewResult]=useState<string|null>(null);
  const [loadError,setLoadError]=useState("");
  const pending=useRef(false);
  const statusKey=`${connection}:${revision}:${snapshot.room_revision}:${room.version}:${membership}:${refresh}`;
  const latestKey=useRef(statusKey);
  useEffect(()=>{latestKey.current=statusKey;},[statusKey]);
  const [loadedKey,setLoadedKey]=useState("");
  const fresh=statusKey===loadedKey;
  useEffect(()=>{
    if(!connection)return;
    const abort=new AbortController();
    void roomRequest<Data & {session_page:Sessions;modules:ActivityManifest[];saved_modules?:ActivityManifest[]}>(`rooms/${room.slug}/activity/status`,{connection_id:connection},abort.signal)
      .then(value=>{if(!abort.signal.aborted){setData({lobby:value.lobby,can_organize:value.can_organize,catalogue:value.catalogue});setSessions(value.session_page);setModules(value.modules);setSavedModules(value.saved_modules??value.modules);setLoadedKey(statusKey);setLoadError("");}})
      .catch(cause=>{if(!abort.signal.aborted){setData(null);setSessions(null);setModules([]);setSavedModules([]);setLoadError(activityFailure(cause));}});
    return()=>abort.abort();
  },[room.slug,connection,statusKey]);
  async function send(operation:string,payload:object){
    if(pending.current||!connection||!fresh)return;
    pending.current=true;setBusy(true);setError("");
    try{await roomRequest(`rooms/${room.slug}/activity/${operation}`,{connection_id:connection,...payload});}
    catch(cause){setError(activityFailure(cause));}
    finally{pending.current=false;setBusy(false);setRefresh(n=>n+1);}
  }
  function lobby(action:string,extra:object={}){if(data)void send("lobby",{action,expected_revision:data.lobby.revision,...extra});}
  function intent(session:SessionSummary,action:Intent,extra:IntentFields={}){void send("intent",{command:{...command(),activity_id:session.activity_id,expected_revision:session.revision,action,...extra}});}
  async function returnToLounge(){
    if(pending.current)return;
    pending.current=true;setBusy(true);setError("");
    try{await roomRequest(`rooms/${room.slug}/location/move`,{...command(),location:"lounge"});onLounge();}
    catch(cause){setError(failure(cause));}
    finally{pending.current=false;setBusy(false);}
  }
  async function moreHistory(){
    if(pending.current||sessions?.next_offset==null||!fresh)return;
    pending.current=true;setBusy(true);
    try{const page=await roomRequest<Sessions>(`rooms/${room.slug}/activity/list`,{connection_id:connection,offset:sessions.next_offset});if(latestKey.current!==statusKey)return;setSessions(old=>old?{...old,sessions:[...old.sessions,...page.sessions.filter(row=>!old.sessions.some(item=>item.activity_id===row.activity_id))],next_offset:page.next_offset}:null);}
    catch(cause){setError(failure(cause));}finally{pending.current=false;setBusy(false);}
  }
  function navigate(action:HostNavigation){if(action==="new_party"){if(data?.catalogue)setRefresh(n=>n+1);else lobby("propose");}else if(action==="lounge")void returnToLounge();else if(action==="exit_sameplace")router.push("/");}
  const active=sessions?.active;
  const recent=sessions?.sessions.find(s=>s.lifecycle==="completed");
  const l=data?.lobby;
  const selected=l?.people.filter(p=>p.selected).map(p=>p.id)??[];
  const disabled=busy||!fresh;
  const availableCount=l?.configuration?.player_count??0;
  const resultSession=sessions?.sessions.find(row=>row.activity_id===viewResult&&row.result_available);
  if(!connection)return null;
  return <section className={styles.panel} aria-label={t("activity.panel")}>
    <h3>{t("activity.panel")}</h3>
    {!fresh&&<><p role="status">{t(loadError?"activity.status_failed":"activity.loading_view")}</p><button type="button" disabled>{t("location.title")}</button></>}
    <div hidden={!fresh}>
    {!data?.catalogue&&l?.arrivals.map(p=><p key={p.id}>{t("activity.arrival",{name:p.name})} <button type="button" disabled={disabled||!!l.proposal_id} onClick={()=>lobby("propose")}>{t("activity.next_with",{name:p.name})}</button></p>)}
    {active&&<><SessionCard key={active.activity_id} session={active} people={snapshot.people} self={self} module={savedModules.find(item=>item.module_id===active.module.module_id&&item.module_version===active.module.module_version)} slotFree={false} disabled={disabled} intent={intent}/>
      {data?.catalogue&&l?.watch_available&&!active.seats.some(s=>s.participant_id===self)&&snapshot.people.find(p=>p.self)?.role!=="watch"&&<button type="button" disabled={disabled} onClick={()=>lobby("watch_active")}>{t("catalogue.watch")}</button>}
      {active.compatible&&["running","final_review"].includes(active.lifecycle)&&(!data?.catalogue||active.seats.some(s=>s.participant_id===self)||active.game_master?.participant_id===self||snapshot.people.some(p=>p.self&&p.location==="table"&&p.role==="watch"))&&<ActivitySurface key={`${connection}:${active.activity_id}`} slug={room.slug} connection={connection} session={active} revisionKey={statusKey} authorized={fresh} onRefresh={()=>setRefresh(n=>n+1)} onNavigate={navigate}/>}
    </>}
    {!active&&recent&&<div><strong>{t("activity.phase_completed")}</strong><button type="button" disabled={disabled} onClick={()=>setViewResult(recent.activity_id)}>{t("activity.result")}</button><button type="button" disabled={disabled} onClick={()=>void returnToLounge()}>{t("activity.lounge")}</button><Link href="/">{t("activity.exit")}</Link></div>}
    {data?.catalogue&&l&&<InviteTree catalogue={data.catalogue} modules={modules} people={l.people} slug={room.slug} connection={connection} capacity={room.capacity} disabled={disabled||!data.can_organize||!!active||!!l.proposal_id} unavailableReason={!data.can_organize?"activity.organizer_required":active?"activity.active_exists":l.proposal_id?"activity.invitation_pending":undefined} send={(configuration,recipients,isolate)=>lobby("invite",{configuration,recipients,isolate})}/>}
    {data?.catalogue&&l?.proposal_id&&l.configuration&&<section className={styles.proposal}>
      <h4>{t("catalogue.invited")}</h4><strong>{t(l.rules_label??"catalogue.rules_custom")}</strong><p>{t("activity.player_count")}: {availableCount}</p><p>{t(l.isolate?"catalogue.isolate":"catalogue.keep_audio")}</p>
      <details><summary>{t("activity.rules")}</summary><pre>{JSON.stringify(l.configuration.config,null,2)}</pre></details>
      {l.invited&&<div><button type="button" disabled={disabled||l.my_intent==="play"} onClick={()=>lobby("intent",{intent:"play"})}>{t("catalogue.play")}</button>{["public_summary","public_board"].includes(l.configuration.spectator_mode??"")&&<button type="button" disabled={disabled||l.my_intent==="watch"} onClick={()=>lobby("intent",{intent:"watch"})}>{t("catalogue.watch")}</button>}<button type="button" disabled={disabled||l.my_intent==="company"} onClick={()=>lobby("intent",{intent:"company"})}>{t("catalogue.stay")}</button></div>}
      {data.can_organize&&<><ul>{l.people.filter(p=>l.invitation_ids?.includes(p.id)).map(p=><li key={p.id}><label>{p.id!==l.configuration?.game_master&&<input type="checkbox" checked={p.selected} disabled={disabled||p.intent!=="play"||(!p.selected&&selected.length>=availableCount)} onChange={e=>lobby("select",{selected:e.target.checked?[...selected,p.id]:selected.filter(id=>id!==p.id)})}/>} {p.name} — {t(`activity.intent_${p.intent}`)}</label></li>)}</ul><button type="button" disabled={disabled||!!active||selected.length!==availableCount||l.promoting} onClick={()=>lobby("promote")}>{t("activity.prepare")}</button>{selected.length!==availableCount&&<p role="status">{t("activity.select_players",{count:availableCount})}</p>}<button type="button" disabled={disabled||l.promoting} onClick={()=>lobby("cancel")}>{t("catalogue.cancel_invites")}</button></>}
    </section>}
    {data&&!data.catalogue&&!l?.proposal_id&&(modules.length>0||!!active||!!recent)&&<button type="button" disabled={disabled} onClick={()=>lobby("propose")}>{t("activity.new_party")}</button>}
    {!data?.catalogue&&l?.proposal_id&&<div>
      {data?.can_organize&&<RulesEditor key={`${connection}:${l.proposal_id}`} slug={room.slug} connection={connection} modules={modules} people={l.people} capacity={room.capacity} configuration={l.configuration} disabled={disabled||l.promoting} onConfigure={configuration=>lobby("configure",{configuration})}/>}
      {l.configuration&&<><p>{t("activity.player_count")}: {availableCount}</p><details><summary>{t("activity.rules")}</summary><pre>{JSON.stringify(l.configuration.config,null,2)}</pre></details></>}
      <button type="button" disabled={disabled||!l.configuration||self===l.configuration.game_master} onClick={()=>lobby("intent",{intent:"play"})}>{t("activity.play")}</button><button type="button" disabled={disabled} onClick={()=>lobby("intent",{intent:"company"})}>{t("activity.company")}</button>
      <ul>{l.people.map(p=><li key={p.id}><label>{data?.can_organize&&l.configuration&&p.id!==l.configuration.game_master&&<input type="checkbox" disabled={disabled||p.intent!=="play"||(!p.selected&&selected.length>=availableCount)} checked={p.selected} onChange={e=>lobby("select",{selected:e.target.checked?[...selected,p.id]:selected.filter(id=>id!==p.id)})}/>} {p.name} — {p.id===l.configuration?.game_master?t("activity.master"):t(`activity.intent_${p.intent}`)}</label></li>)}</ul>
      {data?.can_organize&&l.configuration&&<button type="button" disabled={disabled||!!active||selected.length!==availableCount||l.promoting} onClick={()=>lobby("promote")}>{t("activity.prepare")}</button>}
    </div>}
    {!!sessions?.sessions.length&&<section><h4>{t("activity.history")}</h4>{sessions.sessions.filter(row=>row.activity_id!==active?.activity_id).map(row=><div key={row.activity_id}>
      <SessionCard session={row} people={snapshot.people} self={self} module={savedModules.find(item=>item.module_id===row.module.module_id&&item.module_version===row.module.module_version)} slotFree={!active} disabled={disabled} intent={intent}/>
      {row.result_available&&<button type="button" disabled={disabled} onClick={()=>setViewResult(row.activity_id)}>{t("activity.result")}</button>}
    </div>)}{sessions.next_offset!==null&&<button type="button" disabled={disabled} onClick={()=>void moreHistory()}>{t("activity.more_history")}</button>}</section>}
    </div>
    {fresh&&resultSession&&<ResultCard key={`${connection}:${resultSession.activity_id}`} slug={room.slug} connection={connection} id={resultSession.activity_id} module={resultSession.module} close={()=>setViewResult(null)}/>}
    {(loadError||error)&&<p role="alert">{loadError||error} <button type="button" onClick={()=>{setError("");setLoadError("");setRefresh(n=>n+1);}}>{t("room.refresh")}</button></p>}
  </section>;
}

export function SessionCard({session,people,self,module,slotFree,disabled,intent,autoContinue=false,activeSeatIds,compactPreparation=false,allowScopedDiscard=false}:{allowScopedDiscard?:boolean;compactPreparation?:boolean;activeSeatIds?:readonly string[];autoContinue?:boolean;session:SessionSummary;people:Guest[];self:string|undefined;module:ActivityManifest|undefined;slotFree:boolean;disabled:boolean;intent:(session:SessionSummary,action:Intent,extra?:IntentFields)=>void}) {
  const [target,setTarget]=useState(""),[seatId,setSeatId]=useState(""),[transfer,setTransfer]=useState(""),[deputyTarget,setDeputyTarget]=useState("");
  const controllers=[...session.seats,...(session.game_master?[session.game_master]:[])];
  const domino=session.module.module_id==="domino";
  const retirementView=!!adapterFor(session.module)?.activeSeats;
  const retired=(seat:typeof controllers[number])=>(domino||retirementView)&&activeSeatIds!==undefined&&seat.seat_id!=="game_master"&&!activeSeatIds.includes(seat.seat_id);
  const currentControllers=controllers.filter(s=>!retired(s)||s.participant_id===session.organizer);
  const mine=currentControllers.find(s=>s.participant_id===self);
  const assignment=session.config?.team_assignments;
  const teamSize=session.config?.team_size;
  const teamLabel=(id:string)=>{const i=session.seats.findIndex(s=>s.seat_id===id);return domino&&typeof teamSize==="number"&&teamSize>1&&Array.isArray(assignment)&&i>=0&&typeof assignment[i]==="number"?` · \u041a\u043e\u043c\u0430\u043d\u0434\u0430 ${Number(assignment[i])+1}`:"";};
  const phase=session.lifecycle, terminal=["completed","abandoned","archived"].includes(phase), playing=["running","final_review"].includes(phase);
  const compatible=session.compatible!==false;
  const send=(action:Intent,extra:IntentFields={})=>intent(session,action,extra);
  const name=(id:string)=>label(id,people.find(p=>p.id===id)?.nickname??"");
  const vote=session.vote_kind;
  const replacements=people.filter(p=>!controllers.some(s=>s.participant_id===p.id));
  const replacementSeats=retirementView?session.seats.filter(s=>!retired(s)&&s.participant_id!==session.organizer):session.seats;
  return <article className={styles.proposal}>
    <strong>{module?t(module.display_name_key as MessageKey):activityName(session.module.module_id)}{!(autoContinue&&phase==="paused")&&<> — {t(`activity.phase_${phase}`)}</>}</strong>
    {!compatible&&<p>{t("activity.incompatible")}</p>}
    {!terminal&&<ul>{controllers.map(s=><li key={s.seat_id}>{name(s.participant_id)} {s.seat_id==="game_master"?`(${t("activity.master")})`:""} — {teamLabel(s.seat_id)} {retired(s)?(s.participant_id===session.organizer?"\u0412\u044b\u0431\u044b\u043b · \u043e\u0440\u0433\u0430\u043d\u0438\u0437\u0430\u0442\u043e\u0440":"\u0412\u044b\u0431\u044b\u043b"):t(s.ready?"activity.ready":"activity.waiting")}</li>)}</ul>}
    {session.config&&session.module.module_id!=="preferans"&&<RulesReview moduleId={session.module.module_id} config={session.config} expanded={!compactPreparation&&["configuring","ready"].includes(phase)}/>}
    {allowScopedDiscard&&compatible&&phase!=="archived"&&<details open={session.can_accept_deputy||session.can_claim_organizer||undefined}><summary>{"\u0417\u0430\u043c\u0435\u0441\u0442\u0438\u0442\u0435\u043b\u044c \u043e\u0440\u0433\u0430\u043d\u0438\u0437\u0430\u0442\u043e\u0440\u0430"}</summary>{session.deputy_id&&<p>{"\u041d\u0430\u0437\u043d\u0430\u0447\u0435\u043d: "}{name(session.deputy_id)}</p>}{session.deputy_offer_id&&<p>{"\u041e\u0436\u0438\u0434\u0430\u0435\u0442\u0441\u044f \u0441\u043e\u0433\u043b\u0430\u0441\u0438\u0435: "}{name(session.deputy_offer_id)}</p>}{session.can_organize&&session.organizer===self&&<><select aria-label={"\u0412\u044b\u0431\u0440\u0430\u0442\u044c \u0437\u0430\u043c\u0435\u0441\u0442\u0438\u0442\u0435\u043b\u044f"} value={deputyTarget} onChange={e=>setDeputyTarget(e.target.value)}><option value="">{t("activity.choose_guest")}</option>{people.filter(p=>session.deputy_candidates?.includes(p.id)).map(p=><option key={p.id} value={p.id}>{name(p.id)}</option>)}</select><button type="button" disabled={disabled||!session.deputy_candidates?.includes(deputyTarget)} onClick={()=>send("deputy_propose",{target:deputyTarget})}>{"\u041f\u0440\u0435\u0434\u043b\u043e\u0436\u0438\u0442\u044c \u0441\u0442\u0430\u0442\u044c \u0437\u0430\u043c\u0435\u0441\u0442\u0438\u0442\u0435\u043b\u0435\u043c"}</button>{(session.deputy_id||session.deputy_offer_id)&&<button type="button" disabled={disabled} onClick={()=>send("deputy_clear")}>{"\u041e\u0442\u043c\u0435\u043d\u0438\u0442\u044c \u043d\u0430\u0437\u043d\u0430\u0447\u0435\u043d\u0438\u0435"}</button>}</>}{session.can_accept_deputy&&<button type="button" disabled={disabled} onClick={()=>send("deputy_accept")}>{"\u0421\u043e\u0433\u043b\u0430\u0441\u0435\u043d \u0441\u0442\u0430\u0442\u044c \u0437\u0430\u043c\u0435\u0441\u0442\u0438\u0442\u0435\u043b\u0435\u043c"}</button>}{session.can_claim_organizer&&<button type="button" disabled={disabled} onClick={()=>send("organizer_claim")}>{"\u041f\u0440\u0438\u043d\u044f\u0442\u044c \u043f\u043e\u043b\u043d\u043e\u043c\u043e\u0447\u0438\u044f \u043e\u0440\u0433\u0430\u043d\u0438\u0437\u0430\u0442\u043e\u0440\u0430"}</button>}</details>}
    {!terminal&&compatible&&<>
      {mine&&["configuring","ready","paused"].includes(phase)&&!(autoContinue&&phase==="paused")&&<button type="button" data-prepare-primary={compactPreparation&&!mine.ready} disabled={disabled} onClick={()=>send(mine.ready?"unready":"ready")}>{t(mine.ready?"activity.unready":"activity.confirm")}</button>}
      {["configuring","ready"].includes(phase)&&<><button type="button" data-prepare-primary={compactPreparation&&phase==="ready"} disabled={disabled||!session.can_organize||phase!=="ready"} onClick={()=>send("start")}>{t("activity.start")}</button>{(!session.can_organize||phase!=="ready")&&<p>{t(!session.can_organize?"activity.organizer_required":"error.PLAYERS_NOT_READY")}</p>}</>}
      {!autoContinue&&session.can_organize&&phase==="paused"&&<button type="button" disabled={disabled||!slotFree||(!(domino||retirementView)||activeSeatIds!==undefined)&&currentControllers.some(s=>!s.ready)||!!vote} onClick={()=>send("resume")}>{t("activity.resume")}</button>}
      {mine&&playing&&<button type="button" disabled={disabled} onClick={()=>send("takeover")}>{t("activity.takeover")}</button>}
      {!autoContinue&&mine&&playing&&module?.capabilities.pause&&<button type="button" disabled={disabled||!!vote} onClick={()=>send("pause_propose")}>{t("activity.pause")}</button>}
      {allowScopedDiscard&&!session.early_rated_available&&vote!=="early_rated"&&session.can_organize&&session.organizer===self&&(playing||phase==="paused")&&<p>{"\u0414\u043e\u0441\u0440\u043e\u0447\u043d\u043e\u0435 \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043d\u0438\u0435 \u0441 \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u043e\u043c: "}{module?.capabilities.rankings?"\u0441\u0435\u0439\u0447\u0430\u0441 \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u043e (\u0441\u043e\u0441\u0442\u043e\u044f\u043d\u0438\u0435 \u0438\u0433\u0440\u044b, \u0442\u0430\u0439\u043c\u0435\u0440 \u0438\u043b\u0438 \u043e\u0433\u0440\u0430\u043d\u0438\u0447\u0435\u043d\u0438\u0435 \u043f\u043e\u0432\u0442\u043e\u0440\u043d\u043e\u0433\u043e \u0433\u043e\u043b\u043e\u0441\u043e\u0432\u0430\u043d\u0438\u044f).":"\u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u043e \u0432 \u044d\u0442\u043e\u0439 \u0438\u0433\u0440\u0435."}</p>}
      {allowScopedDiscard&&session.can_organize&&session.organizer===self&&(playing||phase==="paused")&&<button type="button" disabled={disabled} onClick={()=>{if(window.confirm("\u0417\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u044c \u0431\u0435\u0437 \u0441\u043e\u0445\u0440\u0430\u043d\u0435\u043d\u0438\u044f \u0440\u0435\u0437\u0443\u043b\u044c\u0442\u0430\u0442\u043e\u0432?"))send("early_discard");}}>{"\u0417\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u044c \u0431\u0435\u0437 \u0440\u0435\u0437\u0443\u043b\u044c\u0442\u0430\u0442\u0430"}</button>}
      {session.can_organize&&session.module.module_id!=="preferans"&&(!allowScopedDiscard||["configuring","ready"].includes(phase))&&<button type="button" disabled={disabled||!!vote} onClick={()=>send("abandon_propose")}>{t("activity.abandon")}</button>}
      {allowScopedDiscard&&session.early_rated_available&&<button type="button" disabled={disabled||!!vote} onClick={()=>send("early_rated_propose")}>{"\u0414\u043e\u0441\u0440\u043e\u0447\u043d\u043e \u0437\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u044c \u0441 \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u043e\u043c"}</button>}
      {vote==="early_rated"&&session.module.module_id!=="preferans"&&<section><p>{"\u0414\u043e\u0441\u0440\u043e\u0447\u043d\u043e\u0435 \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043d\u0438\u0435 \u0441 \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u043e\u043c: \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044f \u0441\u043e\u0433\u043b\u0430\u0441\u0438\u0435 \u043a\u0430\u0436\u0434\u043e\u0433\u043e \u0434\u0435\u0439\u0441\u0442\u0432\u0443\u044e\u0449\u0435\u0433\u043e \u0438\u0433\u0440\u043e\u043a\u0430. \u0418\u0433\u0440\u043e\u0432\u043e\u0439 \u0445\u043e\u0434 \u043e\u0442\u043c\u0435\u043d\u044f\u0435\u0442 \u043f\u0440\u0435\u0434\u043b\u043e\u0436\u0435\u043d\u0438\u0435."}</p>{session.early_rated_preview&&<pre>{JSON.stringify(session.early_rated_preview,null,2)}</pre>}{session.early_rated_expires_ms&&<p>{"\u041f\u0440\u0435\u0434\u043b\u043e\u0436\u0435\u043d\u0438\u0435 \u0434\u0435\u0439\u0441\u0442\u0432\u0443\u0435\u0442 \u0434\u043e: "}{new Date(session.early_rated_expires_ms).toLocaleTimeString()}</p>}</section>}
      {session.early_rated_completed&&<p>{"\u0414\u043e\u0441\u0440\u043e\u0447\u043d\u044b\u0439 \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u043e\u0432\u044b\u0439 \u0440\u0435\u0437\u0443\u043b\u044c\u0442\u0430\u0442"}</p>}
      {vote&&vote!=="early_rated"&&<p>{t(`activity.vote_${vote}`)} {session.replacement_target?name(session.replacement_target):""}</p>}
      {vote&&session.can_vote&&!(vote==="early_rated"&&session.module.module_id==="preferans")&&<><button type="button" disabled={disabled} onClick={()=>send(`${vote}_accept` as Intent)}>{t("activity.accept")}</button><button type="button" disabled={disabled} onClick={()=>send(`${vote}_decline` as Intent)}>{t("activity.decline")}</button></>}
      {session.module.module_id!=="preferans"&&session.can_confirm_review&&<button type="button" disabled={disabled} onClick={()=>send("review_confirm")}>{t("activity.confirm_result")}</button>}
      {session.can_accept_transfer&&<button type="button" disabled={disabled} onClick={()=>send("transfer_accept")}>{t("activity.accept_transfer")}</button>}
      {session.can_organize&&<details><summary>{t("activity.transfer")}</summary><select aria-label={t("activity.transfer")} value={transfer} onChange={e=>setTransfer(e.target.value)}><option value="">{t("activity.choose_guest")}</option>{people.filter(p=>p.id!==session.organizer).map(p=><option key={p.id} value={p.id}>{name(p.id)}</option>)}</select><button type="button" disabled={disabled||!transfer} onClick={()=>send("transfer_propose",{target:transfer})}>{t("activity.transfer")}</button></details>}
      {session.can_organize&&phase==="paused"&&session.previous_phase==="running"&&module?.capabilities.replace_controller&&<details><summary>{t("activity.replace")}</summary><select aria-label={t("activity.replace_seat")} value={seatId} onChange={e=>setSeatId(e.target.value)}><option value="">{t("activity.replace_seat")}</option>{replacementSeats.map(s=><option key={s.seat_id} value={s.seat_id}>{name(s.participant_id)}</option>)}</select><select aria-label={t("activity.choose_guest")} value={target} onChange={e=>setTarget(e.target.value)}><option value="">{t("activity.choose_guest")}</option>{replacements.map(p=><option key={p.id} value={p.id}>{name(p.id)}</option>)}</select><button type="button" disabled={disabled||!target||!seatId||!replacementSeats.some(s=>s.seat_id===seatId)||!!vote} onClick={()=>send("replacement_propose",{target,seat_id:seatId})}>{t("activity.replace")}</button></details>}
    </>}
    {session.can_organize&&["completed","abandoned"].includes(phase)&&compatible&&<button type="button" disabled={disabled} onClick={()=>send("archive")}>{t("activity.archive")}</button>}
  </article>;
}

type ResultCardProps={slug:string;connection:string;id:string;module?:SessionSummary["module"];close:()=>void;onResult?:(value:unknown)=>void};
export function ResultCard(props:ResultCardProps){
  // Revoke the old presentation synchronously on a different result/scope.
  return <LoadedResultCard key={JSON.stringify([props.slug,props.connection,props.id,props.module??null])} {...props}/>;
}
function LoadedResultCard({slug,connection,id,module,close,onResult}:ResultCardProps){
  const Result=module?adapterFor(module)?.Result:undefined;
  const [result,setResult]=useState<{result:Record<string,JsonValue>;eligibility:string;completion_mode?:string}|null>(null),[error,setError]=useState("");
  useEffect(()=>{if(result)onResult?.(result.result);},[result,onResult]);
  useEffect(()=>{const abort=new AbortController();void roomRequest<{result:Record<string,JsonValue>;eligibility:string;completion_mode?:string}>(`rooms/${slug}/activity/result`,{connection_id:connection,activity_id:id},abort.signal).then(value=>{if(!abort.signal.aborted)setResult(value);}).catch(cause=>{if(!abort.signal.aborted)setError(failure(cause));});return()=>abort.abort();},[slug,connection,id]);
  return <section className={styles.panel}><h4>{t("activity.result")}</h4>{result?<>{Result?<Result result={result.result} eligibility={result.eligibility}/>:<><pre>{JSON.stringify(result.result,null,2)}</pre><p>{t(result.eligibility==="human_only"?"activity.human_rank":"activity.unrated")}</p></>}{result.completion_mode==="early_rated"&&<p>{"\u0414\u043e\u0441\u0440\u043e\u0447\u043d\u044b\u0439 \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u043e\u0432\u044b\u0439 \u0440\u0435\u0437\u0443\u043b\u044c\u0442\u0430\u0442"}</p>}</>:<p role="status">{error||t("activity.loading_view")}</p>}<button type="button" onClick={close}>{t("company.close")}</button></section>;
}
