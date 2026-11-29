"use client";
import Link from "next/link";
import {useEffect,useState,type ReactNode} from "react";
import {roomRequest} from "./client";
import {command,failure} from "../social/helpers";
import { ROOM_ROOT } from "../room-transport";
import { TemplatePreview } from "../decor/TemplateStage";
import { templateScene } from "../decor/templates";
import type { RoomSummary } from "./client";
import { createTranslator } from "../i18n/messages";
import type {Social} from "../social/types";
import styles from "./rooms.module.css";
const t=createTranslator("ru");
export function RoomTiles({rooms,workshop=false,onChanged,renderEditor}:{rooms:RoomSummary[];workshop?:boolean;onChanged?:()=>void;renderEditor?:(slug:string,close:()=>void)=>ReactNode}){
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[editing,setEditing]=useState<string|null>(null),[favourites,setFavourites]=useState<string[]>([]);
  useEffect(()=>{if(workshop)return;const abort=new AbortController();void roomRequest<Social>("social/me",undefined,abort.signal).then(data=>{if(!abort.signal.aborted)setFavourites(data.favourites);}).catch(()=>undefined);return()=>abort.abort();},[workshop]);
  async function favourite(room:RoomSummary){if(busy)return;setBusy(true);try{const enabled=!favourites.includes(room.id);await roomRequest(`rooms/${room.slug}/favourite`,{...command(),enabled});setFavourites(old=>enabled?[...old,room.id]:old.filter(id=>id!==room.id));}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
  async function change(room:RoomSummary){if(busy)return;const action=room.status==="active"?"archive":"restore";if(action==="archive"&&!window.confirm(t("room.archive_confirm")))return;setBusy(true);setError("");try{await roomRequest(`rooms/${room.slug}/${action}`,{...command(),version:room.version});onChanged?.();}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
  const visible=rooms.filter(room=>workshop?(room.is_owner||room.can_design||room.can_accept_transfer):room.status==="active");
  return <div className={`${styles.tiles} ${workshop?"":styles.roomList}`}>{error&&<p role="alert">{error}</p>}{!visible.length?<p className={styles.empty}>{t("room.empty")}</p>:visible.map(room=>{const interior=room.interior??"apartment";const content=<><div className={styles.thumbnail}><TemplatePreview scene={templateScene(interior)} capacity={room.capacity}/><span className={styles.tileBadge}>{t(room.status==="archived"?"room.archived":"room.active")}</span></div><div className={styles.tileBody}><small>{t(`interior.${interior}`)} · {t("room.capacity")}: {room.capacity}</small><h2>{room.name}</h2><small>{t("ui.architect")}: {room.architects?.join(", ")||t("ui.unknown_architect")}</small><p>{t(`retro.description_${interior}`)}</p><div className={styles.people}>{room.people?.length?room.people.map(person=><span key={person.public_id} title={person.nickname||t("retro.guest")}><i aria-hidden="true"/>{person.nickname||t("retro.guest")}</span>):<span>{t("retro.no_visible")}</span>}</div></div></>;return <article className={styles.tile} key={room.id}>{workshop?<>{content}{room.status==="active"&&<button type="button" disabled={busy||!renderEditor} onClick={()=>setEditing(room.slug)}>{t("experience.edit_room")}</button>}{room.is_owner&&onChanged&&<button type="button" disabled={busy} className={styles.tileArchive} onClick={()=>void change(room)}>{t(room.status==="active"?"room.archive":"room.restore")}</button>}</>:<><Link className={styles.tileLink} href={`${ROOM_ROOT}/r/${room.slug}`} prefetch={false}>{content}<span className={styles.enter}>{t("retro.enter")} →</span></Link><button type="button" disabled={busy} aria-pressed={favourites.includes(room.id)} onClick={()=>void favourite(room)}>{t(favourites.includes(room.id)?"social.remove_favourite":"social.add_favourite")}</button></>}</article>;})}{editing&&renderEditor?.(editing,()=>setEditing(null))}</div>;
}
