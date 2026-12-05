import type {CSSProperties,ReactNode} from "react";
import styles from "./scene.module.css";

/** Art is selected by a trusted presenter, not an executable user manifest. */
export function SceneImage({src,style,className}:{src:string;style?:CSSProperties;className?:string}){
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" aria-hidden="true" draggable={false} decoding="async" style={style} className={className}/>;
}
/** Genuine accessible control; no decorative hover caption or native tooltip. */
export function SceneObject({id,label,active,disabled,style,className,onActivate,children}:{id:string;label:string;active?:boolean;disabled?:boolean;style?:CSSProperties;className?:string;onActivate:()=>void;children:ReactNode}){
  return <button type="button" data-prop={id} className={`${styles.object} ${className??""}`} style={style} aria-label={label} aria-pressed={active} disabled={disabled} onClick={onActivate}>{children}</button>;
}
/** The complete portrait area is independent of the control overlay height. */
export function SceneParticipant({name,visual,controls}:{name:string;visual:ReactNode;controls?:ReactNode}){
  return <div className={styles.participant} data-scene-person><div className={styles.visual} data-scene-visual>{visual}</div><div className={styles.footer} data-scene-footer><div className={styles.controls} data-scene-controls>{controls}</div><span className={styles.name} title={name}>{name}</span></div></div>;
}
