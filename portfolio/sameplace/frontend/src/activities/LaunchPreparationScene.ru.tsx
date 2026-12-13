"use client";
import type {ReactNode} from "react";
import type {Person} from "../social/types";
import type {RoomPerson} from "../rooms/client";
import type {MediaView} from "../media/types";
import {AvatarMicControl,VideoTile,type ModerateMic} from "../media/MediaPanel";
import styles from "./launch-overlay.module.css";

/** Public preparation shell: no fake session, deck, private projection or commands. */
export function LaunchPreparationScene({kind,people,profiles,media,order,controls,children,moderateMic,showFps=false}:{kind?:"domino";people:Person[];profiles:RoomPerson[];media:MediaView;order:readonly string[];controls:ReactNode;children:ReactNode;moderateMic?:ModerateMic;showFps?:boolean}){
  const ids=new Set(order);
  const seated=order.flatMap(id=>people.filter(p=>p.id===id));
  const visitors=people.filter(p=>!ids.has(p.id));
  const arranged=seated.length?seated:visitors;
  const guests=seated.length?visitors:[];
  const own=arranged.findIndex(p=>p.self);
  const visible=own>=0?[...arranged.slice(own+1),...arranged.slice(0,own+1)]:arranged;
  function avatar(p:Person){
    const profile=profiles.find(x=>x.public_id===p.id),stream=p.self?media.local:media.remote[p.id];
    const camera=p.self?media.camera:media.state?.peers.find(peer=>peer.id===p.id)?.camera;
    return <div className={styles.avatar} key={p.id} data-self={p.self||undefined}>
      <div className={styles.avatarPicture}>{camera&&stream?<VideoTile stream={stream} diagnostics={p.self&&showFps?media:undefined}/>:profile?.photo_url?<img src={profile.photo_url} alt="" referrerPolicy="no-referrer" draggable={false}/>:<span>{p.nickname.slice(0,2).toUpperCase()}</span>}</div>
      <span className={styles.avatarName}>{profile?.display_name??p.nickname}{p.self?" · Ты":""}</span>
      <div className={styles.avatarControl}>{p.self?controls:<AvatarMicControl person={p} view={media} onModerate={moderateMic}/>}</div>
    </div>;
  }
  return <section className={styles.preparationScene} data-kind={kind??"generic"} aria-label="Игровая комната до начала партии">
    <div className={styles.previewTable} aria-hidden="true"/>
    <div className={styles.previewPlayers}>{visible.map(avatar)}</div>
    {!!guests.length&&<div className={styles.previewGuests} aria-label="Другие участники">{guests.map(avatar)}</div>}
    <div className={styles.preparationOverlay}>{children}</div>
  </section>;
}
