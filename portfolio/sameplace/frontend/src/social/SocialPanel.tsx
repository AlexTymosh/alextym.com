"use client";
import {questions,type Questionnaire} from "./questionnaire";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { roomRequest } from "../rooms/client";
import type { RoomSummary } from "../rooms/client";
import { ROOM_ROOT } from "../room-transport";
import { t, command, failure, label } from "./helpers";
import { privacyKeys, type Social, type Privacy, type Salutation, type DirectoryVisibility } from "./types";
import styles from "./social.module.css";
import { InvitationInbox } from "./Discovery";
import { Company } from "./Company";
import { Skills } from "./Skills";

function ProfileForm({ data, submit, busy }: { data: Social; submit: (path: string, body: object) => Promise<void>; busy: boolean }) {
  const [nickname, setNickname] = useState(data.nickname||data.account_name?.slice(0,40)||""); const [avatar, setAvatar] = useState(data.avatar);
  const [privacy, setPrivacy] = useState<Privacy>(data.privacy);
  const [directoryName,setDirectoryName]=useState(data.directory_name||data.account_name||""),[description,setDescription]=useState(data.description??"");
  const [questionnaire,setQuestionnaire]=useState<Questionnaire>(data.questionnaire??{});
  const [salutation,setSalutation]=useState<Salutation>(data.salutation??"unset");
  const [directoryVisibility,setDirectoryVisibility]=useState<DirectoryVisibility>(data.directory_visibility??"listed");
  return <form className={styles.form} onSubmit={e => { e.preventDefault(); void submit("social/profile", { nickname, avatar, privacy, directory_name:directoryName, discoverable:data.discoverable??false, description, questionnaire, ...(salutation===(data.salutation??"unset")?{}:{salutation}), ...(directoryVisibility===(data.directory_visibility??"listed")?{}:{directory_visibility:directoryVisibility}) }); }}>
    <h3>{t("social.profile")}</h3><label>{t("social.nickname")}<input value={nickname} onChange={e=>setNickname(e.target.value)} required maxLength={40}/></label>
    <label>{t("discovery.display_name")}<input value={directoryName} onChange={e=>setDirectoryName(e.target.value)} maxLength={80}/></label>
    <label>{t("profile.salutation")}<select value={salutation} onChange={e=>setSalutation(e.target.value as Salutation)}>{(["unset","pan","pani"] as const).map(value=><option key={value} value={value}>{t(`profile.salutation_${value}`)}</option>)}</select></label>
    <label className={styles.check}><input type="checkbox" checked={directoryVisibility==="listed"} onChange={e=>setDirectoryVisibility(e.target.checked?"listed":"hidden")}/>{t("profile.directory_listed")}</label><p>{t("profile.directory_note")}</p>
    <label>{t("company.description")}<input value={description} maxLength={240} onChange={e=>setDescription(e.target.value)}/></label>
    <label>{t("social.avatar")}<select value={avatar} onChange={e=>setAvatar(e.target.value)}>{(["initials","circle","star","leaf"] as const).map(a=><option key={a} value={a}>{t(`avatar.${a}`)}</option>)}</select></label>
    <fieldset><legend>{t("social.privacy")}</legend>{privacyKeys.map(k=><label key={k} className={styles.check}><input type="checkbox" checked={privacy[k]} onChange={e=>setPrivacy(old=>({...old,[k]:e.target.checked}))}/>{t(`privacy.${k}`)}</label>)}</fieldset>
    <fieldset><legend>{t("questionnaire.title")}</legend><p>{t("questionnaire.notice")}</p>{questions.map(key=><label key={key}>{t(`questionnaire.${key}`)}<input maxLength={160} value={questionnaire[key]??""} onChange={e=>setQuestionnaire(old=>({...old,[key]:e.target.value}))}/></label>)}</fieldset>
    <p>{t("social.privacy_note")}</p><button disabled={busy}>{t("room.save")}</button>
  </form>;
}
function ProfileCard({data,submit,busy}:{data:Social;submit:(path:string,body:object)=>Promise<void>;busy:boolean}) {
  const [editing,setEditing]=useState(false);
  return <><div className={styles.profileCard}><span className={styles.profilePhoto}>{data.photo_url?
    // eslint-disable-next-line @next/next/no-img-element
    <img src={data.photo_url} alt="" referrerPolicy="no-referrer"/>:(data.directory_name||data.account_name||data.nickname||"?").slice(0,2).toUpperCase()}</span><div><h2>{data.salutation&&data.salutation!=="unset"?`${t(`profile.salutation_${data.salutation}`)} `:""}{data.directory_name||data.account_name||data.nickname}</h2><p>{data.nickname}</p><p>{data.description}</p></div><button type="button" aria-expanded={editing} aria-label={t("profile.edit")} title={t("profile.edit")} onClick={()=>setEditing(v=>!v)}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 20H4v-8L16 2l6 6-10 12ZM14 4l6 6"/></svg></button></div>{editing&&<ProfileForm data={data} busy={busy} submit={submit}/>}<Skills/></>;
}
export function SocialPanel({ rooms, inboxRevision, expanded=false, onProfile, mode="company", sharedAccount,sharedInvitations,onInvitationAccepted }: { sharedAccount?:import("../rooms/catalogue/SocialActivity").AccountSource;sharedInvitations?:import("../rooms/catalogue/activity-model").HubSnapshot<import("./types").DirectInvitation[]>;onInvitationAccepted?:()=>void;rooms?: RoomSummary[]; inboxRevision?: number; expanded?:boolean; onProfile?:(value:Social)=>void; mode?:"company"|"profile"|"notifications" }) {
  const [open,setOpen] = useState(expanded), [localData,setData] = useState<Social|null>(null), [error,setError] = useState(""), [busy,setBusy] = useState(false), [revision,setRevision] = useState(0);
  const running = useRef(false);
  const external=sharedAccount!==undefined,data=external?sharedAccount.data:localData;
  const loadError=error||sharedAccount?.error||"";
  function refresh(){setError("");setRevision(n=>n+1);sharedAccount?.refresh();}
  useEffect(()=>{
    if (!open||external) return;
    const controller = new AbortController();
    void roomRequest<Social>("social/me", undefined, controller.signal).then(value=>{if(!controller.signal.aborted){setData(value);setError("");onProfile?.(value);}}).catch(cause=>{if(!controller.signal.aborted){setData(null);setError(failure(cause));}});
    return ()=>controller.abort();
  },[open,revision,inboxRevision,onProfile,external]);
  async function submit(path:string, body:object) {
    if(running.current) return; running.current=true;setBusy(true);setError("");
    try { await roomRequest(path,{...command(),...body});refresh(); }
    catch(cause){setError(failure(cause));} finally{running.current=false;setBusy(false);}
  }
  return <section className={`${styles.panel} ${mode==="company"?styles.companyPanel:""}`}>{!expanded&&<button type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{t("social.menu")}</button>}
    {open&&<>{mode!=="company"&&<div className={styles.profileRefresh}><button onClick={refresh} disabled={sharedAccount?.loading}>{t("room.refresh")}</button></div>}{loadError&&<p role="alert">{loadError}</p>}{external&&!data&&!loadError&&<p role="status">{t("room.loading")}</p>}
    {mode==="company"&&<Company refresh={refresh} revision={revision+(inboxRevision??0)} refreshPending={sharedAccount?.loading}/>}
    {data&&mode==="profile"&&<><p className={styles.profileScope}>{t("profile.scope_notice")}</p><ProfileCard key={JSON.stringify([data.nickname,data.avatar,data.privacy,data.directory_name,data.description,data.questionnaire,data.salutation,data.directory_visibility,data.discoverable])} data={data} busy={busy} submit={submit}/></>}
    {data&&mode==="company"&&data.friends.some(f=>f.status==="blocked")&&<details><summary>{t("company.blocked")}</summary><ul className={styles.list}>{data.friends.filter(f=>f.status==="blocked").map(f=><li key={f.public_id}>{label(f.public_id,f.nickname)}<button disabled={busy} onClick={()=>void submit("social/friend",{target:f.public_id,action:"unblock"})}>{t("friend_action.unblock")}</button></li>)}</ul></details>}
    {mode==="notifications"&&<>{!external&&<p>{t("company.in_development")}</p>}<InvitationInbox revision={revision+(inboxRevision??0)} shared={sharedInvitations} onAccepted={onInvitationAccepted}/>{external&&data?.notices.length===0&&<p>{t("social.no_notices")}</p>}{data&&<ul className={`${styles.list} ${styles.noticeEnvelope}`}>{data.notices.map(n=><li key={n.id}><strong>{label(n.sender,n.nickname)}</strong> — {n.text} <Link prefetch={false} href={`${ROOM_ROOT}/r/${n.slug}`}>{t("social.join")}</Link> {!n.read&&<button disabled={busy} onClick={()=>void submit("social/read_notice",{notice_id:n.id})}>{t("social.read")}</button>}</li>)}</ul>}</>}
    {data&&rooms&&mode==="profile"&&(["favourites","recent"] as const).map(kind=><div key={kind}><h3>{t(`social.${kind}`)}</h3><ul>{data[kind].map(id=>rooms.find(r=>r.id===id)).filter((r):r is RoomSummary=>Boolean(r)).map(room=><li key={room.id}><Link prefetch={false} href={`${ROOM_ROOT}/r/${room.slug}`}>{room.name}</Link></li>)}</ul></div>)}
    </>}
  </section>;
}
