"use client";
import {useEffect,useState,type ReactNode} from "react";
import {t} from "../../social/helpers";
import type {MessageKey} from "../../i18n/messages";
import styles from "../../design-system/hub.module.css";
import {HubIcon} from "./HubIcon";
import type {CatalogueFilter} from "./selectors";
import {GroupNavigation,type GroupControlsProps} from "./GroupControls";
export type HubPage="places"|"friends"|"games"|"calendar"|"workshop"|"profile"|"notifications"|"statistics"|"platform"|"unfinished";
type Destination={page:HubPage;label:MessageKey;icon:string;filter?:CatalogueFilter};
const rooms:Destination[]=[
 {page:"places",filter:"all",label:"hub.all",icon:"grid"},{page:"places",filter:"favourites",label:"hub.favourites",icon:"star"},
 {page:"places",filter:"active",label:"hub.active",icon:"participants"},{page:"places",filter:"recent",label:"hub.recent",icon:"history"},
 {page:"places",filter:"own",label:"hub.own",icon:"room"},{page:"places",filter:"accessible",label:"hub.accessible",icon:"door"},
 {page:"places",filter:"places",label:"hub.common_places",icon:"locations"},
];
const social:Destination[]=[{page:"friends",label:"retro.friends",icon:"friends"},{page:"notifications",label:"retro.notifications",icon:"bell"}];
const leisure:Destination[]=[{page:"games",label:"retro.games",icon:"games"},{page:"calendar",label:"retro.calendar",icon:"calendar"},{page:"statistics",label:"retro.statistics",icon:"diagnostics"}];
const management:Destination[]=[{page:"workshop",label:"retro.workshop",icon:"interior"}];
const mobile:Destination[]=[{page:"places",filter:"all",label:"retro.places",icon:"locations"},social[0],leisure[0],leisure[1]];
const collapseKey="sameplace:hub-rail:v1";
export function useHubRail(){
 const [collapsed,setCollapsed]=useState(false);
 useEffect(()=>{let live=true;queueMicrotask(()=>{if(!live)return;try{setCollapsed(localStorage.getItem(collapseKey)==="1");}catch{/* Optional storage. */}});return()=>{live=false;};},[]);
 function toggle(){const next=!collapsed;setCollapsed(next);try{localStorage.setItem(collapseKey,next?"1":"0");}catch{/* Optional storage. */}}
 return {collapsed,toggle};
}
export function HubSearch({query,onQuery,onSubmit}:{query:string;onQuery:(value:string)=>void;onSubmit:()=>void}){
 return <form role="search" className={styles.headerSearch} onSubmit={e=>{e.preventDefault();onSubmit();}}><button type="submit" aria-label={t("hub.search")}><HubIcon name="search"/></button><input type="search" aria-label={t("hub.search")} placeholder={t("hub.search")} value={query} maxLength={120} onChange={e=>onQuery(e.target.value)}/></form>;
}
export function SocialHubShell({page,filter,collapsed,onToggle,onNavigate,children,groups,selectedGroup,onGroup,activity,platformOwner=false,canOrganize=false}:{platformOwner?:boolean;canOrganize?:boolean;activity?:ReactNode;groups?:GroupControlsProps;selectedGroup?:string|null;onGroup?:(id:string)=>void;page:HubPage;filter:CatalogueFilter;collapsed:boolean;onToggle:()=>void;onNavigate:(page:HubPage,filter?:CatalogueFilter)=>void;children:ReactNode}){
 const [mobileOpen,setMobileOpen]=useState(false);
 function move(item:Destination){onNavigate(item.page,item.filter);setMobileOpen(false);}
 function itemButton(item:Destination,compact=false){const active=page===item.page&&(item.page!=="places"||compact||item.filter===filter);return <button type="button" key={`${item.page}:${item.filter??""}`} aria-current={active?"page":undefined} aria-label={t(item.label)} title={t(item.label)} onClick={()=>move(item)}><HubIcon name={item.icon}/><span>{t(item.label)}</span></button>;}
 return <div className={styles.workspace} data-collapsed={collapsed} data-mobile-open={mobileOpen} data-activity={!!activity}>
   <aside className={styles.sidebar} aria-label={t("retro.tools")}>
     <button type="button" className={styles.collapse} onClick={onToggle} aria-expanded={!collapsed} aria-label={t(collapsed?"ui.expand":"ui.collapse")} title={t(collapsed?"ui.expand":"ui.collapse")}><HubIcon name="collapse"/><span>{t("hub.navigation")}</span></button>
     <button type="button" className={styles.mobileToggle} onClick={()=>setMobileOpen(v=>!v)} aria-expanded={mobileOpen}><HubIcon name="menu"/>{t("hub.navigation")}</button>
     <nav className={styles.nav} aria-label={t("hub.navigation")}>
       <section className={styles.navGroup}><h3>{t("retro.places")}</h3>{rooms.filter(item=>item.filter!=="recent"&&item.filter!=="accessible"&&item.filter!=="places").map(item=>itemButton(item))}</section>
       {groups&&onGroup&&<GroupNavigation {...groups} selected={page==="places"&&filter==="group"?selectedGroup??null:null} onCreateOpen={()=>{if(collapsed&&window.innerWidth>767)onToggle();}} onSelect={id=>{onGroup(id);setMobileOpen(false);}}/>}
       {([{label:"hub.communication",items:social},{label:"hub.leisure",items:leisure},{label:"hub.management",items:management}] as const).map(group=><section key={group.label} className={styles.navGroup}><h3>{t(group.label)}</h3>{group.items.map(item=>itemButton(item))}</section>)}
       {canOrganize&&<section className={styles.navGroup}>{itemButton({page:"unfinished",label:"retro.unfinished",icon:"games"})}</section>}
       {platformOwner&&<section className={`${styles.navGroup} ${styles.navFooter}`}>{itemButton({page:"platform",label:"admin.title",icon:"manage"})}</section>}
     </nav>
   </aside>
   <div className={styles.main}>{children}</div>{activity}
   <nav className={styles.mobileNav} aria-label={t("retro.navigation")}>{mobile.map(item=>itemButton(item,true))}</nav>
 </div>;
}
