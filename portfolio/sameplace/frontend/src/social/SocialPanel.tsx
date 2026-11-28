"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { roomRequest } from "../rooms/client";
import type { RoomSummary } from "../rooms/client";
import { ROOM_ROOT } from "../room-transport";
import { t, command, failure, label } from "./helpers";
import { privacyKeys, type Social, type Privacy } from "./types";
import styles from "./social.module.css";
import { InvitationInbox } from "./Discovery";
import { Company } from "./Company";

function ProfileForm({ data, submit, busy }: { data: Social; submit: (path: string, body: object) => Promise<void>; busy: boolean }) {
  const [nickname, setNickname] = useState(data.nickname||data.account_name?.slice(0,40)||""); const [avatar, setAvatar] = useState(data.avatar);
  const [privacy, setPrivacy] = useState<Privacy>(data.privacy);
  const [directoryName,setDirectoryName]=useState(data.directory_name||data.account_name||""),[description,setDescription]=useState(data.description??"");
  return <form className={styles.form} onSubmit={e => { e.preventDefault(); void submit("social/profile", { nickname, avatar, privacy, directory_name:directoryName, discoverable:false, description }); }}>
    <h3>{t("social.profile")}</h3><label>{t("social.nickname")}<input value={nickname} onChange={e=>setNickname(e.target.value)} required maxLength={40}/></label>
    <label>{t("discovery.display_name")}<input value={directoryName} onChange={e=>setDirectoryName(e.target.value)} maxLength={80}/></label>
    <label>{t("company.description")}<input value={description} maxLength={240} onChange={e=>setDescription(e.target.value)}/></label><p>{t("company.directory_note")}</p>
    <label>{t("social.avatar")}<select value={avatar} onChange={e=>setAvatar(e.target.value)}>{(["initials","circle","star","leaf"] as const).map(a=><option key={a} value={a}>{t(`avatar.${a}`)}</option>)}</select></label>
    <fieldset><legend>{t("social.privacy")}</legend>{privacyKeys.map(k=><label key={k} className={styles.check}><input type="checkbox" checked={privacy[k]} onChange={e=>setPrivacy(old=>({...old,[k]:e.target.checked}))}/>{t(`privacy.${k}`)}</label>)}</fieldset>
    <p>{t("social.privacy_note")}</p><button disabled={busy}>{t("room.save")}</button>
  </form>;
}
export function SocialPanel({ rooms, inboxRevision, expanded=false, onProfile, mode="company" }: { rooms?: RoomSummary[]; inboxRevision?: number; expanded?:boolean; onProfile?:(value:Social)=>void; mode?:"company"|"profile"|"notifications" }) {
  const [open,setOpen] = useState(expanded), [data,setData] = useState<Social|null>(null), [error,setError] = useState(""), [target,setTarget] = useState(""), [busy,setBusy] = useState(false), [revision,setRevision] = useState(0);
  const running = useRef(false);
  useEffect(()=>{
    if (!open) return;
    const controller = new AbortController();
    void roomRequest<Social>("social/me", undefined, controller.signal).then(value=>{if(!controller.signal.aborted){setData(value);setError("");onProfile?.(value);}}).catch(cause=>{if(!controller.signal.aborted){setData(null);setError(failure(cause));}});
    return ()=>controller.abort();
  },[open,revision,inboxRevision,onProfile]);
  async function submit(path:string, body:object) {
    if(running.current) return; running.current=true;setBusy(true);setError("");
    try { await roomRequest(path,{...command(),...body});setRevision(n=>n+1); }
    catch(cause){setError(failure(cause));} finally{running.current=false;setBusy(false);}
  }
  return <section className={styles.panel}>{!expanded&&<button type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{t("social.menu")}</button>}
    {open&&<><button onClick={()=>setRevision(n=>n+1)}>{t("room.refresh")}</button>{error&&<p role="alert">{error}</p>}
    {mode==="company"&&<Company refresh={()=>setRevision(n=>n+1)} revision={revision+(inboxRevision??0)}/>}
    {data&&mode==="profile"&&<><ProfileForm key={JSON.stringify([data.nickname,data.avatar,data.privacy,data.directory_name,data.description])} data={data} busy={busy} submit={submit}/><details><summary>{t("discovery.advanced")}</summary><p>{t("social.public_id")}: <code>{data.public_id}</code> <button onClick={()=>void navigator.clipboard.writeText(data.public_id).catch(()=>setError(t("error.UNAVAILABLE")))}>{t("room.copy")}</button></p><form className={styles.form} onSubmit={e=>{e.preventDefault();void submit("social/friend",{target,action:"request"});}}><label>{t("social.friend_code")}<input required pattern="[a-f0-9]{32}" value={target} onChange={e=>setTarget(e.target.value)}/></label><button disabled={busy}>{t("social.request")}</button></form></details></>}
    {data&&mode==="company"&&data.friends.some(f=>f.status==="blocked")&&<details><summary>{t("company.blocked")}</summary><ul className={styles.list}>{data.friends.filter(f=>f.status==="blocked").map(f=><li key={f.public_id}>{label(f.public_id,f.nickname)}<button disabled={busy} onClick={()=>void submit("social/friend",{target:f.public_id,action:"unblock"})}>{t("friend_action.unblock")}</button></li>)}</ul></details>}
    {mode==="notifications"&&<><p>{t("company.in_development")}</p><InvitationInbox revision={revision+(inboxRevision??0)}/>{data&&<ul className={`${styles.list} ${styles.noticeEnvelope}`}>{data.notices.map(n=><li key={n.id}><strong>{label(n.sender,n.nickname)}</strong> — {n.text} <Link prefetch={false} href={`${ROOM_ROOT}/r/${n.slug}`}>{t("social.join")}</Link> {!n.read&&<button disabled={busy} onClick={()=>void submit("social/read_notice",{notice_id:n.id})}>{t("social.read")}</button>}</li>)}</ul>}</>}
    {data&&rooms&&mode==="profile"&&(["favourites","recent"] as const).map(kind=><div key={kind}><h3>{t(`social.${kind}`)}</h3><ul>{data[kind].map(id=>rooms.find(r=>r.id===id)).filter((r):r is RoomSummary=>Boolean(r)).map(room=><li key={room.id}><Link prefetch={false} href={`${ROOM_ROOT}/r/${room.slug}`}>{room.name}</Link></li>)}</ul></div>)}
    </>}
  </section>;
}
