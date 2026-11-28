"use client";
import type { ReactNode } from "react";
import type { MediaView } from "../media/types";
import { VideoTile } from "../media/MediaPanel";
import type { Person } from "./types";
import { t, label } from "./helpers";
import styles from "./social.module.css";
import { positions } from "./layout";

export function ParticipantLayout({ people, surface, backdrop, media, selfControls }: { people: Person[]; surface?: string; backdrop?: ReactNode; media?: MediaView; selfControls?: ReactNode }) {
  const seated = people.filter(p => p.role !== "watch");
  const self = seated.find(p => p.self);
  const ordered = [...(self ? [self] : []), ...seated.filter(p=>!p.self)];
  const avatar = (p:Person) => {
    const stream=p.self?(media?.camera?media.local:null):media?.state?.peers.some(peer=>peer.id===p.id&&peer.camera)?media?.remote[p.id]:null;
    return <><div className={styles.mediaVisual}>{stream?<VideoTile stream={stream}/>:<div className={styles.avatarFrame}><span className={styles.avatar} aria-hidden="true">{p.avatar==="star"?"\u2605":p.avatar==="leaf"?"\u2663":p.avatar==="circle"?"\u25cf":label(p.id,p.nickname).slice(0,2).toUpperCase()}</span></div>}</div><span className={styles.personName}>{label(p.id,p.nickname)}{p.self?` (${t("meeting.you")})`:""}</span>{p.self&&selfControls?<div className={styles.selfControls}>{selfControls}</div>:<small>{t(`location.${p.location}`)}</small>}</>;
  };
  return <><div className={`${styles.tableLayout} ${backdrop?styles.scenicLayout:""}`} data-seat-count={ordered.length} aria-label={t("meeting.participants")}>{backdrop?<div className={styles.backdrop}>{backdrop}</div>:<div className={`${styles.table} ${surface?.startsWith("mat")?styles.mat:surface?.startsWith("boat")?styles.deck:surface==="table_square"?styles.square:surface==="table_round"?styles.wood:""}`}>{t("meeting.surface")}</div>}{ordered.map((p,i)=><div className={styles.person} key={p.id} style={{gridArea:positions(ordered.length)[i]}}>{avatar(p)}</div>)}</div><div className={styles.observers} hidden={!people.some(p=>p.role==="watch")}><strong>{t("meeting.observers")}</strong>{people.filter(p=>p.role==="watch").map(p=><div className={styles.person} key={p.id}>{avatar(p)}</div>)}</div></>;
}
