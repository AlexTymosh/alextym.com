"use client";

import type {AuthorizedView,SessionSummary} from "../wire.generated";
import type {WorkspaceMedia} from "../PreferansSurface.ru";
import {AvatarMicControl,VideoTile} from "../../media/MediaPanel";
import type {Board} from "./board-model";
import {cameraFor,participantFor,presentPerson} from "./scene-model";
import styles from "./oligarch.module.css";

export function OligarchAvatars({board,view,session,workspace,authorized}:{board:Board;view:AuthorizedView;session:SessionSummary;workspace?:WorkspaceMedia;authorized:boolean}){
  const usable=authorized&&!workspace?.recovering&&!workspace?.media?.restoring;
  const people=usable?workspace?.people??[]:[];
  const media=usable?workspace?.media:undefined;
  const money=(value:number)=>`${new Intl.NumberFormat("ru-RU").format(value)} ${board.currency}`;
  return <section className={styles.players} aria-label="Участники игры" data-oligarch-avatars="true">
    {board.players.map((p,i)=>{
      const id=usable?participantFor(p.seat,view.seats,session.seats):null;
      const person=presentPerson(id,people),stream=cameraFor(person,media,usable);
      const profile=id?workspace?.profiles?.find(x=>x.public_id===id):undefined;
      const name=person?.nickname??profile?.display_name??`Игрок ${i+1}`;
      const retired=board.retired.includes(p.seat);
      return <article key={p.seat} className={styles.player} data-current={board.current===p.seat&&!retired} data-retired={retired} data-oligarch-seat={p.seat} style={{borderTopColor:`hsl(${(i*137.508+33)%360} 60% 48%)`}}>
        <div className={styles.avatarVideo} data-camera={!!stream}>
          {stream&&id?<VideoTile key={id} stream={stream} fit="cover" diagnostics={workspace?.showFps?media:undefined}/>:<span className={styles.avatarFallback} aria-hidden="true">{i+1}</span>}
        </div>
        <div className={styles.avatarCaption}>
          <strong title={name}>{name}{person?.self?" (ты)":""}</strong>
          <span data-scene-anchor={`oligarch.cash.${p.seat}`}>{money(p.cash)}</span>
          <small>{retired?"Выбыл":p.jailed?"В тюрьме":`Клетка ${p.position+1}`} · {person?(person.network_bad?"Связь нестабильна":stream?"Видео":"На связи"):"Нет в комнате"}</small>
        </div>
        <div className={styles.avatarControls}>
          {person?.self?workspace?.controls:person&&media&&<AvatarMicControl person={person} view={media} onModerate={workspace?.moderateMic}/>}
        </div>
      </article>;
    })}
  </section>;
}
