"use client";
import Link from "next/link";
import {useState} from "react";
import {OffRoomEditor} from "../experience/OffRoomEditor";
import {roomRequest} from "./client";
import {command,failure} from "../social/helpers";
import { ROOM_ROOT } from "../room-transport";
import { TemplatePreview } from "../decor/TemplateStage";
import { templateScene } from "../decor/templates";
import type { RoomSummary } from "./client";
import { createTranslator } from "../i18n/messages";
import styles from "./rooms.module.css";
const t=createTranslator("ru");
export function RoomTiles({rooms,workshop=false,onChanged}:{rooms:RoomSummary[];workshop?:boolean;onChanged?:()=>void}){
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[editing,setEditing]=useState<string|null>(null);
  async function change(room:RoomSummary){if(busy)return;const action=room.status==="active"?"archive":"restore";if(action==="archive"&&!window.confirm(t("room.archive_confirm")))return;setBusy(true);setError("");try{await roomRequest(`rooms/${room.slug}/${action}`,{...command(),version:room.version});onChanged?.();}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
  const visible=rooms.filter(room=>workshop?room.is_owner:room.status==="active");
  return <div className={`${styles.tiles} ${workshop?"":styles.roomList}`}>{error&&<p role="alert">{error}</p>}{!visible.length?<p className={styles.empty}>{t("room.empty")}</p>:visible.map(room=>{const interior=room.interior??"apartment";return <article className={styles.tile} key={room.id}><Link className={styles.tileLink} href={`${ROOM_ROOT}/r/${room.slug}${workshop&&room.status==="active"?"#interior":""}`} prefetch={false}><div className={styles.thumbnail}><TemplatePreview scene={templateScene(interior)} capacity={room.capacity}/><span className={styles.tileBadge}>{t(room.status==="archived"?"room.archived":"room.active")}</span></div><div className={styles.tileBody}><small>{t(`interior.${interior}`)} · {t("room.capacity")}: {room.capacity}</small><h2>{room.name}</h2><small>{t("ui.architect")}: {room.architects?.join(", ")||t("ui.unknown_architect")}</small><p>{t(`retro.description_${interior}`)}</p><small>{t("ui.games_coming")}</small><div className={styles.people}>{room.people?.length?room.people.map(person=><span key={person.public_id} title={person.nickname||t("retro.guest")}><i aria-hidden="true"/>{person.nickname||t("retro.guest")}</span>):<span>{t("retro.no_visible")}</span>}</div><span className={styles.enter}>{t(workshop?"room.manage":"retro.enter")} →</span></div></Link>{room.status==="active"&&(room.is_owner||room.can_design)&&onChanged&&<button type="button" disabled={busy} onClick={()=>setEditing(room.slug)}>{t("experience.edit_room")}</button>}{room.is_owner&&onChanged&&<button type="button" disabled={busy} className={styles.tileArchive} onClick={()=>void change(room)}>{t(room.status==="active"?"room.archive":"room.restore")}</button>}</article>;})}{editing&&<OffRoomEditor slug={editing} close={()=>setEditing(null)} changed={()=>onChanged?.()}/>}</div>;
}
