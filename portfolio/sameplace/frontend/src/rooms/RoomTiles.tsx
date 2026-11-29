"use client";
import Link from "next/link";
import { ROOM_ROOT } from "../room-transport";
import { TemplatePreview } from "../decor/TemplateStage";
import { templateScene } from "../decor/templates";
import type { RoomSummary } from "./client";
import { createTranslator } from "../i18n/messages";
import styles from "./rooms.module.css";
const t=createTranslator("ru");
export function RoomTiles({rooms,workshop=false}:{rooms:RoomSummary[];workshop?:boolean}){
  const visible=rooms.filter(room=>workshop?room.is_owner:room.status==="active");
  return <div className={`${styles.tiles} ${workshop?"":styles.roomList}`}>{!visible.length?<p className={styles.empty}>{t("room.empty")}</p>:visible.map(room=>{const interior=room.interior??"apartment";return <article className={styles.tile} key={room.id}><Link className={styles.tileLink} href={`${ROOM_ROOT}/r/${room.slug}${workshop&&room.status==="active"?"#interior":""}`} prefetch={false}><div className={styles.thumbnail}><TemplatePreview scene={templateScene(interior)} capacity={room.capacity}/><span className={styles.tileBadge}>{t(room.status==="archived"?"room.archived":"room.active")}</span></div><div className={styles.tileBody}><small>{t(`interior.${interior}`)} · {t("room.capacity")}: {room.capacity}</small><h2>{room.name}</h2><small>{t("ui.architect")}: {room.architects?.join(", ")||t("ui.unknown_architect")}</small><p>{t(`retro.description_${interior}`)}</p><small>{t("ui.games_coming")}</small><div className={styles.people}>{room.people?.length?room.people.map(person=><span key={person.public_id} title={person.nickname||t("retro.guest")}><i aria-hidden="true"/>{person.nickname||t("retro.guest")}</span>):<span>{t("retro.no_visible")}</span>}</div><span className={styles.enter}>{t(workshop?"room.manage":"retro.enter")} →</span></div></Link></article>;})}</div>;
}
