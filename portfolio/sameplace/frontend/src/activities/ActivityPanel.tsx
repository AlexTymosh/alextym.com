"use client";
import {useEffect, useRef, useState} from "react";
import Link from "next/link";
import type {MessageKey} from "../i18n/messages";
import {roomRequest, type Room} from "../rooms/client";
import {command, failure, t} from "../social/helpers";
import type {Snapshot} from "../social/types";
import type {SessionSummary, ActivityManifest} from "./wire.generated";
import styles from "../social/social.module.css";

type Lobby = {revision:number;proposal_id:string|null;people:{id:string;name:string;intent:"play"|"company"|"undecided";selected:boolean}[];arrivals:{id:string;name:string}[];configured:boolean;promoting:boolean};
type Data = {lobby:Lobby;can_organize:boolean};
type Sessions = {active:SessionSummary|null;sessions:SessionSummary[];next_offset:number|null};

/** A room-owned drawer, never mounts/disposes room AV or a game renderer. */
export function ActivityPanel({room,snapshot,onLounge}:{room:Room;snapshot:Snapshot;onLounge:()=>void}) {
  const connection=snapshot.activity_runtime?.connection_id??"";
  const revision=snapshot.activity_runtime?.revision;
  const membership=snapshot.people.map(p=>p.id).sort().join(":");
  const self=snapshot.people.find(p=>p.self)?.id;
  const [data,setData]=useState<Data|null>(null),[sessions,setSessions]=useState<Sessions|null>(null),[modules,setModules]=useState<ActivityManifest[]>([]);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
  const pending=useRef(false);
  useEffect(()=>{
    if(!connection)return;
    const abort=new AbortController();
    const path=`rooms/${room.slug}/activity/`;
    void roomRequest<Data & {session_page:Sessions;modules:ActivityManifest[]}>(path+"status",{connection_id:connection},abort.signal)
      .then(value=>{if(!abort.signal.aborted){setData({lobby:value.lobby,can_organize:value.can_organize});setSessions(value.session_page);setModules(value.modules);setError("");}})
      .catch(cause=>{if(!abort.signal.aborted){setData(null);setSessions(null);setModules([]);setError(failure(cause));}});
    return()=>abort.abort();
  },[room.slug,connection,revision,membership,refresh]);
  async function send(operation:string,payload:object){
    if(pending.current||!connection)return;
    pending.current=true;setBusy(true);setError("");
    try{await roomRequest(`rooms/${room.slug}/activity/${operation}`,{connection_id:connection,...payload});}
    catch(cause){setError(failure(cause));}
    finally{pending.current=false;setBusy(false);setRefresh(n=>n+1);}
  }
  function lobby(action:string,extra:object={}){if(data)void send("lobby",{action,expected_revision:data.lobby.revision,...extra});}
  function intent(session:SessionSummary,action:string){void send("intent",{command:{...command(),activity_id:session.activity_id,expected_revision:session.revision,action}});}
  async function returnToLounge(){
    if(pending.current)return;
    pending.current=true;setBusy(true);setError("");
    try{await roomRequest(`rooms/${room.slug}/location/move`,{...command(),location:"lounge"});onLounge();}
    catch(cause){setError(failure(cause));}
    finally{pending.current=false;setBusy(false);}
  }
  const active=sessions?.active;
  const mySeat=active?.seats.find(s=>s.participant_id===self);
  const recent=sessions?.sessions.find(s=>s.lifecycle==="completed");
  const l=data?.lobby;
  const selected=l?.people.filter(p=>p.selected).map(p=>p.id)??[];
  // Generic host has no authority to invent a module configuration. Real modules
  // provide a reviewed config editor and renderer in later stages.
  if(!connection)return null;
  return <section className={styles.panel} aria-label={t("activity.panel")}>
    <h3>{t("activity.panel")}</h3>
    {l?.arrivals.map(p=><p key={p.id}>{t("activity.arrival",{name:p.name})} <button type="button" disabled={busy||!!l.proposal_id} onClick={()=>lobby("propose")}>{t("activity.next_with",{name:p.name})}</button></p>)}
    {!!modules.length&&<ul>{modules.map(m=><li key={m.module_id}>{t(m.display_name_key as MessageKey)}</li>)}</ul>}
    {active&&<div><strong>{t(`activity.phase_${active.lifecycle}`)}</strong><ul>{active.seats.map(s=><li key={s.seat_id}>{snapshot.people.find(p=>p.id===s.participant_id)?.nickname||t("activity.reserved")} — {t(s.ready?"activity.ready":"activity.waiting")}</li>)}</ul>
      {mySeat&&["configuring","ready"].includes(active.lifecycle)&&<button type="button" disabled={busy} onClick={()=>intent(active,mySeat.ready?"unready":"ready")}>{t(mySeat.ready?"activity.unready":"activity.confirm")}</button>}
      {active.can_organize&&active.lifecycle==="ready"&&<button type="button" disabled={busy} onClick={()=>intent(active,"start")}>{t("activity.start")}</button>}
    </div>}
    {!active&&recent&&<div><strong>{t("activity.phase_completed")}</strong><button type="button" disabled={busy} onClick={()=>void returnToLounge()}>{t("activity.lounge")}</button><Link href="/">{t("activity.exit")}</Link></div>}
    {data&&!l?.proposal_id&&(modules.length>0||!!active||!!recent)&&<button type="button" disabled={busy} onClick={()=>lobby("propose")}>{t("activity.new_party")}</button>}
    {l?.proposal_id&&<div><button type="button" disabled={busy} onClick={()=>lobby("intent",{intent:"play"})}>{t("activity.play")}</button><button type="button" disabled={busy} onClick={()=>lobby("intent",{intent:"company"})}>{t("activity.company")}</button>
      <ul>{l.people.map(p=><li key={p.id}><label>{data?.can_organize&&l.configured&&<input type="checkbox" disabled={busy||p.intent!=="play"} checked={p.selected} onChange={e=>lobby("select",{selected:e.target.checked?[...selected,p.id]:selected.filter(id=>id!==p.id)})}/>} {p.name} — {t(`activity.intent_${p.intent}`)}</label></li>)}</ul>
      {data?.can_organize&&l.configured&&<button type="button" disabled={busy||!!active||!selected.length} onClick={()=>lobby("promote")}>{t("activity.prepare")}</button>}
    </div>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
