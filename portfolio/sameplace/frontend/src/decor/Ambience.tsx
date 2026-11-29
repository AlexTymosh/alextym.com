import type {Scene} from "./types";
import {SceneCanvas} from "./SceneCanvas";
import styles from "./decor.module.css";
export function Ambience({scene,hide=false}:{scene:Scene;hide?:boolean}){
  if(hide)return null;
  if(["window_house","memory_wall","art_gallery","bar_counter","matrix","cars","umbrellas","gaming_club","film_strip"].includes(scene.background))return <SceneCanvas scene={scene}/>;
  if(scene.ambience===undefined||scene.ambience==="original"){
    if(scene.layout==="windows")return <svg className={styles.scene} viewBox="0 0 800 450" aria-hidden="true"><rect width="800" height="450" fill="#665e58"/>{Array.from({length:12},(_,row)=><g key={row}><path d={`M0 ${row*40}H800`} stroke="#a4978a" strokeWidth="2"/>{Array.from({length:9},(_,col)=><path key={col} d={`M${col*100+(row%2)*50} ${row*40}v40`} stroke="#a4978a" strokeWidth="2"/>)}</g>)}<path d="M0 15H800M0 435H800" stroke="#443d39" strokeWidth="20"/></svg>;
    if(scene.layout==="polaroid")return <svg className={styles.scene} viewBox="0 0 800 450" aria-hidden="true"><rect width="800" height="450" fill="#aaa9a0"/>{Array.from({length:16},(_,i)=><path key={i} d={`M${i*54} 0l-24 105 14 63-30 112 10 170`} fill="none" stroke="#777e79" strokeOpacity=".18" strokeWidth="2"/>)}</svg>;
    return <SceneCanvas scene={scene}/>;
  }
  return <svg className={styles.scene} viewBox="0 0 800 450" aria-hidden="true">
    <rect width="800" height="450" fill="#535e60"/>
    {scene.ambience==="cafe"?<><rect y="300" width="800" height="150" fill="#75675c"/>{[95,325,555].map(x=><g key={x}><rect x={x} y="32" width="150" height="210" fill="#273b45" stroke="#b0a69a" strokeWidth="8"/><path d={`M${x+75} 32v210M${x} 135h150`} stroke="#b0a69a" strokeWidth="4"/><ellipse cx={x+75} cy="325" rx="90" ry="22" fill="#897a68"/><path d={`M${x+75} 345v82`} stroke="#383b38" strokeWidth="9"/></g>)}</>:scene.ambience==="train"?<><rect x="250" y="40" width="300" height="190" rx="15" fill="#24373f" stroke="#bab5a4" strokeWidth="10"/><path d="M400 40v190M250 140h300" stroke="#bab5a4" strokeWidth="4"/><rect x="20" y="220" width="230" height="150" rx="18" fill="#6e6868"/><rect x="550" y="220" width="230" height="150" rx="18" fill="#6e6868"/><rect x="295" y="280" width="210" height="35" fill="#998776"/></>:<><rect width="800" height="180" fill="#839599"/><rect y="180" width="800" height="140" fill="#526f78"/><path d="M0 260Q200 240 400 260T800 260" stroke="#b2bfc0" fill="none" strokeWidth="4"/><rect y="325" width="800" height="125" fill="#8c8071"/>{[40,180,320,460,600,740].map(x=><path key={x} d={`M${x} 250v105`} stroke="#bdafa0" strokeWidth="7"/>)}<path d="M0 250h800" stroke="#bdafa0" strokeWidth="8"/></>}
  </svg>;
}
