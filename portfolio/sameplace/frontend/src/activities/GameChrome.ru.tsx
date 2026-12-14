"use client";
import {useState,useEffect,useRef,type ReactNode,type ComponentProps} from "react";
import {RoomDialog} from "../design-system/RoomDialog";
import styles from "./game-chrome.module.css";
import {RoomIcon} from "../social/RoomIcon";
export function GameButton({className="",...props}:ComponentProps<"button">){return <button type="button" {...props} className={`${styles.button} ${className}`}/>;}
export function GameIconButton({label,children,...props}:Omit<ComponentProps<"button">,"aria-label"|"title">&{label:string;children:ReactNode}){return <GameButton {...props} aria-label={label} title={label}>{children}</GameButton>;}
export function GameDialog({className="",...props}:ComponentProps<typeof RoomDialog>){return <RoomDialog {...props} className={`${styles.dialog} ${className}`}/>;}
export function GameMenu({items,actions}:{items:readonly {id:string;label:string;content:ReactNode;icon?:string}[];actions?:ReactNode}){
  const [open,setOpen]=useState<string|null>(null),ref=useRef<HTMLElement>(null);
  useEffect(()=>{if(!open)return;const outside=(e:PointerEvent)=>{if(e.target instanceof Node&&!ref.current?.contains(e.target))setOpen(null);};const escape=(e:KeyboardEvent)=>{if(e.key==="Escape")setOpen(null);};document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",escape);return()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape);};},[open]);
  return <nav ref={ref} data-game-menu="true" className={styles.menu} aria-label="Меню игры">{items.map(item=><div key={item.id} className={styles.menuItem}><GameButton aria-label={item.label} title={item.label} aria-expanded={open===item.id} onClick={()=>setOpen(old=>old===item.id?null:item.id)}>{item.icon&&<RoomIcon name={item.icon}/>} <span data-game-label="true">{item.label}</span></GameButton>{open===item.id&&<section data-game-drawer="true" className={styles.drawer} aria-label={item.label}>{item.content}</section>}</div>)}{actions}</nav>;
}

export function CycleSetting<T extends string>({label,value,options,onChange}:{label:string;value:T;options:readonly (readonly [T,string])[];onChange:(value:T)=>void}){
  const index=Math.max(0,options.findIndex(option=>option[0]===value));
  return <section className={styles.cycle}><strong>{label}</strong><div><GameButton aria-label={`${label}: предыдущий вариант`} onClick={()=>onChange(options[(index+options.length-1)%options.length][0])}>‹</GameButton><span aria-live="polite">{options[index][1]}</span><GameButton aria-label={`${label}: следующий вариант`} onClick={()=>onChange(options[(index+1)%options.length][0])}>›</GameButton></div></section>;
}
