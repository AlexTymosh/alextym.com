"use client";
import {useState} from "react";
import {t} from "../../social/helpers";
import {HubIcon} from "./HubIcon";
import type {GroupAction,RoomGroups,RoomGroup} from "./groups";
import styles from "../../design-system/hub.module.css";
export type GroupControlsProps={snapshot:RoomGroups;busy:boolean;error:string;act:(action:GroupAction)=>Promise<boolean>};
export function GroupNavigation({snapshot,busy,error,act,selected,onSelect,onCreateOpen}:{onCreateOpen?:()=>void;selected:string|null;onSelect:(id:string)=>void}&GroupControlsProps){
 const [creating,setCreating]=useState(false),[name,setName]=useState("");
 return <section className={styles.navGroup} aria-label={t("hub.groups")}><h3>{t("hub.groups")}</h3>
 {snapshot.groups.map(group=><button key={group.id} type="button" aria-current={selected===group.id?"page":undefined} aria-label={group.name} title={group.name} onClick={()=>onSelect(group.id)}><HubIcon name="room"/><span>{group.name}</span></button>)}
 <button type="button" disabled={busy||snapshot.groups.length>=20} aria-label={t("hub.group_create")} title={t("hub.group_create")} onClick={()=>{if(!creating)onCreateOpen?.();setCreating(v=>!v);}} aria-expanded={creating}><HubIcon name="add"/><span>{t("hub.group_create")}</span></button>
 {creating&&<form className={styles.groupForm} onSubmit={e=>{e.preventDefault();if(!name.trim()||busy)return;void act({action:"create",name:name.trim()}).then(ok=>{if(ok){setName("");setCreating(false);}});}}><label>{t("hub.group_name")}<input required maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label><button type="submit" disabled={busy||!name.trim()}>{t("room.save")}</button><button type="button" disabled={busy} onClick={()=>setCreating(false)}>{t("company.close")}</button></form>}
 {error&&<p role="alert" className={styles.groupError}>{error}</p>}
 </section>;
}
export function GroupEditor({group,snapshot,busy,act,error}:{group:RoomGroup}&GroupControlsProps){
 const [name,setName]=useState(group.name),[confirm,setConfirm]=useState(false);
 const index=snapshot.groups.findIndex(g=>g.id===group.id);
 return <section className={styles.groupEditor} aria-label={t("hub.group_manage")}><form onSubmit={e=>{e.preventDefault();if(name.trim()&&name.trim()!==group.name)void act({action:"rename",group_id:group.id,name:name.trim()});}}><label>{t("hub.group_name")}<input required maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label><button type="submit" disabled={busy||!name.trim()||name.trim()===group.name}>{t("room.save")}</button></form>
 <div className={styles.groupActions}><button type="button" disabled={busy||index<=0} onClick={()=>void act({action:"move",group_id:group.id,direction:"up"})}>{t("hub.group_up")}</button><button type="button" disabled={busy||index>=snapshot.groups.length-1} onClick={()=>void act({action:"move",group_id:group.id,direction:"down"})}>{t("hub.group_down")}</button><button type="button" disabled={busy} onClick={()=>setConfirm(true)}>{t("hub.group_delete")}</button></div>
 {error&&<p role="alert" className={styles.groupError}>{error}</p>}
 {confirm&&<div role="group" aria-label={t("hub.group_delete_confirm")}><p>{t("hub.group_delete_confirm")}</p><button type="button" disabled={busy} onClick={()=>void act({action:"delete",group_id:group.id}).then(ok=>{if(ok)setConfirm(false);})}>{t("hub.group_delete")}</button><button type="button" disabled={busy} onClick={()=>setConfirm(false)}>{t("company.close")}</button></div>}
 </section>;
}
export function RoomGroupMembership({roomId,snapshot,busy,error,act}:{roomId:string}&GroupControlsProps){return <section className={styles.groupEditor}><h3>{t("hub.groups")}</h3>{snapshot.groups.length===0?<p>{t("hub.groups_empty")}</p>:snapshot.groups.map(g=><label className={styles.groupMembership} key={g.id}><input type="checkbox" checked={g.room_ids.includes(roomId)} disabled={busy} onChange={e=>void act({action:e.target.checked?"add":"remove",group_id:g.id,room_id:roomId})}/>{g.name}</label>)}{error&&<p role="alert">{error}</p>}</section>;}
