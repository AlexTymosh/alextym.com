"use client";
import type {ReactNode} from "react";
import type {Room,RoomPerson} from "../rooms/client";
import type {Snapshot} from "./types";
import {t,label} from "./helpers";
import {RoomInvites} from "./Discovery";
import styles from "./social.module.css";
function Portrait({person,name}:{person?:RoomPerson;name:string}){return <span className={styles.accessPortrait}>{name.slice(0,2).toUpperCase()}{person?.photo_url&&
  // eslint-disable-next-line @next/next/no-img-element
  <img src={person.photo_url} alt="" referrerPolicy="no-referrer" onError={e=>{e.currentTarget.hidden=true;}}/>}</span>;}
export function RoomAccess({room,profiles,snapshot,invite}:{room:Room;profiles:RoomPerson[];snapshot:Snapshot|null;invite:ReactNode}){
  const present=snapshot?.people??[];const ids=new Set(present.map(p=>p.id));
  const active=new Set(room.members?.filter(p=>p.status==="active").map(p=>p.uid)??[]);
  const absent=profiles.filter(p=>!ids.has(p.public_id)&&p.uid&&active.has(p.uid));
  return <section className={styles.panel}><h3>{t("modern.room_access")}</h3><details open><summary>{t("modern.present")} ({present.length})</summary><ul className={styles.accessList}>{present.map(p=>{const person=profiles.find(x=>x.public_id===p.id),name=person?.display_name||label(p.id,p.nickname);return <li key={p.id}><Portrait person={person} name={name}/><strong>{name}</strong></li>;})}</ul></details>{room.members&&<details><summary>{t("modern.absent")} ({absent.length})</summary><ul className={styles.accessList}>{absent.map(p=><li key={p.public_id}><Portrait person={p} name={p.display_name||t("retro.guest")}/><strong>{p.display_name||t("retro.guest")}</strong></li>)}</ul></details>}{room.can_invite&&<details><summary>{t("discovery.invite_friends")}</summary><RoomInvites room={room}/>{invite}</details>}</section>;
}
