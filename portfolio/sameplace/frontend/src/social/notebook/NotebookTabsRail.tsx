"use client";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {t} from "../helpers";
import {contactName,type IndexedContact} from "./contact-order";
import styles from "../company.module.css";
function horizontal(node:HTMLElement){return getComputedStyle(node).flexDirection==="row";}
function readEdges(node:HTMLElement){const row=horizontal(node),position=row?node.scrollLeft:node.scrollTop,limit=row?node.scrollWidth-node.clientWidth:node.scrollHeight-node.clientHeight;return {before:position>1,after:position<limit-1};}
export function NotebookTabsRail<T extends IndexedContact>({contacts,active,onSelect,portrait}:{contacts:readonly T[];active:string|null;onSelect:(id:string)=>void;portrait:(person:T)=>ReactNode}){
 const rail=useRef<HTMLDivElement>(null);
 const [edges,setEdges]=useState({before:false,after:false});
 useEffect(()=>{
  const node=rail.current;if(!node)return;
  const update=()=>{const next=readEdges(node);setEdges(old=>old.before===next.before&&old.after===next.after?old:next);};const observer=new ResizeObserver(update);observer.observe(node);for(const child of Array.from(node.children))observer.observe(child);
  node.addEventListener("scroll",update,{passive:true});const frame=requestAnimationFrame(update);
  return()=>{observer.disconnect();node.removeEventListener("scroll",update);cancelAnimationFrame(frame);};
 },[contacts.length]);
 useEffect(()=>{
  const node=rail.current;if(!node)return;
  const frame=requestAnimationFrame(()=>{
   const button=node.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
   if(button){const a=button.getBoundingClientRect(),b=node.getBoundingClientRect(),row=horizontal(node);if(row){if(a.left<b.left)node.scrollLeft+=button.offsetLeft-node.scrollLeft;else if(a.right>b.right)node.scrollLeft+=button.offsetLeft+button.offsetWidth-node.scrollLeft-node.clientWidth;}else{if(a.top<b.top)node.scrollTop+=button.offsetTop-node.scrollTop;else if(a.bottom>b.bottom)node.scrollTop+=button.offsetTop+button.offsetHeight-node.scrollTop-node.clientHeight;}}
   const next=readEdges(node);setEdges(old=>old.before===next.before&&old.after===next.after?old:next);
  });return()=>cancelAnimationFrame(frame);
 },[active,contacts.length]);
 function move(direction:number){const node=rail.current;if(!node)return;const row=horizontal(node),delta=direction*Math.max(48,Math.floor((row?node.clientWidth:node.clientHeight)*.75));node.scrollBy(row?{left:delta,behavior:"auto"}:{top:delta,behavior:"auto"});}
 return <div className={styles.contactStrip} data-overflow={edges.before||edges.after} aria-label={t("company.notebook_tabs")}>
  <button type="button" className={styles.tabArrow} aria-label={t("company.tabs_previous")} disabled={!edges.before} onClick={()=>move(-1)}><span aria-hidden="true">↑</span></button>
  <div className={styles.tabViewport} ref={rail}>
   {contacts.map((person,i)=><button type="button" className={styles.notebookTab} key={person.public_id} aria-pressed={person.public_id===active} aria-label={contactName(person)} title={contactName(person)} style={{zIndex:contacts.length-i}} onClick={()=>onSelect(person.public_id)}>{portrait(person)}<span className={styles.tabName}>{contactName(person)}</span></button>)}
  </div>
  <button type="button" className={styles.tabArrow} aria-label={t("company.tabs_next")} disabled={!edges.after} onClick={()=>move(1)}><span aria-hidden="true">↓</span></button>
 </div>;
}
