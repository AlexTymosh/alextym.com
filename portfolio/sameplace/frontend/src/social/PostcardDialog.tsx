"use client";
import {useEffect,useRef,type ReactNode} from "react";
import {RoomIcon} from "./RoomIcon";
import styles from "./social.module.css";
export function PostcardDialog({title,children,close,variant="postcard"}:{title:string;children:ReactNode;close:()=>void;variant?:"postcard"|"envelope"|"photo"}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const node=ref.current;if(node&&!node.open)node.showModal();return()=>{if(node?.open)node.close();};},[]);
  return <dialog ref={ref} aria-label={title} className={`${styles.postcardDialog} ${variant==="envelope"?styles.envelope:variant==="photo"?styles.photoPostcard:""}`} onCancel={e=>{e.preventDefault();close();}}><header className={styles.postcardHeader}><div><small>SAME PLACE</small><h2>{title}</h2></div><span className={styles.postcardStamp} aria-hidden="true"><RoomIcon name="locations"/>SP</span></header>{children}</dialog>;
}
