"use client";
import {createContext,useContext,useEffect,useLayoutEffect,useRef,useState,type ReactNode,type RefObject} from "react";
import styles from "./navigation-chrome.module.css";
import {panelGeometry} from "./room-panel-geometry";

export type RoomPanelKind="activities"|"locations"|"friends"|"chat"|"assistant"|"music";
const storageKey=(kind:RoomPanelKind)=>`sameplace:room-panel:v1:${kind}`;
/** Pin belongs to one visible panel in one scope, not a stored user preference. */
export const RoomPanelScope=createContext("");
export function useRoomPanelPin(kind:RoomPanelKind,open:boolean){
  const scope=useContext(RoomPanelScope);
  const boundary=open?JSON.stringify([scope,kind]):null;
  const [state,setState]=useState<{boundary:string|null;pinned:boolean}>(()=>({boundary,pinned:false}));
  // Reset synchronously on close, replacement or scope rotation without remounting children.
  if(state.boundary!==boundary)setState({boundary,pinned:false});
  const pinned=boundary!==null&&state.boundary===boundary&&state.pinned;
  function toggle(){if(boundary!==null)setState(old=>({boundary,pinned:old.boundary===boundary?!old.pinned:true}));}
  return {pinned,toggle};
}
export function RoomPanelPinButton({pinned,onClick,className=styles.panelButton}:{pinned:boolean;onClick:()=>void;className?:string}){
  return <button className={className} type="button" data-room-panel-pin="true" aria-label="Закрепить панель" title={pinned?"Открепить панель":"Закрепить панель"} aria-pressed={pinned} onClick={onClick}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m16 3 5 5-3 2-3 3v4l-3 1-6-6 1-3h4l3-3zM9 15l-6 6"/></svg></button>;
}
/** Only UI width is persisted; never retain room IDs, messages or membership data. */
export function useRoomPanelWidth(kind:RoomPanelKind,defaultWide=false){
  const [saved,setSaved]=useState<{kind:RoomPanelKind;wide:boolean}|null>(null);
  useEffect(()=>{let live=true;queueMicrotask(()=>{if(!live)return;let wide=defaultWide;try{const raw=localStorage.getItem(storageKey(kind));if(raw!==null)wide=raw==="1";}catch{/* optional preference */}setSaved(old=>old?.kind===kind?old:{kind,wide});});return()=>{live=false;};},[kind,defaultWide]);
  const wide=saved?.kind===kind?saved.wide:defaultWide;
  function toggle(){const next=!wide;setSaved({kind,wide:next});try{localStorage.setItem(storageKey(kind),next?"1":"0");}catch{/* optional preference */}}
  return {wide,toggle};
}
export function useRoomPanelDismiss(ref:RefObject<HTMLElement|null>,open:boolean,onClose:()=>void,blocked=false,escape=true,pinned=false){
  const closeRef=useRef(onClose);
  useLayoutEffect(()=>{closeRef.current=onClose;},[onClose]);
  useEffect(()=>{if(!open||blocked)return;
    const outside=(e:PointerEvent)=>{if(pinned)return;const node=ref.current,target=e.target;if(!node||!(target instanceof Element)||node.contains(target)||e.button!==0||e.defaultPrevented)return;
      // Do not close through a modal, popup, or another control that owns the same action.
      if(target.closest('[data-navigation-header], [data-room-music-toolbar], [data-music-toggle], [data-room-side-panel], dialog, [role="dialog"], [role="menu"], [data-prop], button[aria-pressed]')||node.querySelector('dialog[open]')||document.querySelector('dialog[open]'))return;
      closeRef.current();
    };
    const key=(e:KeyboardEvent)=>{if(!escape||e.key!=="Escape"||e.defaultPrevented||document.querySelector('dialog[open]')||ref.current?.querySelector('[role="menu"], [data-music-popover-panel]:not([hidden])'))return;closeRef.current();};
    document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",key);return()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",key);};
  },[ref,open,blocked,escape,pinned]);
}
export function RoomPanelWidthButton({wide,onClick}:{wide:boolean;onClick:()=>void}){
  const label=wide?"Сузить панель":"Расширить панель";
  return <button className={styles.panelButton} type="button" aria-label={label} title={label} aria-pressed={wide} onClick={onClick}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M3 5h18v14H3zM15 5v14"/><path d={wide?"m7 9 3 3-3 3":"m10 9-3 3 3 3"}/></svg></button>;
}
export function RoomSidePanel({kind,title,open,onClose,children,conversation=false,blocked=false,className=""}:{kind:RoomPanelKind;title:string;open:boolean;onClose:()=>void;children:ReactNode;conversation?:boolean;blocked?:boolean;className?:string}){
  const {wide,toggle}=useRoomPanelWidth(kind),ref=useRef<HTMLElement>(null);
  const pin=useRoomPanelPin(kind,open);
  useRoomPanelDismiss(ref,open,onClose,blocked,true,pin.pinned);
  return <section ref={ref} className={`${styles.sidePanel} ${className}`} data-room-side-panel={kind} data-pinned={pin.pinned} data-wide={wide} hidden={!open} role="dialog" aria-label={title}><header className={styles.panelHeader}><strong>{title}</strong><RoomPanelPinButton pinned={pin.pinned} onClick={pin.toggle}/><RoomPanelWidthButton wide={wide} onClick={toggle}/><button className={styles.panelButton} type="button" onClick={onClose} disabled={blocked} aria-label="Закрыть панель" title="Закрыть панель">×</button></header><div className={styles.panelBody} data-conversation={conversation}>{children}</div></section>;
}
/** Anchor to the actual currently visible header, including activity and recovery variants.
 * No polling, no React state updates on geometry changes, no network effects. */
