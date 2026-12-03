"use client";
import {type ReactNode} from "react";
import type {RoomPerson} from "../rooms/client";
import type {Person} from "../social/types";
import type {MediaView} from "../media/types";
import {VideoTile,AvatarMicControl,type ModerateMic} from "../media/MediaPanel";
import {GameTable} from "./preferans-ui/GameTable.ru";
import type {RoomView} from "./preferans-ui/game-model.ru";
import type {Seat} from "./preferans-ui/table-model";
import old from "./preferans-ui/preferans-game.module.css";
import styles from "./activity-space.module.css";
const now=()=>Date.now();
export default function PreferansLobby({spaceId,people,profiles,media,seats,controls,children,waiting=false,scale=100,statusMessage,moderateMic,showFps=false}:{moderateMic?:ModerateMic;showFps?:boolean;statusMessage?:string;scale?:number;spaceId:string;people:Person[];profiles:RoomPerson[];media:MediaView;seats:string[];controls:ReactNode;children:ReactNode;waiting?:boolean}){
  const participants=[0,1,2].map(i=>people.find(p=>p.id===seats[i]));
  const own=participants.findIndex(p=>p?.self);
  const view:RoomView={room_id:spaceId,version:0,status:"lobby",occupied:participants.map(Boolean),my_seat:own<0?null:own,room_admin:false,game_id:null};
  const seatProfiles=participants.map(p=>{const profile=profiles.find(x=>x.public_id===p?.id);return {name:profile?.display_name??p?.nickname??null,avatar:profile?.photo_url??null,networkBad:p?.network_bad===true};});
  function mediaForSeat(i:Seat){const p=participants[i];if(!p)return null;const stream=p.self?media.local:media.remote[p.id],camera=p.self?media.camera:media.state?.peers.find(x=>x.id===p.id)?.camera;return camera&&stream?<div className={styles.video}><VideoTile stream={stream} diagnostics={p.self&&showFps?media:undefined}/></div>:null;}
  return <div className={`${old.tableRoot} ${styles.tableArea} ${styles.lobbyStage}`}><GameTable view={view} profiles={seatProfiles} presence={participants.map(p=>p?"online":"offline")} tableZoom={scale} roundTable={true} tableSurface="pine" tableOpacity={1} handCount={0} handBreaks={0} discardScene={{now:0,phase:null,hide:false}} theme="felt" localConnected surfaceOpacity={1} serverNow={now} statusLine={statusMessage??(waiting?"Ожидаем сбор всех участников и прибытие тамады":null)} sortMode="grouped" busy={false} hand={null} actions={null} renderOpenCard={()=>null} mediaForSeat={mediaForSeat} remoteControlsForSeat={i=><AvatarMicControl person={participants[i]} view={media} onModerate={moderateMic}/>} localControls={own>=0?controls:null}/><div className={styles.setupOverlay}>{children}{own<0&&controls}</div></div>;
}
