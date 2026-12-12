"use client";
import {useState,type ReactNode} from "react";
import {RoomIcon} from "../social/RoomIcon";
import {MusicPopover} from "../music/MusicPopover.ru";
import styles from "./room-radio.module.css";

/** Owns presentation only: children and settings retain their existing lifetimes. */
export function MusicDrawer({open,onClose,title,scopeKey,settings,children}:{open:boolean;onClose:()=>void;title:string;scopeKey:string;settings?:ReactNode;children:ReactNode}){
 const [wide,setWide]=useState(false);
 const resizeLabel=wide?"Сузить музыкальную панель":"Расширить музыкальную панель";
 return <section hidden={!open} className={styles.drawer} data-music-drawer="true" data-wide={wide} role="dialog" aria-label="Радио локации">
  <header className={styles.drawerHeader}>
   <RoomIcon name="music"/><strong>{title}</strong>
   {settings&&<MusicPopover enabled={open} scopeKey={scopeKey} label="Настройки музыки" trigger={<RoomIcon name="manage"/>} className={styles.settingsAnchor} panelClassName={styles.settingsPanel} buttonClassName={styles.iconButton}>
    <strong>Настройки музыки</strong>{settings}
   </MusicPopover>}
   <button type="button" className={styles.iconButton} aria-label={resizeLabel} title={resizeLabel} aria-pressed={wide} onClick={()=>setWide(v=>!v)}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5h18v14H3zM15 5v14"/><path d={wide?"m7 9 3 3-3 3":"m10 9-3 3 3 3"}/></svg></button>
   <button type="button" className={styles.iconButton} onClick={onClose} aria-label="Закрыть радио" title="Закрыть радио"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
  </header>
  <div className={styles.drawerBody}>{children}</div>
 </section>;
}
