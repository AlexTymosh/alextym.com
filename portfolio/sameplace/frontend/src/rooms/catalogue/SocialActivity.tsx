"use client";
import Link from "next/link";
import {ROOM_ROOT} from "../../room-transport";
import {t,label} from "../../social/helpers";
import type {Social,DirectInvitation} from "../../social/types";
import type {RoomSummary} from "../client";
import {activeSlugs,friendSections,upcomingEvents,currentInvitations,unreadNotices,type CalendarEvent,type HubSnapshot} from "./activity-model";
import {HubIcon} from "./HubIcon";
import styles from "../../design-system/hub.module.css";
export type AccountSource=HubSnapshot<Social>;
export function HubBell({account,invitations,now,onOpen}:{account:AccountSource;invitations:HubSnapshot<DirectInvitation[]>;now:number;onOpen:()=>void}){
 const count=account.data&&invitations.data&&!account.error&&!invitations.error?unreadNotices(account.data.notices)+currentInvitations(invitations.data,now).length:null;
 const title=count===null?t("hub.notifications_unknown"):t("hub.notifications_count",{count});
 return <button type="button" className={styles.hubBell} aria-label={title} title={title} onClick={onOpen}><HubIcon name="bell"/>{count!==null&&count>0&&<span>{count>99?"99+":count}</span>}</button>;
}
export function SocialActivity({account,calendar,rooms,now,onClose,onFriends,onCalendar}:{account:AccountSource;calendar:HubSnapshot<CalendarEvent[]>;rooms:RoomSummary[];now:number;onClose:()=>void;onFriends:()=>void;onCalendar:()=>void}){
 const sections=friendSections(account.data?.friends??[],rooms),allowed=activeSlugs(rooms),events=upcomingEvents(calendar.data??[],now);
 const updated=(at:number|null)=>at===null?null:<small className={styles.meta}>{t("hub.snapshot_time",{time:new Date(at).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"})})}</small>;
 return <aside className={styles.activityPanel} aria-label={t("hub.social_activity")}><div className={styles.activityHead}><h2>{t("hub.social_activity")}</h2><button type="button" onClick={onClose} aria-label={t("company.close")}>{t("company.close")}</button></div>
 <section className={styles.activitySection}><div className={styles.activityHead}><h3>{t("retro.friends")}</h3><button type="button" onClick={account.refresh} disabled={account.loading} aria-label={t("room.refresh")}><HubIcon name="retry"/></button></div>
 {account.error?<p role="alert">{account.error}</p>:!account.data?<p role="status">{t("room.loading")}</p>:<>{updated(account.receivedAt)}{(["inRoom","online","unknown"] as const).map(kind=>sections[kind].length>0&&<section key={kind} className={styles.friendGroup}><h4>{t(kind==="inRoom"?"hub.friends_in_room":kind==="online"?"hub.friends_online":"hub.friends_unknown")}</h4>{sections[kind].map(friend=><div className={styles.friendItem} key={friend.public_id}><span aria-hidden="true" className={styles.friendAvatar}>{(friend.nickname.trim().slice(0,2)||"?").toLocaleUpperCase("ru")}</span><div><strong>{label(friend.public_id,friend.nickname)}</strong>{kind==="inRoom"&&friend.room&&<small>{friend.room.name}</small>}</div>{kind==="inRoom"&&friend.room&&allowed.has(friend.room.slug)&&<Link prefetch={false} href={`${ROOM_ROOT}/r/${friend.room.slug}`} aria-label={`${t("retro.enter")}: ${friend.room.name}`}><HubIcon name="door"/></Link>}</div>)}</section>)}{!sections.inRoom.length&&!sections.online.length&&!sections.unknown.length&&<p>{t("hub.no_friends")}</p>}</>}
 <button type="button" onClick={onFriends}>{t("hub.open_friends")}</button></section>
 <section className={styles.activitySection}><div className={styles.activityHead}><h3>{t("hub.upcoming")}</h3><button type="button" disabled={calendar.loading} onClick={calendar.refresh} aria-label={t("room.refresh")}><HubIcon name="retry"/></button></div>
 {calendar.error?<p role="alert">{calendar.error}</p>:!calendar.data?<p role="status">{t("room.loading")}</p>:<>{updated(calendar.receivedAt)}<p className={styles.meta}>{t("calendar.local_time")}</p>{events.length===0?<p>{t("hub.no_upcoming")}</p>:events.map(event=><article className={styles.upcomingEvent} key={event.id}><strong>{event.title}</strong><time dateTime={new Date(event.starts_at_ms).toISOString()}>{event.starts_at_ms<=now?t("hub.meeting_now"):new Date(event.starts_at_ms).toLocaleString("ru-RU",{dateStyle:"medium",timeStyle:"short"})}</time><small>{t(`calendar.${event.answer}`)}</small>{event.room&&allowed.has(event.room.slug)&&<Link prefetch={false} href={`${ROOM_ROOT}/r/${event.room.slug}`}>{event.room.name} · {t("retro.enter")}</Link>}</article>)}</>}
 <button type="button" onClick={onCalendar}>{t("hub.open_calendar")}</button></section></aside>;
}
