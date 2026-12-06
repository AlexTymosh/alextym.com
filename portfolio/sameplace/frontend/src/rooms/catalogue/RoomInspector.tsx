"use client";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {TemplatePreview} from "../../decor/TemplateStage";
import {templateScene} from "../../decor/templates";
import {ROOM_ROOT} from "../../room-transport";
import {t,failure} from "../../social/helpers";
import {roomRequest,type Room,type RoomSummary} from "../client";
import {RoomGroupMembership,type GroupControlsProps} from "./GroupControls";
import {HubIcon} from "./HubIcon";
import styles from "../../design-system/hub.module.css";
export function RoomInspector({summary,close,onManage,groups,favourite,favouriteDisabled,onFavourite,refreshVersion}:{summary:RoomSummary;close:()=>void;onManage?:()=>void;groups:GroupControlsProps;favourite:boolean;favouriteDisabled:boolean;onFavourite:()=>void;refreshVersion:number}){
 const ref=useRef<HTMLDialogElement>(null),closeRef=useRef<HTMLButtonElement>(null);
 const [detail,setDetail]=useState<{room:Room;refresh:number;version:number}|null>(null),[error,setError]=useState(""),[retry,setRetry]=useState(0),[copied,setCopied]=useState(false);
 const version=summary.version;
 useEffect(()=>{const node=ref.current,previous=document.activeElement;if(node&&!node.open)node.showModal();closeRef.current?.focus();return()=>{if(node?.open)node.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus();};},[]);
 useEffect(()=>{const abort=new AbortController();void roomRequest<Room>(`rooms/${summary.slug}`,undefined,abort.signal).then(data=>{if(!abort.signal.aborted){if(data.id!==summary.id||data.status!=="active"){setDetail(null);setError(t("error.ACCESS_DENIED"));return;}setDetail({room:data,refresh:refreshVersion,version});setError("");}}).catch(cause=>{if(!abort.signal.aborted){setDetail(null);setError(failure(cause));}});return()=>abort.abort();},[summary.slug,summary.id,version,retry,refreshVersion]);
 const current=detail&&detail.refresh===refreshVersion&&detail.version===version?detail.room:null;
 const link=`${ROOM_ROOT}/r/${summary.slug}`;
 const allowed=!!current&&(current.is_owner||current.roles.includes("designer")||current.can_invite||current.can_moderate||!!current.transfer);
 return <dialog ref={ref} className={styles.inspector} aria-label={t("hub.inspector")} onCancel={e=>{e.preventDefault();close();}}><header className={styles.inspectorHeader}><h2>{t("hub.inspector")}</h2><button ref={closeRef} type="button" onClick={close} aria-label={t("company.close")}>{t("company.close")}</button></header>
 {error?<div className={styles.notice} role="alert">{error}<button type="button" onClick={()=>{setError("");setDetail(null);setRetry(n=>n+1);}}>{t("room.refresh")}</button></div>:!current?<p role="status">{t("room.loading")}</p>:<><div className={styles.preview}><TemplatePreview scene={templateScene(current.interior)} capacity={current.capacity}/></div><h3>{current.name}</h3><p className={styles.meta}>{t(`interior.${current.interior}`)} · {t("hub.capacity",{count:current.capacity})}</p>
 <p>{summary.people===undefined?t("hub.presence_unknown"):summary.people.length?t("hub.visible_people",{count:summary.people.length}):t("room.no_visible_now")}</p>
 <p className={styles.meta}>{current.is_owner?t("role.owner"):current.roles.length?current.roles.map(role=>t(`role.${role}`)).join(", "):t("role.member")}</p>{!!summary.architects?.length&&<p className={styles.meta}>{t("ui.architect")}: {summary.architects.join(", ")}</p>}
 <Link className={styles.primary} href={link} prefetch={false}><HubIcon name="door"/>{t("retro.enter")}</Link><button type="button" disabled={favouriteDisabled} aria-pressed={favourite} onClick={onFavourite}>{t(favourite?"social.remove_favourite":"social.add_favourite")}</button>
 <label>{t("room.link")}<input readOnly value={link} onFocus={e=>e.currentTarget.select()}/></label><button type="button" onClick={()=>{void navigator.clipboard?.writeText(`${window.location.origin}${link}`).then(()=>setCopied(true)).catch(()=>setCopied(false));}}>{t(copied?"room.copied":"room.copy")}</button>
 <RoomGroupMembership roomId={current.id} {...groups}/>
 {allowed&&onManage&&<section className={styles.groupEditor}><h3>{t("room.manage")}</h3><p className={styles.meta}>{[current.is_owner||current.can_moderate?t("member.title"):null,current.is_owner||current.roles.includes("designer")?t("room.interior"):null,current.can_invite?t("invite.title"):null,current.transfer?t("member.transfer"):null,current.is_owner?t("room.archive"):null].filter(Boolean).join(" · ")}</p><button type="button" onClick={onManage}>{t("hub.open_management")}</button></section>}</>}
 </dialog>;
}
