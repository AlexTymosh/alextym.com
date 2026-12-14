"use client";
import {useRef,useState,type ReactNode} from "react";
import {roomRequest,type Room,type RoomPerson} from "../rooms/client";
import {command,failure} from "./helpers";
import {transitionProof} from "./transition-proof";
import type {Snapshot} from "./types";
import type {MediaView} from "../media/types";
import {RoomDialog} from "../design-system/RoomDialog";
import {ParticipantLayout} from "./ParticipantLayout";
import {RoomIcon} from "./RoomIcon";
import type {DecorView,Scene} from "../decor/types";
import {Ambience} from "../decor/Ambience";
import {sceneAppearance} from "../decor/appearance";
import {name as decorName} from "../decor/labels";
import styles from "./social.module.css";

function OwnerScene({room,decor,onDecor}:{room:Room;decor:DecorView;onDecor:(view:DecorView)=>void}){
 const saved=decor.scenes.gossip!;
 const [draft,setDraft]=useState<Scene>(saved.scene),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function publish(){if(busy)return;setBusy(true);setError("");try{onDecor(await roomRequest<DecorView>(`rooms/${room.slug}/decor/publish`,{...command(),location:"gossip",revision:saved.revision,room_version:decor.room_version,scene:draft}));}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
 return <details className={styles.gossipDesigner}><summary>Оформление системной комнаты (Owner)</summary><label>Интерьер<select value={draft.background} onChange={e=>{const preset=decor.catalogue.scenes.find(s=>s.id===e.target.value);if(preset)setDraft({...preset.scene,background_color:draft.background_color,opacity:draft.opacity,show_stereo:false});}}>{decor.catalogue.scenes.filter(s=>s.id!=="memory_wall_v11").map(s=><option key={s.id} value={s.id}>{decorName(s.id)}</option>)}</select></label><label>Цвет<input type="color" value={draft.background_color??"#482f43"} onChange={e=>setDraft({...draft,background_color:e.target.value})}/></label><label>Насыщенность фона<input type="range" min={0} max={100} value={draft.opacity??65} onChange={e=>setDraft({...draft,opacity:Number(e.target.value)})}/></label><button type="button" disabled={busy} onClick={()=>void publish()}>Сохранить оформление</button>{error&&<p role="alert">{error}</p>}</details>;
}
export function Gossip({decor,onDecor,room,snapshot,profiles,media,controls,scale,showFps,inviteOpen,onClose,onLeaveIntent,selfAvatarControl,moderateMic,unifiedNavigation=false}:{unifiedNavigation?:boolean;selfAvatarControl?:ReactNode;moderateMic?:import("../media/MediaPanel").ModerateMic;decor:DecorView|null;onDecor:(view:DecorView)=>void;room:Room;snapshot:Snapshot;profiles:RoomPerson[];media:MediaView;controls:ReactNode;scale:number;showFps:boolean;inviteOpen:boolean;onClose:()=>void;onLeaveIntent:()=>void}){
  const me=snapshot.people.find(p=>p.self),game=snapshot.activity_runtime?.space?.state==="joined";
  const inside=me?.location==="gossip"&&!game;
  const scene=decor?.scenes.gossip?.scene;
  const editor=decor?.can_design_gossip&&decor.scenes.gossip?<OwnerScene key={`${decor.room_version}:${decor.scenes.gossip.revision}`} room={room} decor={decor} onDecor={onDecor}/>:null;
  const eligible=snapshot.people.filter(p=>!p.self&&p.location==="lounge");
  const [chosen,setChosen]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const lock=useRef(false);
  const proposals=snapshot.proposals.filter(p=>p.location==="gossip");
  const invitation=proposals.find(p=>me?.location==="lounge"&&p.responses[me.id]==="pending");
  const outgoing=proposals.find(p=>p.sender===me?.id&&Object.values(p.responses).includes("pending"));
  const targets=chosen.filter(id=>eligible.some(p=>p.id===id));
  async function send(action:string,body:object){if(lock.current||game)return;lock.current=true;setBusy(true);setError("");try{const request=command(),transition=transitionProof(snapshot,request.request_id);if(!transition)throw Error("RETRY_REALTIME");if(inside&&action==="move")onLeaveIntent();await roomRequest(`rooms/${room.slug}/location/${action}`,{...request,...body,transition});onClose();}catch(cause){setError(failure(cause));}finally{lock.current=false;setBusy(false);}}
  if(game||!me)return null;
  return <>{inside&&<section className={styles.gossipRoom} aria-label="Комната для сплетен">{!unifiedNavigation&&<header><strong>Комната для сплетен</strong><button type="button" disabled={busy} onClick={()=>void send("move",{location:"lounge"})}><RoomIcon name="locations"/> Вернуться в гостиную</button></header>}<div style={{zoom:scale/100}}><ParticipantLayout selfAvatarControl={selfAvatarControl} moderateMic={moderateMic} appearance={scene?sceneAppearance(scene):undefined} surface={scene?.surface} layout={scene?.layout??"table"} backdrop={scene?<Ambience scene={scene}/>:undefined} people={snapshot.people.filter(p=>p.location==="gossip")} profiles={profiles} media={media} selfControls={controls} showFps={showFps}/></div>{editor}{outgoing&&<button type="button" disabled={busy} onClick={()=>void send("cancel",{proposal_id:outgoing.id})}>Отменить оставшиеся приглашения</button>}{error&&<p role="alert">{error}</p>}</section>}
  {invitation&&!inside?<RoomDialog modal={invitation.sender!==me.id} title="Посекретничать?" dismissOutside={false}><p>{invitation.sender===me.id?"Приглашения отправлены. Ты можешь перейти в комнату отдельно.":`${snapshot.people.find(p=>p.id===invitation.sender)?.nickname??"Участник"} приглашает в комнату для сплетен.`}</p><button type="button" disabled={busy} onClick={()=>void send("answer",{proposal_id:invitation.id,accept:true})}>Перейти в комнату</button><button type="button" disabled={busy} onClick={()=>void send("answer",{proposal_id:invitation.id,accept:false})}>Останусь</button>{error&&<p role="alert">{error}</p>}</RoomDialog>:inviteOpen&&me.location==="lounge"&&<RoomDialog title="Комната для сплетен" dismissOutside onDismiss={onClose}>{outgoing?<><p>Ожидаем ответа приглашённых.</p><button type="button" disabled={busy} onClick={()=>void send("cancel",{proposal_id:outgoing.id})}>Отменить приглашение</button></>:<><p>Пригласи участников гостиной. Переход состоится только с их согласия.</p>{editor}{eligible.map(p=><label key={p.id}><input type="checkbox" checked={chosen.includes(p.id)} onChange={e=>setChosen(old=>e.target.checked?[...old,p.id]:old.filter(id=>id!==p.id))}/>{p.nickname}</label>)}<button type="button" disabled={busy||!targets.length||snapshot.people.some(p=>p.location==="gossip")} onClick={()=>void send("propose",{location:"gossip",role:"visit",recipients:targets})}>Пригласить</button></>}{error&&<p role="alert">{error}</p>}</RoomDialog>}</>;
}