export function useRoomPanelGeometry(shell:RefObject<HTMLDivElement|null>,main:RefObject<HTMLDivElement|null>){
  useLayoutEffect(()=>{const root=shell.current,stage=main.current;if(!root||!stage)return;let frame=0;let header:HTMLElement|null=null;
    function schedule(){if(!frame)frame=requestAnimationFrame(measure);}
    const resize=new ResizeObserver(schedule);
    function measure(){frame=0;if(!root||!stage)return;const next=Array.from(root.querySelectorAll<HTMLElement>('[data-navigation-header="room"]')).find(el=>el.getClientRects().length>0&&getComputedStyle(el).visibility!=="hidden")??null;
      if(next!==header){if(header)resize.unobserve(header);header=next;if(header)resize.observe(header);}
      const bounds=stage.getBoundingClientRect(),head=header?.getBoundingClientRect();
      // The viewport uses screen CSS coordinates; the absolute panel uses host-local CSS coordinates.
      const scale=stage.offsetWidth&&bounds.width>0?bounds.width/stage.offsetWidth:1;
      const left=bounds.left+stage.clientLeft*scale,top=bounds.top+stage.clientTop*scale;
      const viewport=window.visualViewport;
      const viewLeft=viewport?.offsetLeft??0,viewTop=viewport?.offsetTop??0;
      const geometry=panelGeometry({left,top,right:left+stage.clientWidth*scale,bottom:top+stage.clientHeight*scale},
        {left:viewLeft,top:viewTop,right:viewLeft+(viewport?.width??window.innerWidth),bottom:viewTop+(viewport?.height??window.innerHeight)},head?.bottom,scale);
      const values={"--room-panel-top":geometry.top,"--room-panel-height":geometry.height,"--room-panel-right":geometry.right,"--room-panel-available-width":geometry.width};
      for(const [name,value] of Object.entries(values)){const css=`${value}px`;if(stage.style.getPropertyValue(name)!==css)stage.style.setProperty(name,css);}
    }
    resize.observe(root);resize.observe(stage);const mutation=new MutationObserver(schedule);mutation.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:["hidden"]});
    // A CSS zoom change on an ancestor can move the panel without changing its CSS box size.
    const styleChanges=new MutationObserver(schedule);
    for(let node:HTMLElement|null=root;node;node=node.parentElement)styleChanges.observe(node,{attributes:true,attributeFilter:["style","class"]});
    window.addEventListener("resize",schedule);window.addEventListener("scroll",schedule,true);document.addEventListener("fullscreenchange",schedule);window.visualViewport?.addEventListener("resize",schedule);window.visualViewport?.addEventListener("scroll",schedule);measure();
    return()=>{if(frame)cancelAnimationFrame(frame);resize.disconnect();mutation.disconnect();styleChanges.disconnect();window.removeEventListener("resize",schedule);window.removeEventListener("scroll",schedule,true);document.removeEventListener("fullscreenchange",schedule);window.visualViewport?.removeEventListener("resize",schedule);window.visualViewport?.removeEventListener("scroll",schedule);for(const name of ["--room-panel-top","--room-panel-height","--room-panel-right","--room-panel-available-width"])stage.style.removeProperty(name);};
  },[shell,main]);
}
