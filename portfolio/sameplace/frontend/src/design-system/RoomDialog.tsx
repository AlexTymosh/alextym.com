"use client";
import {useEffect,useId,useRef,type ReactNode} from "react";
import styles from "./room-dialog.module.css";

type Props={title:string;icon?:ReactNode;children:ReactNode;onDismiss?:()=>void;modal?:boolean;className?:string;dismissOutside?:boolean;activityTransition?:boolean};
export function RoomDialog({title,icon,children,onDismiss,modal=true,className="",dismissOutside=false,activityTransition=false}:Props){
  const ref=useRef<HTMLDialogElement>(null),titleId=useId();
  useEffect(()=>{const node=ref.current;if(modal&&node&&!node.open)node.showModal();return()=>{if(node?.open)node.close();};},[modal]);
  const content=<>{icon&&<div className={styles.icon}>{icon}</div>}<h2 id={titleId}>{title}</h2>{children}</>;
  const classes=`${styles.card} ${className}`;
  if(!modal)return <section role="dialog" aria-labelledby={titleId} className={classes} data-activity-transition-dialog={activityTransition?"invitation":undefined}>{content}</section>;
  return <dialog ref={ref} className={classes} data-activity-transition-dialog={activityTransition?"invitation":undefined} aria-labelledby={titleId} onCancel={e=>{e.preventDefault();onDismiss?.();}} onPointerDown={e=>{if(!dismissOutside||e.target!==e.currentTarget||e.button!==0)return;const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onDismiss?.();}}>{content}</dialog>;
}
export function DialogActions({children}:{children:ReactNode}){return <div className={styles.actions}>{children}</div>;}

/** Shared activity invitation and embedded preparation frame. Permission and
 * transition callbacks remain with their existing owners. */
export function ActivityTransitionDialog({embedded=false,...props}:Props&{embedded?:boolean}){
  if(embedded)return <section role="dialog" aria-label={props.title} className={`${styles.card} ${props.className??""}`} data-activity-transition-dialog="preparation" data-launch-modern="true">{props.children}</section>;
  return <RoomDialog {...props} activityTransition/>;
}
