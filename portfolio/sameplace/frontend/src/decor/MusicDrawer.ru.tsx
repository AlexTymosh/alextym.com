"use client";
import {RoomPanelPinButton,useRoomPanelPin,useRoomPanelWidth,useRoomPanelDismiss} from "../design-system/RoomSidePanel.ru";
import navigationStyles from "../design-system/navigation-chrome.module.css";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {RoomIcon} from "../social/RoomIcon";
import {MusicPopover} from "../music/MusicPopover.ru";
import {MusicPanelSettingsContext} from "../music/music-panel-settings";
import {readSkin,writeSkin,skinPreferenceKey,isSkin,SKINS,type SkinId} from "../music/music-skins";
import styles from "./room-radio.module.css";
import winampStyles from "../music/winamp.module.css";
const skinNames:Record<SkinId,string>={universal:"SamePlace Classic", "vesna-212s4":"Весна М-212С-4", "vega-122s":"Вега МП-122С + 50У-122С"};
const storage=()=>{try{return typeof window==="undefined"?null:window.localStorage;}catch{return null;}};
/** The player and hidden library stay mounted; neither visibility nor a new revision owns audio. */
export function MusicDrawer({open,onClose,title,scopeKey,settings,children,winamp=false,skinProfile,soundSettings}:{open:boolean;onClose:()=>void;title:string;scopeKey:string;settings?:ReactNode;children:ReactNode;winamp?:boolean;skinProfile?:{account:string;template:string};soundSettings?:ReactNode}){
 const {wide,toggle:toggleWidth}=useRoomPanelWidth("music"),[tab,setTab]=useState<"library"|"sound"|"appearance">("library");
 const boundary=open&&winamp?scopeKey:null;
 const [popup,setPopup]=useState<{boundary:string|null;shown:boolean}>(()=>({boundary,shown:false}));
 if(popup.boundary!==boundary)setPopup({boundary,shown:false});
 const shown=!!boundary&&popup.boundary===boundary&&popup.shown;
 const account=skinProfile?.account??"",template=skinProfile?.template??"",profileKey=skinPreferenceKey(account,template);
 const [selection,setSelection]=useState(()=>({key:profileKey,skin:readSkin(storage(),account,template)}));
 useEffect(()=>{let active=true;queueMicrotask(()=>{if(active)setSelection(old=>old.key===profileKey?old:{key:profileKey,skin:readSkin(storage(),account,template)});});return()=>{active=false;};},[profileKey,account,template]);
 const skin=selection.key===profileKey?selection.skin:"universal";
 const back=useRef<HTMLButtonElement>(null),returnFocus=useRef<HTMLElement|null>(null),root=useRef<HTMLElement>(null);
 const pin=useRoomPanelPin("music",open);
 useRoomPanelDismiss(root,open,onClose,shown,true,pin.pinned);
 useEffect(()=>{if(!shown)return;back.current?.focus();const escape=(event:KeyboardEvent)=>{if(event.key==="Escape"){const focused=document.activeElement;if(focused instanceof Element&&root.current?.contains(focused)&&focused.closest("[data-library-subview]"))return;event.preventDefault();event.stopPropagation();setPopup({boundary,shown:false});returnFocus.current?.focus();}};document.addEventListener("keydown",escape,true);return()=>document.removeEventListener("keydown",escape,true);},[shown,boundary]);
 function showSettings(){returnFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setPopup({boundary,shown:true});}
 function closeSettings(){setPopup({boundary,shown:false});returnFocus.current?.focus();}
 const resizeLabel=wide?"Сузить музыкальную панель":"Расширить музыкальную панель";
 return <section ref={root} hidden={!open} className={`${styles.drawer} ${navigationStyles.sidePanel}`} data-room-side-panel="music" data-music-drawer="true" data-pinned={pin.pinned} data-winamp={winamp} data-wide={wide} role="dialog" aria-label={winamp?"Музыка":"Радио локации"}>
  <header className={styles.drawerHeader}>
   <RoomIcon name="music"/><strong>{winamp?"Музыка":title}</strong>
   {!winamp&&settings&&<MusicPopover enabled={open} scopeKey={scopeKey} label="Настройки музыки" trigger={<RoomIcon name="manage"/>} className={styles.settingsAnchor} panelClassName={styles.settingsPanel} buttonClassName={styles.iconButton}><strong>Настройки музыки</strong>{settings}</MusicPopover>}
   {winamp&&<button type="button" className={styles.iconButton} aria-label="Настройки музыки" title="Настройки музыки" aria-expanded={shown} onClick={()=>shown?closeSettings():showSettings()}><RoomIcon name="manage"/></button>}
   <RoomPanelPinButton pinned={pin.pinned} onClick={pin.toggle} className={styles.iconButton}/>
   <button type="button" className={styles.iconButton} aria-label={resizeLabel} title={resizeLabel} aria-pressed={wide} onClick={toggleWidth}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M3 5h18v14H3zM15 5v14"/><path d={wide?"m7 9 3 3-3 3":"m10 9-3 3 3 3"}/></svg></button>
   <button type="button" className={styles.iconButton} onClick={onClose} aria-label="Закрыть радио" title="Закрыть музыку"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
  </header>
  <MusicPanelSettingsContext.Provider value={winamp?{open:showSettings,skin}:null}>
   <div className={styles.drawerBody} inert={shown}>{children}</div>
   {winamp&&<section hidden={!shown} className={winampStyles.settingsSheet} role="dialog" aria-label="Настройки музыки">
    <header><button ref={back} type="button" onClick={closeSettings} aria-label="Вернуться к проигрывателю">←</button><strong>Настройки музыки</strong></header>
    <nav aria-label="Разделы настроек">{([['library','Библиотека'],['sound','Звук'],['appearance','Оформление']] as const).map(([id,name])=><button key={id} type="button" aria-pressed={tab===id} onClick={()=>setTab(id)}>{name}</button>)}</nav>
    <div className={winampStyles.settingsScroll}>
     <div hidden={tab!=="library"}>{settings??<small>Личная библиотека недоступна.</small>}</div>
     <div hidden={tab!=="sound"}>{soundSettings}</div>
     <div hidden={tab!=="appearance"} className={winampStyles.settingsGroup}><h3>Оформление</h3><label>Проигрыватель<select aria-label="Оформление музыки" value={skin} onChange={e=>{const value=e.currentTarget.value;if(isSkin(value)){setSelection({key:profileKey,skin:value});writeSkin(storage(),account,template,value);}}}>{SKINS.map(id=><option key={id} value={id}>{skinNames[id]}</option>)}</select></label><small>Оформление хранится только на этом устройстве. На звук и управление других участников не влияет.</small></div>
    </div>
   </section>}
  </MusicPanelSettingsContext.Provider>
 </section>;
}
