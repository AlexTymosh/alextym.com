"use client";
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode,type RefObject} from "react";
import styles from "./navigation-chrome.module.css";

export type RoomPanelKind="activities"|"locations"|"friends"|"chat"|"assistant"|"music";
const storageKey=(kind:RoomPanelKind)=>`sameplace:room-panel:v1:${kind}`;
/** Only UI width is persisted; never retain room IDs, messages or membership data. */
export function useRoomPanelWidth(kind:RoomPanelKind,defaultWide=false){
  const [saved,setSaved]=useState<{kind:RoomPanelKind;wide:boolean}|null>(null);
  useEffect(()=>{let live=true;queueMicrotask(()=>{if(!live)return;let wide=defaultWide;try{const raw=localStorage.getItem(storageKey(kind));if(raw!==null)wide=raw==="1";}catch{/* optional preference */}setSaved(old=>old?.kind===kind?old:{kind,wide});});return()=>{live=false;};},[kind,defaultWide]);
  const wide=saved?.kind===kind?saved.wide:defaultWide;
  function toggle(){const next=!wide;setSaved({kind,wide:next});try{localStorage.setItem(storageKey(kind),next?"1":"0");}catch{/* optional preference */}}
  return {wide,toggle};
}
export function useRoomPanelDismiss(ref:RefObject<HTMLElement|null>,open:boolean,onClose:()=>void,blocked=false,escape=true){
  const closeRef=useRef(onClose);
  useLayoutEffect(()=>{closeRef.current=onClose;},[onClose]);
  useEffect(()=>{if(!open||blocked)return;
    const outside=(e:PointerEvent)=>{const node=ref.current,target=e.target;if(!node||!(target instanceof Element)||node.contains(target)||e.button!==0||e.defaultPrevented)return;
      // Do not close through a modal, popup, or another control that owns the same action.
      if(target.closest('[data-navigation-header], [data-room-music-toolbar], [data-music-toggle], [data-room-side-panel], dialog, [role="dialog"], [role="menu"], [data-prop], button[aria-pressed]')||node.querySelector('dialog[open]')||document.querySelector('dialog[open]'))return;
      closeRef.current();
    };
    const key=(e:KeyboardEvent)=>{if(!escape||e.key!=="Escape"||e.defaultPrevented||document.querySelector('dialog[open]')||ref.current?.querySelector('[role="menu"], [data-music-popover-panel]:not([hidden])'))return;closeRef.current();};
    document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",key);return()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",key);};
  },[ref,open,blocked,escape]);
}
export function RoomPanelWidthButton({wide,onClick}:{wide:boolean;onClick:()=>void}){
  const label=wide?"Сузить панель":"Расширить панель";
  return <button className={styles.panelButton} type="button" aria-label={label} title={label} aria-pressed={wide} onClick={onClick}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M3 5h18v14H3zM15 5v14"/><path d={wide?"m7 9 3 3-3 3":"m10 9-3 3 3 3"}/></svg></button>;
}
export function RoomSidePanel({kind,title,open,onClose,children,conversation=false,blocked=false,className=""}:{kind:RoomPanelKind;title:string;open:boolean;onClose:()=>void;children:ReactNode;conversation?:boolean;blocked?:boolean;className?:string}){
  const {wide,toggle}=useRoomPanelWidth(kind),ref=useRef<HTMLElement>(null);
  useRoomPanelDismiss(ref,open,onClose,blocked);
  return <section ref={ref} className={`${styles.sidePanel} ${className}`} data-room-side-panel={kind} data-wide={wide} hidden={!open} role="dialog" aria-label={title}><header className={styles.panelHeader}><strong>{title}</strong><RoomPanelWidthButton wide={wide} onClick={toggle}/><button className={styles.panelButton} type="button" onClick={onClose} disabled={blocked} aria-label="Закрыть панель" title="Закрыть панель">×</button></header><div className={styles.panelBody} data-conversation={conversation}>{children}</div></section>;
}
/** Anchor to the actual currently visible header, including activity and recovery variants.
 * No polling, no React state updates on geometry changes, no network effects. */
export function useRoomPanelGeometry(){
  const shell=useRef<HTMLDivElement>(null),main=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{const root=shell.current,stage=main.current;if(!root||!stage)return;let frame=0;let header:HTMLElement|null=null;
    function schedule(){if(!frame)frame=requestAnimationFrame(measure);}
    const resize=new ResizeObserver(schedule);
    function measure(){frame=0;if(!root||!stage)return;const next=Array.from(root.querySelectorAll<HTMLElement>('[data-navigation-header="room"]')).find(el=>el.getClientRects().length>0)??null;
      if(next!==header){if(header)resize.unobserve(header);header=next;if(header)resize.observe(header);}
      const bounds=stage.getBoundingClientRect(),head=header?.getBoundingClientRect();
      const top=Math.max(0,(head?.bottom??bounds.top)-bounds.top, -bounds.top)+8;
      const bottom=Math.max(0,Math.min(bounds.bottom,window.innerHeight)-bounds.top-8);
      stage.style.setProperty("--room-panel-top",`${Math.ceil(top)}px`);stage.style.setProperty("--room-panel-height",`${Math.max(0,Math.floor(bottom-top))}px`);
    }
    resize.observe(root);resize.observe(stage);const mutation=new MutationObserver(schedule);mutation.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:["hidden"]});
    window.addEventListener("resize",schedule);window.addEventListener("scroll",schedule,true);document.addEventListener("fullscreenchange",schedule);window.visualViewport?.addEventListener("resize",schedule);measure();
    return()=>{if(frame)cancelAnimationFrame(frame);resize.disconnect();mutation.disconnect();window.removeEventListener("resize",schedule);window.removeEventListener("scroll",schedule,true);document.removeEventListener("fullscreenchange",schedule);window.visualViewport?.removeEventListener("resize",schedule);};
  },[]);return {shell,main};
}
