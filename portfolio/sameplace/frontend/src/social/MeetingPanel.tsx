"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { roomRequest, type Room } from "../rooms/client";
import { openMeeting, type ConnectionStatus } from "./realtime";
import { SocialPanel } from "./SocialPanel";
import { RoomInvites } from "./Discovery";
import { DecorPanel } from "../decor/DecorPanel";
import { useMedia } from "../media/useMedia";
import { MediaPanel, MediaSettings } from "../media/MediaPanel";
import { ChatPanel } from "./ChatPanel";
import { CallFriends } from "./CallFriends";
import { Locations } from "./Locations";
import { t, command, failure } from "./helpers";
import type { Snapshot } from "./types";
import styles from "./social.module.css";

export function MeetingPanel({room,onDenied,onRoomChange,manage,invite}:{room:Room;onDenied:()=>void;onRoomChange:()=>Promise<void>;manage:ReactNode;invite:ReactNode}) {
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[status,setStatus]=useState<ConnectionStatus>("connecting"),[code,setCode]=useState(""),[generation,setGeneration]=useState(0),[favourite,setFavourite]=useState(""),[tool,setTool]=useState("");
  const media=useMedia();
  useEffect(()=>{if(window.location.hash==="#interior"||window.location.hash==="#manage")queueMicrotask(()=>setTool(window.location.hash==="#manage"?"manage":"interior"));},[]);
  const mediaCallbacks=useRef(media);useEffect(()=>{mediaCallbacks.current=media;},[media]);
  const callbacks=useRef({onDenied,onRoomChange});useEffect(()=>{callbacks.current={onDenied,onRoomChange};},[onDenied,onRoomChange]);
  useEffect(()=>{let lastMeeting="",lastRoom=-1;return openMeeting(room.slug,room.id,{snapshot:value=>{if(lastRoom!==-1&&(lastMeeting!==value.meeting_id||lastRoom!==value.room_revision))void callbacks.current.onRoomChange();lastMeeting=value.meeting_id;lastRoom=value.room_revision;setSnapshot(value);},status:(value,reason)=>{setStatus(value);setCode(reason??"");if(value!=="online")setSnapshot(null);},denied:()=>{setSnapshot(null);callbacks.current.onDenied();},media:frame=>mediaCallbacks.current.receive(frame),transport:send=>mediaCallbacks.current.transport(send)});},[room.slug,room.id,generation]);
  const me=snapshot?.people.find(p=>p.self);
  async function setFav(enabled:boolean){try{await roomRequest(`rooms/${room.slug}/favourite`,{...command(),enabled});setFavourite(t(enabled?"social.favourite_added":"social.favourite_removed"));}catch(cause){setFavourite(failure(cause));}}
  const tools=["participants","locations","chat","music","interior","friends","invite","manage","audio","diagnostics"] as const;
  function toggle(value:string){setTool(old=>old===value?"":value);}
  const panel=tool==="participants"?<section className={styles.panel}><h3>{t("meeting.participants")}</h3><ul className={styles.list}>{snapshot?.people.map(person=><li key={person.id}><span className={styles.avatar}>{(person.nickname||t("retro.guest")).slice(0,2).toUpperCase()}</span>{person.nickname||t("retro.guest")} · {t(`location.${person.location}`)}</li>)}</ul></section>:
    tool==="locations"&&snapshot&&me?<Locations room={room} snapshot={snapshot}/>:
    tool==="chat"?<ChatPanel key={status==="online"?"live":"history"} room={room} revision={snapshot?`${snapshot.meeting_id}:${snapshot.chat_revision}`:"manual"} online={status==="online"} me={me?.id??""}/>:
    tool==="friends"?<><SocialPanel expanded inboxRevision={snapshot?.inbox_revision}/><SocialPanel mode="notifications" expanded inboxRevision={snapshot?.inbox_revision}/></>:
    tool==="invite"?<><RoomInvites room={room}/>{invite}<CallFriends room={room} online={status==="online"} people={snapshot?.people??[]}/></>:
    tool==="audio"||tool==="diagnostics"?<MediaSettings provider={media.provider} view={media.view} audio={media.audio} updateAudio={media.updateAudio} people={snapshot?.people??[]} canModerate={room.can_moderate} diagnostics={tool==="diagnostics"}/>:
    tool==="manage"?<>{manage}<section className={styles.panel}><button onClick={()=>void setFav(true)}>{t("social.add_favourite")}</button><button onClick={()=>void setFav(false)}>{t("social.remove_favourite")}</button>{favourite&&<p role="status">{favourite}</p>}</section></>:null;
  return <div className={styles.meetingShell}>
    <div className={styles.roomHeader}><div><h2>{room.name}</h2><p role="status" className={status==="online"?styles.online:styles.offline}>{t(`connection.${status}`)} {code?`(${code})`:""}</p>{status!=="online"&&<button onClick={()=>setGeneration(v=>v+1)}>{t("meeting.retry")}</button>}</div><MediaPanel provider={media.provider} view={media.view} audio={media.audio} canChannel={room.can_moderate||room.roles.includes("organizer")}/>{room.can_invite&&<button type="button" onClick={()=>toggle("invite")}>{t("discovery.invite_friends")}</button>}</div>
    <div className={styles.roomBody}><nav className={styles.rail} aria-label={t("retro.tools")}>{tools.map(item=><button type="button" key={item} aria-pressed={tool===item} onClick={()=>toggle(item)}>{t(`retro.${item}`)}</button>)}</nav><DecorPanel room={room} snapshot={snapshot} online={status==="online"} onDenied={onDenied} media={media.view} audio={media.audio} updateAudio={media.updateAudio} tool={tool} drawer={panel}/></div>
  </div>;
}
