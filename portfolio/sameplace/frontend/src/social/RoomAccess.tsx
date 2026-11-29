"use client";
import {useState,type ReactNode} from "react";
import {roomRequest,type Room,type RoomPerson} from "../rooms/client";
import type {Snapshot} from "./types";
import {t,label,command,failure} from "./helpers";
import {RoomInvites} from "./Discovery";
import styles from "./social.module.css";
function Portrait({person,name}:{person?:RoomPerson;name:string}){return <span className={styles.accessPortrait}>{name.slice(0,2).toUpperCase()}{person?.photo_url&&
  // eslint-disable-next-line @next/next/no-img-element
  <img src={person.photo_url} alt="" referrerPolicy="no-referrer" onError={e=>{e.currentTarget.hidden=true;}}/>}</span>;}
export function RoomAccess({room,profiles,snapshot,invite,changed}:{room:Room;profiles:RoomPerson[];snapshot:Snapshot|null;invite:ReactNode;changed:()=>Promise<void>}){
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  async function moderate(uid:string,action:"remove"|"block"|"unblock"){if(busy)return;setBusy(true);setError("");try{await roomRequest(`rooms/${room.slug}/${action}`,{...command(),version:room.version,uid});await changed();}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
  const selfUid=profiles.find(p=>p.public_id===snapshot?.people.find(p=>p.self)?.id)?.uid;
  const present=snapshot?.people??[];const ids=new Set(present.map(p=>p.id));
  const active=new Set(room.members?.filter(p=>p.status==="active").map(p=>p.uid)??[]);
  const absent=profiles.filter(p=>!ids.has(p.public_id)&&p.uid&&active.has(p.uid));
  return <section className={styles.panel}><h3>{t("modern.room_access")}</h3><details open><summary>{t("modern.present")} ({present.length})</summary><ul className={styles.accessList}>{present.map(p=>{const person=profiles.find(x=>x.public_id===p.id),name=person?.display_name||label(p.id,p.nickname);return <li key={p.id}><Portrait person={person} name={name}/><strong>{name}</strong></li>;})}</ul></details>{room.members&&<details><summary>{t("modern.absent")} ({absent.length})</summary><ul className={styles.accessList}>{absent.map(p=><li key={p.public_id}><Portrait person={p} name={p.display_name||t("retro.guest")}/><strong>{p.display_name||t("retro.guest")}</strong></li>)}</ul></details>}{room.can_moderate&&room.members&&selfUid&&<details><summary>{t("member.title")}</summary>{room.members.filter(m=>!m.owner&&m.uid!==selfUid).map(m=><div key={m.uid}><strong>{profiles.find(p=>p.uid===m.uid)?.display_name||t("retro.guest")}</strong>{m.status==="active"&&<><button type="button" disabled={busy} onClick={()=>void moderate(m.uid,"remove")}>{t("member.remove")}</button><button type="button" disabled={busy} onClick={()=>void moderate(m.uid,"block")}>{t("member.block")}</button></>}{m.status==="blocked"&&<button type="button" disabled={busy} onClick={()=>void moderate(m.uid,"unblock")}>{t("member.unblock")}</button>}</div>)}</details>}{error&&<p role="alert">{error}</p>}{room.can_invite&&<details><summary>{t("discovery.invite_friends")}</summary><RoomInvites room={room}/>{invite}</details>}</section>;
}
