"use client";
import Link from "next/link";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {TemplatePreview} from "../../decor/TemplateStage";
import {templateScene} from "../../decor/templates";
import {ROOM_ROOT} from "../../room-transport";
import {command,t,failure} from "../../social/helpers";
import {roomRequest,type RoomSummary} from "../client";
import type {Social} from "../../social/types";
import {defaultLibraryPreferences,normalizeLibraryPreferences,selectRooms,visiblePresence,sorts,type LibraryPreferences,type RoomFilter,type RoomSort} from "./selectors";
import {HubIcon} from "./HubIcon";
import {GroupEditor,type GroupControlsProps} from "./GroupControls";
import {groupRoomIds,groupNames} from "./groups";
import {RoomInspector} from "./RoomInspector";
import styles from "../../design-system/hub.module.css";
const preferenceKey="sameplace:hub-library:v1";
const interiorLabel=(room:RoomSummary)=>t(`interior.${room.interior??"apartment"}`);
function useLibraryPreferences(){
 const [value,setValue]=useState<LibraryPreferences>(defaultLibraryPreferences);
 useEffect(()=>{let live=true;queueMicrotask(()=>{if(!live)return;try{setValue(normalizeLibraryPreferences(JSON.parse(localStorage.getItem(preferenceKey)??"null")));}catch{/* Optional storage. */}});return()=>{live=false;};},[]);
 function choose(next:LibraryPreferences){setValue(next);try{localStorage.setItem(preferenceKey,JSON.stringify(next));}catch{/* Optional storage. */}}
 return {value,choose};
}
function RoomPresence({room}:{room:RoomSummary}){
 const count=visiblePresence(room);
 return <div className={styles.presence} data-present={count!==null&&count>0}>
  {count!==null&&count>0&&<div className={styles.people} aria-hidden="true">{room.people?.slice(0,3).map(person=><span key={person.public_id} title={person.nickname}>{(person.nickname||"").trim().slice(0,2).toLocaleUpperCase("ru")||"?"}</span>)}{count>3&&<span>+{count-3}</span>}</div>}
  <span>{count===null?t("hub.presence_unknown"):count===0?t("room.no_visible_now"):t("hub.visible_people",{count})}</span>
 </div>;
}
function RoomCard({room,favourite,busy,profileReady,onFavourite,onEdit,onInspect}:{onInspect:()=>void;room:RoomSummary;favourite:boolean;busy:boolean;profileReady:boolean;onFavourite:()=>void;onEdit?:()=>void}){
 const [copied,setCopied]=useState(false);
 const link=`${ROOM_ROOT}/r/${room.slug}`;
 return <article className={styles.card}>
  <div className={styles.preview}><TemplatePreview scene={templateScene(room.interior??"apartment")} capacity={room.capacity}/></div>
  <div className={styles.cardBody}><div className={styles.cardHeading}><h3><button className={styles.roomName} type="button" onClick={onInspect}>{room.name}</button></h3><div className={styles.cardTools}>
   <button type="button" className={styles.iconButton} aria-pressed={favourite} disabled={!profileReady||busy} aria-label={t(favourite?"social.remove_favourite":"social.add_favourite")} title={t(favourite?"social.remove_favourite":"social.add_favourite")} onClick={onFavourite}><HubIcon name="star"/></button>
   <details data-dismiss-outside="true" className={styles.cardMenu}><summary aria-label={t("hub.room_actions")} title={t("hub.room_actions")}><HubIcon name="more"/></summary><div className={styles.menuPopup}>
     <button type="button" onClick={e=>{const menu=e.currentTarget.closest("details");if(menu)menu.open=false;onInspect();}}>{t("hub.inspector")}</button>
     <label>{t("room.link")}<input readOnly value={link} onFocus={e=>e.currentTarget.select()}/></label>
     <button type="button" onClick={()=>{void navigator.clipboard?.writeText(`${window.location.origin}${link}`).then(()=>setCopied(true)).catch(()=>setCopied(false));}}>{t(copied?"room.copied":"room.copy")}</button>
     {onEdit&&<button type="button" onClick={e=>{const menu=e.currentTarget.closest("details");if(menu)menu.open=false;onEdit();}}>{t("experience.edit_room")}</button>}
   </div></details>
  </div></div><p className={styles.meta}>{interiorLabel(room)} · {t("hub.capacity",{count:room.capacity})}</p>
  {!!room.architects?.length&&<p className={styles.meta}>{t("ui.architect")}: {room.architects.join(", ")}</p>}
  <RoomPresence room={room}/><Link className={styles.primary} href={link} prefetch={false}><HubIcon name="door"/>{t("retro.enter")}</Link></div>
 </article>;
}
export function RoomLibrary({rooms,account,accountError,onRetry,filter,query,onReset,onFavouriteChanged,renderEditor,groups,selectedGroup,refreshVersion=0}:{groups?:GroupControlsProps;selectedGroup?:string|null;refreshVersion?:number;rooms:RoomSummary[];account:Social|null;accountError:string;onRetry:()=>void;filter:RoomFilter;query:string;onReset:()=>void;onFavouriteChanged:(id:string,enabled:boolean)=>void;renderEditor?:(slug:string,close:()=>void)=>ReactNode}){
 const {value,choose}=useLibraryPreferences();
 const [editing,setEditing]=useState<string|null>(null),[pending,setPending]=useState<string|null>(null),[error,setError]=useState("");
 const [inspecting,setInspecting]=useState<string|null>(null),[managed,setManaged]=useState(false);
 const inFlight=useRef(false),active=useRef(true);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 async function toggle(room:RoomSummary){
   if(!account||accountError||inFlight.current)return;inFlight.current=true;setPending(room.id);setError("");
   const enabled=!account.favourites.includes(room.id);
   try{const result=await roomRequest<{enabled:boolean}>(`rooms/${room.slug}/favourite`,{...command(),enabled});onFavouriteChanged(room.id,result.enabled);}
   catch(cause){if(active.current)setError(failure(cause));}
   finally{inFlight.current=false;if(active.current)setPending(null);}
 }
 const group=groups?.snapshot.groups.find(g=>g.id===selectedGroup);
 const groupIds=groups&&selectedGroup?groupRoomIds(groups.snapshot,selectedGroup):null;
 const scoped=selectedGroup?rooms.filter(r=>groupIds?.has(r.id)):rooms;
 const selected=selectRooms(scoped,{filter,query,sort:value.sort,favourites:account?.favourites??[],recent:account?.recent??[],interiorLabel,searchLabel:r=>`${r.place_name??""} ${groups?groupNames(groups.snapshot,r.id):""}`});
 const personalFilter=filter==="recent"||filter==="favourites";
 const currentEditor=rooms.find(room=>room.slug===editing&&room.status==="active"&&(managed||room.is_owner||room.can_design||room.can_accept_transfer));
 const currentInspector=rooms.find(room=>room.id===inspecting&&room.status==="active");
 return <section className={styles.library} aria-label={t("hub.all")}>
  {group&&groups&&<GroupEditor key={`${group.id}:${group.name}`} group={group} {...groups}/>}
  <div className={styles.libraryToolbar}><span role="status">{t("hub.results",{count:selected.length})}</span><label className={styles.sort}>{t("hub.sort")}<select value={value.sort} onChange={e=>choose({...value,sort:e.target.value as RoomSort})}>{sorts.map(sort=><option key={sort} value={sort}>{t(`hub.sort_${sort}`)}</option>)}</select></label><div className={styles.viewSwitch} role="group" aria-label={t("hub.view")}>
  {(["grid","list"] as const).map(view=><button type="button" key={view} aria-label={t(`hub.view_${view}`)} title={t(`hub.view_${view}`)} aria-pressed={value.view===view} onClick={()=>choose({...value,view})}><HubIcon name={view}/></button>)}</div></div>
  {accountError&&<div className={styles.notice} role="alert">{accountError}<button type="button" onClick={onRetry}>{t("room.refresh")}</button></div>}{error&&<p className={styles.notice} role="alert">{error}</p>}
  {personalFilter&&(!account||!!accountError)?<p className={styles.empty} role="status">{t(accountError?"hub.profile_unavailable":"room.loading")}</p>:selected.length===0?<div className={styles.empty}><HubIcon name="grid"/><p>{t("hub.no_results")}</p><button type="button" onClick={onReset}>{t("hub.reset")}</button></div>:<div className={styles.roomCollection} data-view={value.view}>{selected.map(room=><RoomCard key={room.id} room={room} favourite={!!account?.favourites.includes(room.id)} busy={pending!==null} profileReady={!!account&&!accountError} onFavourite={()=>void toggle(room)} onInspect={()=>setInspecting(room.id)} onEdit={renderEditor&&(room.is_owner||room.can_design||room.can_accept_transfer)?()=>{setManaged(false);setEditing(room.slug);}:undefined}/>)}</div>}
  {currentInspector&&groups&&<RoomInspector key={currentInspector.id} summary={currentInspector} close={()=>setInspecting(null)} onManage={renderEditor?()=>{setInspecting(null);setManaged(true);setEditing(currentInspector.slug);}:undefined} groups={groups} favourite={!!account?.favourites.includes(currentInspector.id)} favouriteDisabled={!account||!!accountError||pending!==null} onFavourite={()=>void toggle(currentInspector)} refreshVersion={refreshVersion}/>}
  {currentEditor&&renderEditor?.(currentEditor.slug,()=>{setEditing(null);setManaged(false);})}
 </section>;
}
