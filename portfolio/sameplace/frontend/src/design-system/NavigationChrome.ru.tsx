"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { ROOM_ROOT } from "../room-transport";
import { RoomIcon } from "../social/RoomIcon";
import { t } from "../social/helpers";
import styles from "./navigation-chrome.module.css";

export type NavigationTheme = "warm" | "cool" | "dark" | "neutral" | "green" | "blue" | "turquoise" | "lime";
export type PlatformDestination = "places" | "friends" | "games" | "calendar" | "profile";
const destinations = ["places", "friends", "games", "calendar"] as const;
const icons = { places: "locations", friends: "friends", games: "games", calendar: "calendar" } as const;
const brandKey = "sameplace:navigation:site-collapsed:v1";

function HomeIcon() {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-8h6v8"/></svg>;
}
function PhotoIcon() {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/></svg>;
}
function ZoomIcon() {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 6 6M7 10h6m-3-3v6"/></svg>;
}
function SiteBrand() {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    let live = true;
    queueMicrotask(() => { if (live) try { setCollapsed(localStorage.getItem(brandKey) === "1"); } catch { /* Storage optional. */ } });
    return () => { live = false; };
  }, []);
  function change(value: boolean) {
    setCollapsed(value);
    try { localStorage.setItem(brandKey, value ? "1" : "0"); } catch { /* Storage optional. */ }
  }
  return <>
    <div className={styles.siteDesktop} data-site-collapsed={collapsed}>
      {collapsed ? <button className={styles.control} type="button" onClick={() => change(false)} aria-label="Развернуть логотип сайта" title="Развернуть логотип сайта"><HomeIcon/></button> : <><Link href="/" className={`${styles.control} ${styles.siteLink} brand-mark`} aria-label="ALEXTYM.COM" title={t("retro.home")}><HomeIcon/><span>ALEXTYM.COM</span></Link><button type="button" className={`${styles.control} ${styles.collapse}`} onClick={() => change(true)} aria-label="Свернуть логотип сайта" title="Свернуть логотип сайта"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button></>}
    </div>
    <details className={`${styles.disclosure} ${styles.siteCompact}`} data-dismiss-outside="true"><summary className={styles.control} aria-label="Основной сайт" title="Основной сайт"><HomeIcon/></summary><div className={`${styles.popup} ${styles.popupLeft}`}><Link className={styles.control} href="/"><HomeIcon/> ALEXTYM.COM</Link></div></details>
  </>;
}

function Frame({ mode, theme, reduced, overlay, identity, context, common }: { overlay?: boolean; mode: "platform" | "room"; theme: NavigationTheme; reduced?: boolean; identity: ReactNode; context: ReactNode; common: ReactNode }) {
  return <header className={styles.header} data-navigation-header={mode} data-nav-theme={theme} data-nav-reduced={reduced === true} data-nav-overlay={overlay === true}>
    <div className={styles.identity} data-nav-zone="identity">{identity}</div>
    <div className={styles.context} data-nav-zone="context" role="group" aria-label={mode === "platform" ? t("retro.navigation") : "Управление комнатой"}>{context}</div>
    <div className={styles.common} data-nav-zone="common">{common}</div>
  </header>;
}

