"use client";
import {useState,type ReactNode} from "react";
import {readSettings} from "./preferans-settings";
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
export default function PreferansLobby({spaceId,people,profiles,media,seats,controls,children,waiting=false,scale=100,statusMessage,moderateMic,showFps=false,slug,tableColor,connected=true}:{slug?:string;tableColor?:string|null;connected?:boolean;moderateMic?:ModerateMic;showFps?:boolean;statusMessage?:string;scale?:number;spaceId:string;people:Person[];profiles:RoomPerson[];media:MediaView;seats:string[];controls:ReactNode;children:ReactNode;waiting?:boolean}){
  const participants=[0,1,2].map(i=>people.find(p=>p.id===seats[i]));
  const own=participants.findIndex(p=>p?.self);
  const [settings]=useState(()=>readSettings(`sameplace:preferans:${slug??""}:${people.find(p=>p.self)?.id??"guest"}`));
  const view:RoomView={room_id:spaceId,version:0,status:"between",occupied:[0,1,2].map(i=>!!seats[i]),my_seat:own<0?null:own,room_admin:false,game_id:null};
  const seatProfiles=participants.map((p,i)=>{const profile=profiles.find(x=>x.public_id===(p?.id??seats[i]));return {name:profile?.display_name??p?.nickname??null,avatar:profile?.photo_url??null,networkBad:p?.network_bad===true};});
  function mediaForSeat(i:Seat){const p=participants[i];if(!p||!connected)return null;const stream=p.self?media.local:media.remote[p.id],camera=p.self?media.camera:media.state?.peers.find(x=>x.id===p.id)?.camera;return camera&&stream?<div className={styles.video}><VideoTile stream={stream} diagnostics={p.self&&showFps?media:undefined}/></div>:null;}
  return <div className={`${old.tableRoot} ${styles.tableArea} ${styles.preferansRoom}`}><GameTable suspended view={view} profiles={seatProfiles} presence={participants.map(p=>p?(connected?"online":"reconnecting"):"offline")} tableZoom={scale} roundTable={settings.roundTable} tableSurface={settings.material} tableOpacity={1-settings.tableTransparency/100} handCount={0} handBreaks={0} discardScene={{now:0,phase:null,hide:false}} theme={settings.theme==="room"?"felt":settings.theme} roomColor={settings.theme==="room"?tableColor:null} localConnected={connected} surfaceOpacity={1-settings.transparency/100} serverNow={now} statusLine={statusMessage??(waiting?"Синхронизация игрового стола…":null)} sortMode={settings.sort} busy={true} hand={null} actions={null} renderOpenCard={()=>null} mediaForSeat={mediaForSeat} remoteControlsForSeat={i=>connected&&participants[i]?<AvatarMicControl person={participants[i]} view={media} onModerate={moderateMic}/>:null} localControls={own>=0&&connected?controls:null}/><div className={styles.setupOverlay}>{children}{own<0&&connected&&controls}</div></div>;
}
