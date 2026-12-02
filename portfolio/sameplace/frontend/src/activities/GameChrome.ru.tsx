"use client";
import {useState,useEffect,useRef,type ReactNode,type ComponentProps} from "react";
import {RoomDialog} from "../design-system/RoomDialog";
import styles from "./game-chrome.module.css";
export function GameButton({className="",...props}:ComponentProps<"button">){return <button type="button" {...props} className={`${styles.button} ${className}`}/>;}
export function GameIconButton({label,children,...props}:Omit<ComponentProps<"button">,"aria-label"|"title">&{label:string;children:ReactNode}){return <GameButton {...props} aria-label={label} title={label}>{children}</GameButton>;}
export function GameDialog({className="",...props}:ComponentProps<typeof RoomDialog>){return <RoomDialog {...props} className={`${styles.dialog} ${className}`}/>;}
export function GameMenu({items}:{items:readonly {id:string;label:string;content:ReactNode}[]}){
  const [open,setOpen]=useState<string|null>(null),ref=useRef<HTMLElement>(null);
  useEffect(()=>{if(!open)return;const outside=(e:PointerEvent)=>{if(e.target instanceof Node&&!ref.current?.contains(e.target))setOpen(null);};const escape=(e:KeyboardEvent)=>{if(e.key==="Escape")setOpen(null);};document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",escape);return()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape);};},[open]);
  return <nav ref={ref} className={styles.menu} aria-label="Меню игры">{items.map(item=><div key={item.id} className={styles.menuItem}><GameButton aria-expanded={open===item.id} onClick={()=>setOpen(old=>old===item.id?null:item.id)}>{item.label}</GameButton>{open===item.id&&<section className={styles.drawer} aria-label={item.label}>{item.content}</section>}</div>)}</nav>;
}
