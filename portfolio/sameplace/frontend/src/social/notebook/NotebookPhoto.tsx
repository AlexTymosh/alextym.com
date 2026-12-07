import type {CSSProperties,ReactNode} from "react";
import {photoLayout} from "./photo-layout";
import styles from "../company.module.css";

export function NotebookPhoto({id,caption,children}:{id:string;caption:string;children:ReactNode}){
  const layout=photoLayout(id);
  const clipSetback=Math.abs(Math.sin(layout.angle*Math.PI/180))*(layout.angle<0?1-layout.clip/100:layout.clip/100)*layout.scale*90;
  const style={"--photo-angle":`${layout.angle}deg`,"--photo-scale":layout.scale,"--photo-x":`${layout.x}%`,"--photo-y":`${layout.y}%`,"--clip-x":`${layout.clip}%`,"--clip-setback":`${clipSetback}%`,"--photo-frame":`${layout.frame}px`} as CSSProperties;
  return <figure className={styles.polaroid} style={style} data-mount={layout.mount}>
    <div className={styles.print}>{children}</div>
    <figcaption>{caption}</figcaption>
    <span className={styles.mount} aria-hidden="true"/>
  </figure>;
}
