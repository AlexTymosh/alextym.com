"use client";
import type { ReactNode } from "react";
import type {Appearance} from "../decor/appearance";
import type {Scene} from "../decor/types";
import type { MediaView } from "../media/types";
import { VideoTile,AvatarMicControl,type ModerateMic } from "../media/MediaPanel";
import {NetworkBadge} from "../experience/NetworkBadge";
import type { RoomPerson } from "../rooms/client";
import type { Person } from "./types";
import { t, label } from "./helpers";
import styles from "./social.module.css";
import { positions } from "./layout";
import {TemplateStage} from "../decor/TemplateStage";
import {stableOrder} from "../decor/templates";
import type {MemoryWallTools} from "../decor/templates/memory-wall-v11/MemoryWallStage";
import {GazeboSilhouette,type GazeboTools} from "../decor/templates/gazebo-v19/GazeboStage";
import {SceneParticipant} from "../decor/scene/ScenePrimitives";

function StaticRoomPortrait({photo,ordinary}:{photo:string;ordinary:boolean}){
  // Same approved account image for the soft fill and the uncropped foreground.
  // eslint-disable-next-line @next/next/no-img-element
  return <>{ordinary&&<img className={styles.staticPortraitBackdrop} src={photo} alt="" aria-hidden="true" referrerPolicy="no-referrer" draggable={false} onError={e=>{e.currentTarget.hidden=true;}}/>}<img className={styles.avatarPhoto} src={photo} alt="" referrerPolicy="no-referrer" draggable={false} onError={e=>{e.currentTarget.hidden=true;}}/></>;
}

export function ParticipantLayout({ people, surface, backdrop, media, selfControls, profiles=[], layout="table",appearance,capacity=2,showFps=false,selfAvatarControl,moderateMic,memoryTools,memoryEco,gazeboTools,sceneScale=100 }: { sceneScale?:number;gazeboTools?:GazeboTools;memoryTools?:MemoryWallTools;memoryEco?:boolean;selfAvatarControl?:ReactNode;moderateMic?:ModerateMic;showFps?:boolean;capacity?:number;layout?:Scene["layout"];appearance?:Appearance;profiles?: RoomPerson[]; people: Person[]; surface?: string; backdrop?: ReactNode; media?: MediaView; selfControls?: ReactNode }) {
  const seated = people.filter(p => p.role !== "watch");
  const self = seated.find(p => p.self);
  const ordered = [...(self ? [self] : []), ...seated.filter(p=>!p.self)];
  const avatar = (p:Person) => {
    const stream=p.self?(media?.camera?media.local:null):media?.state?.peers.some(peer=>peer.id===p.id&&peer.camera)?media?.remote[p.id]:null;
    const person=profiles.find(x=>x.public_id===p.id), name=person?.display_name||label(p.id,p.nickname);
    const memory=layout==="memory_wall_v11"&&!!memoryTools;
    const ordinaryPortrait=layout!=="memory_wall_v11"&&layout!=="gazebo_v19";
    const avatarControl=p.self?selfAvatarControl:<AvatarMicControl person={p} view={media} onModerate={moderateMic}/>;
    if(layout==="gazebo_v19"&&gazeboTools&&capacity<=6&&people.length<=6)return <SceneParticipant name={name} visual={<>{stream?<VideoTile stream={stream} fit="cover" diagnostics={p.self&&showFps?media:undefined}/>:<GazeboSilhouette loading={p.self&&media?.effectStatus==="loading"}/>} {p.network_bad===true&&<NetworkBadge/>}</>} controls={<>{avatarControl}{p.self&&selfControls}</>}/>;
    return <><div className={styles.mediaVisual} data-memory-media={memory||undefined}>{stream?<VideoTile stream={stream} diagnostics={p.self&&showFps?media:undefined}/>:<div className={styles.avatarFrame} data-ordinary-portrait={ordinaryPortrait||undefined}><span className={styles.avatar} aria-hidden="true">{p.avatar==="star"?"\u2605":p.avatar==="leaf"?"\u2663":p.avatar==="circle"?"\u25cf":name.slice(0,2).toUpperCase()}</span>{person?.photo_url&&<StaticRoomPortrait key={person.photo_url} photo={person.photo_url} ordinary={ordinaryPortrait}/>}</div>}{p.network_bad===true&&<NetworkBadge/>}{!memory&&avatarControl}</div>{memory?<div data-memory-footer><div data-memory-controls>{avatarControl}{p.self&&selfControls}</div><span className={styles.personName} data-memory-name title={name}>{name}</span></div>:<><span className={styles.personName}>{name}</span>{p.self&&selfControls?<div className={styles.selfControls}>{selfControls}</div>:<small>{t(`location.${p.location}`)}</small>}</>}</>;
  };
  if(layout!=="table")return <TemplateStage sceneScale={sceneScale} gazeboTools={gazeboTools} memoryTools={memoryTools} memoryEco={memoryEco} layout={layout} capacity={capacity} appearance={appearance} backdrop={backdrop} slots={stableOrder(people).map(p=>({id:p.id,video:Boolean(p.self?media?.camera&&media.local:media?.state?.peers.some(peer=>peer.id===p.id&&peer.camera)&&media?.remote[p.id]),content:layout==="gazebo_v19"&&gazeboTools&&capacity<=6&&people.length<=6?avatar(p):<div className={`${styles.person} ${styles.templatedPerson}`}>{avatar(p)}</div>}))}/>;
  return <><div className={`${styles.tableLayout} ${backdrop?styles.scenicLayout:""} ${styles.conversationLayout}`} style={{backgroundColor:appearance?.color}} data-seat-count={ordered.length} aria-label={t("meeting.participants")}>{backdrop?<div className={styles.backdrop} style={{opacity:(appearance?.opacity??25)/100}}>{backdrop}</div>:<div className={`${styles.table} ${surface?.startsWith("mat")?styles.mat:surface?.startsWith("boat")?styles.deck:surface==="table_square"?styles.square:surface==="table_round"?styles.wood:""}`}>{t("meeting.surface")}</div>}{ordered.map((p,i)=><div className={styles.person} key={p.id} style={ordered.length>6?{gridArea:positions(ordered.length)[i]}:undefined}>{avatar(p)}</div>)}</div><div className={styles.observers} hidden={!people.some(p=>p.role==="watch")}><strong>{t("meeting.observers")}</strong>{people.filter(p=>p.role==="watch").map(p=><div className={styles.person} key={p.id}>{avatar(p)}</div>)}</div></>;
}