type PlatformProps = {
  theme: NavigationTheme; reduced?: boolean; signedIn: boolean; page: string;
  onNavigate?: (page: PlatformDestination) => void; appearance: ReactNode;
  scale: number; onScale: (scale: number) => void; onFullscreen: () => void;
  accountName: string; photo?: string | null; busy: boolean; onLogout: (event: FormEvent<HTMLFormElement>) => void;
  notifications?: ReactNode;
};
export function PlatformHeader({ theme, reduced, signedIn, page, onNavigate, appearance, scale, onScale, onFullscreen, accountName, photo, busy, onLogout, notifications }: PlatformProps) {
  function navigate(event: MouseEvent<HTMLAnchorElement>, destination: PlatformDestination) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (onNavigate) { event.preventDefault(); onNavigate(destination); }
    const disclosure = event.currentTarget.closest("details");
    if (disclosure) disclosure.open = false;
  }
  const zoomButtons = <><button className={styles.control} type="button" disabled={scale <= 80} onClick={() => onScale(Math.max(80, scale - 10))} aria-label={t("company.zoom_out")}>−</button><button className={styles.control} type="button" onClick={() => onScale(100)} aria-label={t("company.zoom_reset")} title={t("company.zoom_reset")}>{scale}%</button><button className={styles.control} type="button" disabled={scale >= 140} onClick={() => onScale(Math.min(140, scale + 10))} aria-label={t("company.zoom_in")}>+</button></>;
  return <Frame mode="platform" theme={theme} reduced={reduced} identity={<><SiteBrand/><Link href={`${ROOM_ROOT}/rooms#places`} className={styles.wordmark} onClick={event => navigate(event, "places")} aria-label="Same Place" title={t("foundation.motto")}><Image src="/sameplace-mark.svg" width={38} height={38} alt=""/><div className={styles.wordmarkText}><h1 id="sameplace-title"><svg viewBox="0 0 180 25" role="img" aria-label="Same Place"><text x="0" y="20" fill="currentColor" textLength="180" lengthAdjust="spacingAndGlyphs">Same Place</text></svg></h1><small><svg viewBox="0 0 180 14" role="img" aria-label={t("foundation.motto")}><text x="0" y="11" fill="currentColor" textLength="180" lengthAdjust="spacingAndGlyphs">{t("foundation.motto")}</text></svg></small></div></Link></>} context={signedIn ? destinations.map(destination => <Link key={destination} className={styles.control} href={`${ROOM_ROOT}/rooms#${destination}`} onClick={event => navigate(event, destination)} aria-current={page === destination ? "page" : undefined} aria-label={t(`retro.${destination}`)} title={t(`retro.${destination}`)}><RoomIcon name={icons[destination]}/><span className={styles.navLabel}>{t(`retro.${destination}`)}</span></Link>) : null} common={<><div className={styles.appearance}>{appearance}</div>{signedIn && <><div className={styles.zoomDesktop} role="group" aria-label="Масштаб">{zoomButtons}</div><details className={`${styles.disclosure} ${styles.zoomCompact}`} data-dismiss-outside="true"><summary className={styles.control} aria-label="Масштаб" title={`Масштаб: ${scale}%`}><ZoomIcon/></summary><div className={`${styles.popup} ${styles.zoomPopup}`} role="group" aria-label="Масштаб">{zoomButtons}</div></details><details className={`${styles.disclosure} ${styles.account}`} data-dismiss-outside="true"><summary className={styles.control} aria-label={t("ui.account_settings")} title={accountName}><span className={styles.avatar} aria-hidden="true">{photo ?
    // eslint-disable-next-line @next/next/no-img-element
    <img src={photo} alt="" referrerPolicy="no-referrer"/> : accountName.slice(0, 2).toUpperCase()}</span><span className={styles.accountName}>{accountName}</span></summary><div className={styles.popup}><Link href={`${ROOM_ROOT}/rooms#profile`} className={styles.control} onClick={event => navigate(event, "profile")}><RoomIcon name="manage"/> {t("ui.account_settings")}</Link>{notifications}<button className={styles.control} type="button" onClick={onFullscreen}><svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.7" aria-hidden="true"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg>{t("retro.fullscreen")}</button><form onSubmit={onLogout}><button className={styles.control} data-nav-exit="true" disabled={busy} type="submit"><RoomIcon name="exit"/> {t("auth.logout")}</button></form></div></details></>}</>}/>;
}

// NAV01 — one presentation contract; commands remain owned by MeetingPanel and activities.
export type RoomHeaderAction = { open?: boolean; run?: () => void; disabled?: boolean; count?: number; unavailable?: string };
export type RenderRoomHeader = (title: string, context?: ReactNode, exit?: () => void, exitDisabled?: boolean) => ReactNode;
export type RoomHeaderProps = {
  theme: NavigationTheme; reduced?: boolean; overlay?: boolean; title: string; context: ReactNode; preferences?: ReactNode;
  locations: ReactNode; activities: RoomHeaderAction; assistant: RoomHeaderAction; chat: RoomHeaderAction;
  music: ReactNode; exit: () => void; exitDisabled?: boolean;
};
function RoomAction({ id, label, icon, action }: { id: string; label: string; icon: string; action: RoomHeaderAction }) {
  const description=action.unavailable??(action.count?`${label} · ${action.count}`:label);
  return <button className={styles.control} type="button" data-room-action={id} aria-label={description} title={description} aria-expanded={action.open} disabled={action.disabled || !action.run} onClick={action.run}><RoomIcon name={icon}/>{!!action.count&&<span className={styles.eventCount} aria-label={`Новых: ${action.count}`}>{Math.min(action.count,99)}{action.count>99?"+":""}</span>}</button>;
}
/** Responsive group keeps a single set of mounted controls, never duplicate controllers. */
function CompactGroup({kind,label,icon,children,count=0}:{count?:number;kind:"context"|"tools";label:string;icon:string;children:ReactNode}){
  const [open,setOpen]=useState(false);
  const ref=useRef<HTMLDivElement>(null), trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!open)return;
    const outside=(event:PointerEvent)=>{if(event.target instanceof Node&&!ref.current?.contains(event.target))setOpen(false);};
    const escape=(event:KeyboardEvent)=>{if(event.key==="Escape"&&!ref.current?.querySelector("dialog[open]")){setOpen(false);trigger.current?.focus();}};
    document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",escape);
    return()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape);};
  },[open]);
  return <div ref={ref} className={styles.compactGroup} data-compact-group={kind} data-open={open}><button ref={trigger} className={`${styles.control} ${styles.compactTrigger}`} type="button" aria-label={label} title={label} aria-expanded={open} onClick={()=>setOpen(v=>!v)}><RoomIcon name={icon}/>{count>0&&<span className={styles.eventCount} aria-label={`Новых: ${count}`}>{Math.min(count,99)}{count>99?"+":""}</span>}</button><div className={styles.compactContent}>{children}</div></div>;
}
export function RoomPreferences({appearance,scale,onScale,onFullscreen}:{appearance:ReactNode;scale:number;onScale:(value:number)=>void;onFullscreen:()=>void}){
  return <details className={styles.disclosure} data-nav-context-disclosure="true" data-dismiss-outside="true"><summary className={styles.control} aria-label="Оформление и масштаб" title="Оформление и масштаб"><RoomIcon name="interior"/></summary><div className={styles.contextPopup}><div className={styles.appearance}>{appearance}</div><div className={styles.zoomDesktop} role="group" aria-label="Масштаб"><button type="button" disabled={scale<=80} onClick={()=>onScale(Math.max(80,scale-10))} aria-label={t("company.zoom_out")}>−</button><button type="button" onClick={()=>onScale(100)} aria-label={t("company.zoom_reset")}>{scale}%</button><button type="button" disabled={scale>=140} onClick={()=>onScale(Math.min(140,scale+10))} aria-label={t("company.zoom_in")}>+</button></div><button type="button" onClick={onFullscreen}>{t("retro.fullscreen")}</button></div></details>;
}
export function RoomHeader({theme,reduced,overlay,title,context,preferences,locations,activities,assistant,chat,music,exit,exitDisabled}: RoomHeaderProps) {
  return <Frame mode="room" theme={theme} reduced={reduced} overlay={overlay} identity={<><Image src="/sameplace-mark.svg" width={35} height={35} alt="Same Place"/><span className={styles.separator} aria-hidden="true">/</span><strong className={styles.roomTitle} title={title}>{title}</strong></>} context={<CompactGroup kind="context" label="Управление комнатой" icon="manage">{context}{preferences}</CompactGroup>} common={<><span className={styles.slot} data-room-action="locations.open">{locations??<button className={styles.control} type="button" disabled aria-label="Локации" title="Локации — нет соединения"><RoomIcon name="locations"/></button>}</span><CompactGroup kind="tools" label="Занятия, ИИ, чат и фото" icon="games" count={(activities.count??0)+(chat.count??0)}><RoomAction id="activities.open" label="Занятия" icon="games" action={activities}/><RoomAction id="assistant.open" label="ИИ" icon="assistant" action={assistant}/><RoomAction id="chat.open" label="Чат" icon="chat" action={chat}/><button className={styles.control} data-room-action="memories.open" type="button" disabled aria-disabled="true" aria-label="Фото — пока недоступно" title="Фото — пока недоступно"><PhotoIcon/></button></CompactGroup><span className={styles.separator} aria-hidden="true">/</span><span className={styles.slot} data-room-action="music.controls">{music}</span><button className={styles.control} data-room-action="room.exit" data-nav-exit="true" type="button" onClick={exit} disabled={exitDisabled} aria-label={t("ui.exit_room")} title={t("ui.exit_room")}><RoomIcon name="exit"/><span className={styles.navLabel}>EXIT</span></button></>}/>;
}
