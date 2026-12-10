"use client";
import {useEffect,useRef,useState} from "react";
import { roomRequest, RoomRequestError, ROLES, type Role } from "../rooms/client";
import { t, command, failure, label } from "./helpers";
import type { Contact, SearchUser } from "./types";
import styles from "./company.module.css";
import {PostcardDialog} from "./PostcardDialog";
import {QuestionnairePages} from "./QuestionnairePages";
import {NotebookPhoto} from "./notebook/NotebookPhoto";
import {NotebookTabsRail} from "./notebook/NotebookTabsRail";
import {orderedContacts,contactRank} from "./notebook/contact-order";

const defaults:Contact={circle:"friend",description:"",photo_link:"",hide_show_online:false,hide_show_room:false,hide_show_last_seen:false,hide_allow_friend_invites:false};
type ContactRoom={slug:string;name:string;version:number;status:string;uid:string|null;roles:Role[]};
export function PersonPortrait({person}:{person:SearchUser}){
  const name=person.display_name||label(person.public_id,person.nickname);
  return <span className={styles.portrait}>{person.photo_url?
    // Existing server-approved account image, not a user-supplied external URL.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={person.photo_url} alt="" referrerPolicy="no-referrer" loading="lazy"/>:<span>{name.slice(0,2).toUpperCase()}</span>}</span>;
}
function AccessRow({room,target,busy,act}:{room:ContactRoom;target:string;busy:boolean;act:(path:string,body:object)=>Promise<void>}){
  const [roles,setRoles]=useState(room.roles);
  const [confirmRemove,setConfirmRemove]=useState(false);
  return <li className={styles.accessRow}><strong>{room.name}</strong><small>{t(room.status==="active"?"company.access_yes":room.status==="blocked"?"member.blocked":room.status==="pending"?"ui.invite_pending":"company.access_no")}</small>
    {room.status==="active"&&room.uid?<><fieldset><legend>{t("company.roles")}</legend>{ROLES.map(role=><label key={role}><input type="checkbox" checked={roles.includes(role)} onChange={e=>setRoles(old=>e.target.checked?[...old,role]:old.filter(v=>v!==role))}/>{t(`role.${role}`)}</label>)}</fieldset><button disabled={busy} onClick={()=>void act(`rooms/${room.slug}/roles`,{uid:room.uid,version:room.version,roles})}>{t("room.save")}</button><button disabled={busy} onClick={()=>setConfirmRemove(true)}>{t("company.remove_access")}</button></>:room.status!=="blocked"&&room.status!=="pending"&&<button disabled={busy} onClick={()=>void act(`rooms/${room.slug}/invite_friend`,{target})}>{t("discovery.invite")}</button>}
  {confirmRemove&&<PostcardDialog title={t("company.confirm_remove")} close={()=>setConfirmRemove(false)}><button type="button" disabled={busy} onClick={()=>{setConfirmRemove(false);void act(`rooms/${room.slug}/remove`,{uid:room.uid,version:room.version});}}>{t("company.remove_access")}</button><button type="button" onClick={()=>setConfirmRemove(false)}>{t("company.close")}</button></PostcardDialog>}</li>;
}
function ContactDialog({person,refresh,close}:{person:SearchUser;refresh:()=>void;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const node=dialog.current;if(node&&!node.open)node.showModal();return()=>{if(node?.open)node.close();};},[]);
  return <dialog ref={dialog} className={styles.dialog} aria-label={t("company.contact_settings")} onCancel={e=>{e.preventDefault();close();}}><div className={styles.dialogBar}><h2>{person.display_name||label(person.public_id,person.nickname)}</h2><button onClick={close} aria-label={t("company.close")}>×</button></div><ContactDetails person={person} refresh={refresh}/></dialog>;
}
function ContactDetails({person,refresh}:{person:SearchUser;refresh:()=>void}){
  const [contact,setContact]=useState<Contact>({...defaults,...person.contact});const [rooms,setRooms]=useState<ContactRoom[]>([]),[error,setError]=useState(""),[busy,setBusy]=useState(false),[saved,setSaved]=useState(false),[revision,setRevision]=useState(0);
  useEffect(()=>{const abort=new AbortController();void roomRequest<{rooms:ContactRoom[]}>("social/contact_rooms",{target:person.public_id},abort.signal).then(data=>{if(!abort.signal.aborted)setRooms(data.rooms);}).catch(cause=>{if(!abort.signal.aborted)setError(failure(cause));});return()=>abort.abort();},[person.public_id,revision]);
  async function act(path:string,body:object){if(busy)return;setBusy(true);setError("");setSaved(false);try{await roomRequest(path,{...command(),...body});setSaved(true);setRevision(n=>n+1);refresh();}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
  return <div className={styles.detail}><form onSubmit={e=>{e.preventDefault();void act("social/contact",{target:person.public_id,...contact});}}><h3>{t("company.contact_settings")}</h3><label>{t("experience.invite_circle")}<select value={contact.circle??"friend"} onChange={e=>setContact(old=>({...old,circle:e.target.value as NonNullable<Contact["circle"]>}))}>{(["friend","colleague","acquaintance"] as const).map(group=><option key={group} value={group}>{t(`experience.circle_${group}`)}</option>)}</select></label><label>{t("company.private_note")}<textarea maxLength={300} value={contact.description} onChange={e=>setContact(old=>({...old,description:e.target.value}))}/></label><label>{t("company.photo_link")}<input type="url" maxLength={2048} value={contact.photo_link} onChange={e=>setContact(old=>({...old,photo_link:e.target.value}))}/></label><p>{t("company.restrict_note")}</p>{(["hide_show_online","hide_show_room","hide_show_last_seen","hide_allow_friend_invites"] as const).map(key=><label key={key} className={styles.check}><input type="checkbox" checked={contact[key]} onChange={e=>setContact(old=>({...old,[key]:e.target.checked}))}/>{t(`company.${key}`)}</label>)}<button disabled={busy}>{t("room.save")}</button></form><h3>{t("company.room_access")}</h3><p>{t("company.room_access_note")}</p><ul className={styles.accessList}>{rooms.map(room=><AccessRow key={`${room.slug}:${room.version}`} room={room} target={person.public_id} busy={busy} act={act}/>)}</ul>{saved&&<p role="status">{t("company.saved")}</p>}{error&&<p role="alert">{error}</p>}</div>;
}
type DirectoryPage={users:SearchUser[];has_more?:boolean;contacts?:SearchUser[]};
async function readDirectory(query:string,offset:number,signal:AbortSignal):Promise<DirectoryPage>{
  try{return await roomRequest<DirectoryPage>("social/search",{query,offset,include_contacts:true},signal);}
  catch(cause){if(signal.aborted||!(cause instanceof RoomRequestError)||cause.status!==422)throw cause;return roomRequest<DirectoryPage>("social/search",{query,offset},signal);}
}
export function Company({refresh,revision=0,refreshPending=false}:{refresh:()=>void;revision?:number;refreshPending?:boolean}){
  const [query,setQuery]=useState(""),[activeQuery,setActiveQuery]=useState(""),[results,setResults]=useState<SearchUser[]>([]),[more,setMore]=useState(false),[offset,setOffset]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(""),[selected,setSelected]=useState<string|null>(null),[reload,setReload]=useState(0);
  const [page,setPage]=useState(0);
  const [contacts,setContacts]=useState<SearchUser[]|null|undefined>(undefined),[contactId,setContactId]=useState<string|null>(null),[directoryMode,setDirectoryMode]=useState(true);
  const current=useRef({generation:0});
  useEffect(()=>{const abort=new AbortController(),generation=++current.current.generation;void readDirectory(activeQuery,offset,abort.signal).then(data=>{if(!abort.signal.aborted&&generation===current.current.generation){setResults(old=>offset?[...old.filter(p=>!data.users.some(x=>x.public_id===p.public_id)),...data.users]:data.users);setContacts(data.contacts??null);setMore(!!data.has_more);setError("");setBusy(false);}}).catch(cause=>{if(!abort.signal.aborted&&generation===current.current.generation){setResults([]);setContacts(undefined);setMore(false);setError(failure(cause));setBusy(false);}});return()=>abort.abort();},[activeQuery,offset,reload,revision]);
  function search(){setDirectoryMode(true);setSelected(null);setPage(0);setBusy(true);setError("");setOffset(0);setActiveQuery(query.trim());setReload(n=>n+1);}
  function update(){setOffset(0);setReload(n=>n+1);refresh();}
  async function friend(person:SearchUser,action:string){if(busy)return;setBusy(true);setError("");try{await roomRequest("social/friend",{...command(),target:person.public_id,action});update();}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
  const accepted=orderedContacts(contacts??[]);
  const notebookMode=!directoryMode&&contacts!==null;
  const displayed=notebookMode?accepted:results;
  const contactIndex=accepted.findIndex(person=>person.public_id===contactId);
  const index=notebookMode?Math.max(0,contactIndex):Math.min(page,Math.max(0,displayed.length-1));
  const person=displayed[index];
  const rank=person?contactRank(accepted,person.public_id):null;
  const chosen=person?.public_id===selected&&person?.status==="accepted"?person:null;
  function chooseContact(id:string){setSelected(null);setContactId(id);setDirectoryMode(false);setQuery("");}
  function turn(next:number){const target=displayed[next];if(!target)return;setSelected(null);if(notebookMode)setContactId(target.public_id);else setPage(next);}
  function allParticipants(){setDirectoryMode(true);setSelected(null);setPage(0);setQuery("");setActiveQuery("");setOffset(0);setBusy(true);setReload(n=>n+1);}
  function myContacts(){setDirectoryMode(false);setSelected(null);setQuery("");}
  return <section className={styles.company} aria-label={t("company.heading")}>
    {error&&<p role="alert">{error}</p>}
    {contacts===null&&<p role="status">{t("company.contact_index_unavailable")}</p>}
    {person&&<div className={styles.notebookFrame} data-has-tabs={accepted.length>0}>
      {accepted.length>0&&<NotebookTabsRail contacts={accepted} active={rank!==null?person.public_id:null} onSelect={chooseContact} portrait={p=><PersonPortrait person={p}/>}/>}
      <div className={styles.grid}>
        <article key={person.public_id} className={styles.card}>
          <div className={styles.cardPhoto}>
            <NotebookPhoto id={person.public_id} caption={person.nickname||person.display_name||label(person.public_id,person.nickname)}>
              {person.contact?.photo_link?<a href={person.contact.photo_link} target="_blank" rel="noopener noreferrer" aria-label={t("company.photo_link")}><PersonPortrait person={person}/></a>:<PersonPortrait person={person}/>}
            </NotebookPhoto>
            <p className={styles.presenceNote}>{person.presence?t(`presence.${person.presence}`):t("hub.friends_unknown")}</p>
          </div>
          <div className={styles.cardBody}>
            <div className={styles.pageContent}>
              <h3>{person.salutation&&person.salutation!=="unset"?`${t(`profile.salutation_${person.salutation}`)} `:""}{person.display_name||label(person.public_id,person.nickname)}</h3>
              {person.nickname&&person.nickname!==person.display_name&&<small>{person.nickname}</small>}
              <p><strong>{t("company.notebook_about")} </strong>{person.description||t("company.no_description")}</p>
              <QuestionnairePages key={person.public_id} person={person}/>
              {person.status!=="accepted"&&person.status!=="none"&&<small>{t(`friend.${person.status}`)}</small>}
            </div>
            <div className={styles.pageFooter}>
              <div className={styles.actions}>
              {person.status==="none"?<button disabled={busy} onClick={()=>void friend(person,"request")}>{t("discovery.add")}</button>:person.status==="incoming"?<><button disabled={busy} onClick={()=>void friend(person,"accept")}>{t("friend_action.accept")}</button><button disabled={busy} onClick={()=>void friend(person,"decline")}>{t("friend_action.decline")}</button></>:person.status==="outgoing"?<button disabled={busy} onClick={()=>void friend(person,"cancel")}>{t("friend_action.cancel")}</button>:person.status==="accepted"?<><button type="button" disabled={busy} onClick={()=>setSelected(old=>old===person.public_id?null:person.public_id)} aria-expanded={selected===person.public_id}>{t("company.contact_settings")}</button><details data-dismiss-outside="true"><summary aria-label={t("company.contact_actions")} title={t("company.contact_actions")}>...</summary><div><button disabled={busy} onClick={()=>void friend(person,"remove")}>{t("friend_action.remove")}</button><button disabled={busy} onClick={()=>void friend(person,"block")}>{t("friend_action.block")}</button></div></details></>:null}
              </div>
              {rank!==null&&<span className={styles.pageNumber} aria-live="polite">{rank}/{accepted.length}</span>}
            </div>
          </div>
        </article>
      </div>
    </div>}
    {!person&&!error&&<p role="status">{busy||contacts===undefined?t("room.loading"):notebookMode?t("company.no_contacts"):t("discovery.empty")}</p>}
    {!notebookMode&&person&&<label className={styles.directoryPicker}>{t("company.directory_results",{current:index+1,total:displayed.length})}<select value={index} disabled={busy} onChange={e=>turn(Number(e.target.value))}>{displayed.map((entry,i)=><option key={entry.public_id} value={i}>{entry.display_name||label(entry.public_id,entry.nickname)}</option>)}</select></label>}
    {!notebookMode&&more&&<button type="button" disabled={busy} onClick={()=>{setBusy(true);setOffset(n=>n+20);}}>{t("company.more")}</button>}
    <form className={styles.search} onSubmit={e=>{e.preventDefault();search();}}>
      <label>{t("discovery.query")}<input type="search" maxLength={254} value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <button disabled={busy}>{t("discovery.search")}</button>
      <button type="button" disabled={busy} aria-pressed={!notebookMode} onClick={allParticipants}>{t("company.all")}</button>
      <button type="button" disabled={busy||contacts==null} aria-pressed={notebookMode} onClick={myContacts}>{t("company.my_contacts")}</button>
      <button type="button" disabled={busy||refreshPending} onClick={refresh}>{t("room.refresh")}</button>
    </form>
    {chosen&&<ContactDialog key={chosen.public_id} person={chosen} refresh={update} close={()=>setSelected(null)}/>}
  </section>;
}
