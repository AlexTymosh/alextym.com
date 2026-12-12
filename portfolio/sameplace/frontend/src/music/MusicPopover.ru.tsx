"use client";
import {useEffect,useId,useRef,useState,type ReactNode} from "react";

/** Non-modal, locally scoped popup. Children stay mounted when hidden. */
export function MusicPopover({label,trigger,enabled,scopeKey="",className,panelClassName,buttonClassName,children}:{label:string;trigger?:ReactNode;enabled:boolean;scopeKey?:string;className?:string;panelClassName?:string;buttonClassName?:string;children:ReactNode}){
 const id=useId();
 const boundary=enabled?scopeKey:null;
 const [state,setState]=useState<{boundary:string|null;shown:boolean}>(()=>({boundary,shown:false}));
 // A closed drawer or a changed membership must never reopen a stale popup.
 if(state.boundary!==boundary)setState({boundary,shown:false});
 const shown=enabled&&state.boundary===boundary&&state.shown;
 const root=useRef<HTMLDivElement>(null),button=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  if(!shown)return;
  function outside(event:PointerEvent){if(event.target instanceof Node&&!root.current?.contains(event.target))setState({boundary,shown:false});}
  function escape(event:KeyboardEvent){if(event.key!=="Escape")return;event.preventDefault();event.stopPropagation();setState({boundary,shown:false});button.current?.focus();}
  document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",escape,true);
  return()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape,true);};
 },[shown,boundary]);
 return <div ref={root} className={className} data-music-popover="true">
  <button ref={button} type="button" className={buttonClassName} aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={shown} aria-controls={id} disabled={!enabled} onClick={()=>setState({boundary,shown:!shown})}>{trigger??label}</button>
  <div id={id} role="dialog" aria-label={label} hidden={!shown} className={panelClassName} data-music-popover-panel="true">
   {children}
  </div>
 </div>;
}
