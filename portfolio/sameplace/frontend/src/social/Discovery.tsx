"use client";
import {useLocalClock} from "../rooms/catalogue/useHubActivity";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { roomRequest, type Room } from "../rooms/client";
import { ROOM_ROOT } from "../room-transport";
import { t, command, failure, label } from "./helpers";
import type { DirectInvitation, SearchUser, Social } from "./types";
import styles from "./social.module.css";

export function Discovery({ refresh }: { refresh: () => void }) {
  const [query,setQuery]=useState("");
  const [results,setResults]=useState<SearchUser[]|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const running=useRef(false);
  async function search(){
    if(running.current || query.trim().length<2)return;
    running.current=true;setBusy(true);setError("");setResults(null);
    try {const data=await roomRequest<{users:SearchUser[]}>("social/search",{query:query.trim()});setResults(data.users);}
    catch(cause){setError(failure(cause));}finally{running.current=false;setBusy(false);}
  }
  async function friend(person:SearchUser){
    if(running.current)return;
    running.current=true;setBusy(true);setError("");
    const action=person.status==="incoming"?"accept":"request";
    try {await roomRequest("social/friend",{...command(),target:person.public_id,action});setResults(old=>old?.map(p=>p.public_id===person.public_id?{...p,status:action==="accept"?"accepted":"outgoing"}:p)??null);refresh();}
    catch(cause){setError(failure(cause));}finally{running.current=false;setBusy(false);}
  }
  return <section className={styles.panel}><h3>{t("discovery.title")}</h3><p>{t("discovery.note")}</p>
    <form className={styles.form} onSubmit={e=>{e.preventDefault();void search();}}><label>{t("discovery.query")}<input type="search" required minLength={2} maxLength={254} value={query} onChange={e=>setQuery(e.target.value)} /></label><button disabled={busy}>{t("discovery.search")}</button></form>
    {error&&<p role="alert">{error}</p>}{results&&(!results.length?<p role="status">{t("discovery.empty")}</p>:<ul className={styles.list}>{results.map(person=><li key={person.public_id}><span className={styles.avatar} aria-hidden="true">{label(person.public_id,person.nickname).slice(0,2).toUpperCase()}</span><div><strong>{person.display_name||label(person.public_id,person.nickname)}</strong>{person.display_name&&person.nickname&&<small> · {person.nickname}</small>}</div>{person.status==="none"||person.status==="incoming"?<button disabled={busy} onClick={()=>void friend(person)}>{t(person.status==="incoming"?"friend_action.accept":"discovery.add")}</button>:<span>{t(`friend.${person.status}`)}</span>}</li>)}</ul>)}
  </section>;
}

export function RoomInvites({room}:{room:Room}){
  const [friends,setFriends]=useState<Social["friends"]|null>(null),[sent,setSent]=useState<Record<string,boolean>>({}),[error,setError]=useState(""),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
  const running=useRef(false);
  useEffect(()=>{const abort=new AbortController();void roomRequest<Social>("social/me",undefined,abort.signal).then(data=>{if(!abort.signal.aborted)setFriends(data.friends.filter(p=>p.status==="accepted"));}).catch(cause=>{if(!abort.signal.aborted)setError(failure(cause));});return()=>abort.abort();},[revision]);
  async function send(target:string){if(running.current)return;running.current=true;setBusy(true);setError("");try{const result=await roomRequest<{sent:boolean}>(`rooms/${room.slug}/invite_friend`,{...command(),target});setSent(old=>({...old,[target]:result.sent}));}catch(cause){setError(failure(cause));}finally{running.current=false;setBusy(false);}}
  if(!room.can_invite)return null;
  return <section className={styles.panel}><h3>{t("discovery.invite_friends")}</h3><p>{t("discovery.invite_note")}</p><button type="button" onClick={()=>{setSent({});setRevision(v=>v+1);}}>{t("room.refresh")}</button>{error&&<p role="alert">{error}</p>}{friends&&(!friends.length?<p>{t("discovery.no_friends")}</p>:<ul className={styles.list}>{friends.map(friend=><li key={friend.public_id}><span className={styles.avatar} aria-hidden="true">{label(friend.public_id,friend.nickname).slice(0,2).toUpperCase()}</span><strong>{label(friend.public_id,friend.nickname)}</strong><button type="button" disabled={busy||friend.public_id in sent} onClick={()=>void send(friend.public_id)}>{t(friend.public_id in sent?(sent[friend.public_id]?"ui.invite_pending":"company.access_yes"):"discovery.invite")}</button></li>)}</ul>)}</section>;
}

export function InvitationInbox({revision,compact=false,slug,onAccepted,shared}:{revision:number;compact?:boolean;slug?:string;onAccepted?:()=>void;shared?:import("../rooms/catalogue/activity-model").HubSnapshot<DirectInvitation[]>}){
  const router=useRouter();
  const [localItems,setItems]=useState<DirectInvitation[]|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
  const external=shared!==undefined,items=external?shared.data:localItems;
  const loadError=error||shared?.error||"";
  function reload(){setError("");if(shared)shared.refresh();else setRefresh(v=>v+1);}
  const running=useRef(false);
  useEffect(()=>{if(external)return;const abort=new AbortController();void roomRequest<{invitations:DirectInvitation[]}>("social/invitations",undefined,abort.signal).then(data=>{if(!abort.signal.aborted){setItems(data.invitations);setError("");}}).catch(cause=>{if(!abort.signal.aborted)setError(failure(cause));});return()=>abort.abort();},[revision,refresh,external]);
  async function answer(item:DirectInvitation,accept:boolean){if(running.current)return;running.current=true;setBusy(true);setError("");try{const result=await roomRequest<{slug?:string}>("social/invite_answer",{...command(),invitation_id:item.id,accept});if(accept&&result.slug){setItems(old=>old?.filter(entry=>entry.id!==item.id)??[]);if(shared)shared.refresh();onAccepted?.();router.push(`${ROOM_ROOT}/r/${result.slug}`);return;}reload();}catch(cause){setError(failure(cause));}finally{running.current=false;setBusy(false);}}
  const now=useLocalClock(external);
  const visible=items?.filter(item=>(!slug||item.slug===slug)&&(!external||item.expires_at_ms>now))??[];
  if(compact&&!visible.length&&!loadError)return null;
  return <section className={`${styles.panel} ${styles.envelope}`}><h3>{t("discovery.inbox")}</h3><button type="button" onClick={reload} disabled={shared?.loading}>{t("room.refresh")}</button>{loadError&&<p role="alert">{loadError}</p>}{loadError?null:items===null?<p role="status">{t("room.loading")}</p>:!visible.length?<p>{t("social.no_notices")}</p>:<ul className={styles.list}>{visible.map(item=><li key={item.id}><strong>{item.room_name}</strong><span>{label(item.sender.public_id,item.sender.nickname)}</span><button disabled={busy} onClick={()=>void answer(item,true)}>{t("ui.accept_enter")}</button><button disabled={busy} onClick={()=>void answer(item,false)}>{t("friend_action.decline")}</button></li>)}</ul>}</section>;
}
