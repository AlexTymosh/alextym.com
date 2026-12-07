"use client";

import type {AuthorizedView,SessionSummary} from "../wire.generated";
import type {WorkspaceMedia} from "../PreferansSurface.ru";
import {AvatarMicControl,VideoTile} from "../../media/MediaPanel";
import type {Board} from "./board-model";
import {cameraFor,participantFor,presentPerson} from "./scene-model";
import {useOligarchI18n} from "./OligarchPreferences";
import styles from "./oligarch.module.css";

export function OligarchAvatars({board,view,session,workspace,authorized}:{board:Board;view:AuthorizedView;session:SessionSummary;workspace?:WorkspaceMedia;authorized:boolean}){
  const {tr,money}=useOligarchI18n();
  const usable=authorized&&!workspace?.recovering&&!workspace?.media?.restoring;
  const people=usable?workspace?.people??[]:[];
  const media=usable?workspace?.media:undefined;
  return <section className={styles.players} aria-label={tr("participants")} data-oligarch-avatars="true">
    {board.players.map((p,i)=>{
      const id=usable?participantFor(p.seat,view.seats,session.seats):null;
      const person=presentPerson(id,people),stream=cameraFor(person,media,usable);
      const profile=id?workspace?.profiles?.find(x=>x.public_id===id):undefined;
      const name=person?.nickname??profile?.display_name??`${tr("player") + " "}${i+1}`;
      const retired=board.retired.includes(p.seat);
      return <article key={p.seat} className={styles.player} data-current={board.current===p.seat&&!retired} data-retired={retired} data-oligarch-seat={p.seat} style={{borderTopColor:`hsl(${(i*137.508+33)%360} 60% 48%)`}}>
        <div className={styles.avatarVideo} data-camera={!!stream}>
          {stream&&id?<VideoTile key={id} stream={stream} fit="cover" diagnostics={workspace?.showFps?media:undefined}/>:<span className={styles.avatarFallback} aria-hidden="true">{i+1}</span>}
        </div>
        <div className={styles.avatarCaption}>
          <strong title={name}>{name}{person?.self?(" " + tr("self")):""}</strong>
          <span data-scene-anchor={`oligarch.cash.${p.seat}`}>{money(p.cash,board.currency)}</span>
          <small>{retired?tr("retired"):p.jailed?tr("jailed"):`${tr("cell") + " "}${p.position+1}`} · {person?(person.network_bad?tr("unstable"):stream?tr("video"):tr("connected")):tr("absent")}</small>
        </div>
        <div className={styles.avatarControls}>
          {person?.self?workspace?.controls:person&&media&&<AvatarMicControl person={person} view={media} onModerate={workspace?.moderateMic}/>}
        </div>
      </article>;
    })}
  </section>;
}
