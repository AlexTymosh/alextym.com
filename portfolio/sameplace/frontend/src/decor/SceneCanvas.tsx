import type {PointerEvent} from "react";
import type {Scene,DecorObject} from "./types";
import {name} from "./labels";
import {DetailedBackdrop} from "../experience/DetailedBackdrop";
import styles from "./decor.module.css";

function Background({id}:{id:string}) {
  if(id==="memory_wall")return <><rect width="800" height="450" fill="#adc9d6"/><path d="M0 40Q80 20 170 44T330 30T520 45T800 29M0 180Q150 161 300 184T610 170T800 180M0 320Q150 299 300 320T620 306T800 323" fill="none" stroke="#d2e0e4" strokeWidth="3" opacity=".4"/></>;
  if(id==="bar_counter") return <DetailedBackdrop id="bar_counter"/>;
  if(["window_house","art_gallery","cars","umbrellas","gaming_club","film_strip"].includes(id)) return <DetailedBackdrop id="window_house"/>;
  if(id==="matrix") return <rect width="800" height="450" fill="#08150f"/>;
  if(id==="beach") return <><rect width="800" height="450" fill="#e8ca92"/><rect width="800" height="118" fill="#a1d2e3"/><path d="M0 119 Q120 95 210 118 T450 111 T800 121 V185 Q580 166 420 189 T0 174Z" fill="#548d78"/><path d="M0 176 Q190 190 370 174 T800 185 V258 Q590 240 380 268 T0 242Z" fill="#528da9"/><path d="M0 240 Q200 268 410 249 T800 251" stroke="#f2e3bb" strokeWidth="9" fill="none"/><path d="M550 165L590 113 632 165M620 165L660 107 700 165M550 151H700" stroke="#677a72" strokeWidth="3" fill="none"/>{[40,140,270,520,720].map(x=><path key={x} d={`M${x} 360l22 -8m-10 19l21 -4`} stroke="#bd9b62" strokeWidth="3"/>)}</>;
  if(id==="garage") return <><rect width="800" height="450" fill="#bda278"/><rect width="800" height="290" fill="#9e9275"/><rect x="185" y="48" width="430" height="231" fill="#322e2a" stroke="#555045" strokeWidth="12"/><path d="M185 48L25 99V325L185 279Z M615 48L775 99V325L615 279Z" fill="#546d65" stroke="#36423b" strokeWidth="6"/>{[0,1,2,3].map(i=><path key={i} d={`M${45+i*35} ${95-i*9}V${313-i*9}M${635+i*35} ${56+i*11}V${284+i*11}`} stroke="#7d8b7f" strokeWidth="3"/>)}<path d="M0 320H800M0 360H800M0 415H800" stroke="#8c8170" strokeWidth="3"/></>;
  if(id==="kindergarten_boat") return <><rect width="800" height="450" fill="#b5ba80"/><rect width="800" height="135" fill="#a9c7d0"/><rect x="275" y="45" width="345" height="151" fill="#e0c29a"/><path d="M250 50L447 12 650 50Z" fill="#8b5947"/>{[290,390,490,590].map(x=><rect key={x} x={x} y="65" width="15" height="130" fill="#a47f59"/>)}{[40,133,720].map(x=><g key={x}><rect x={x} y="55" width="15" height="153" fill="#785d44"/><circle cx={x+8} cy="56" r="51" fill="#688659"/></g>)}<path d="M60 258Q400 143 740 258L658 395Q400 445 142 395Z" fill="#597e8c" stroke="#384d56" strokeWidth="7"/><path d="M90 259Q400 174 710 259L639 369Q400 407 161 369Z" fill="#b7a28a" stroke="#c7c4af" strokeWidth="8"/>{[192,288,384,480,576].map(x=><circle key={x} cx={x} cy="395" r="11" fill="#374953" stroke="#d2d2bb" strokeWidth="4"/>)}<path d="M402 190V73l71 30-71 29" stroke="#784f3c" fill="#bd6552" strokeWidth="5"/></>;
  if(id==="card_club") return <><rect width="800" height="450" fill="#624b3e"/><rect width="800" height="185" fill="#294b3f"/>{[30,170,310,450,590,730].map(x=><rect key={x} x={x} y="12" width="100" height="159" fill="none" stroke="#a28157" strokeWidth="3"/>)}<path d="M0 185H800M0 195H800" stroke="#a67b4a" strokeWidth="5"/><ellipse cx="400" cy="326" rx="335" ry="115" fill="#7b3736"/></>;
  return <><rect width="800" height="450" fill="#b18c64"/><rect width="800" height="207" fill="#a9aa81"/>{[35,90,145,200,255,310,365,420,475,530,585,640,695,750].map(x=><path key={x} d={`M${x} 0V207`} stroke="#c8c3a0" strokeWidth="4"/>)}<rect x="287" y="27" width="210" height="128" fill="#789fa6" stroke="#e4dac3" strokeWidth="9"/><path d="M392 30V155M290 90H494" stroke="#e4dac3" strokeWidth="5"/><path d="M265 10Q310 93 270 174H234V10ZM514 10Q476 93 515 174H554V10Z" fill="#976e64"/><rect x="57" y="169" width="188" height="63" rx="12" fill="#78554b"/><rect x="50" y="208" width="202" height="40" rx="9" fill="#96746a"/><ellipse cx="400" cy="325" rx="320" ry="115" fill="#9a5653" stroke="#d4b788" strokeWidth="7"/></>;
}
function Surface({asset}:{asset:string}) {
  if(asset.startsWith("mat")) return <g><rect x="263" y="181" width="274" height="167" rx="4" fill={asset==="mat_blue"?"#62849b":"#c39a64"} stroke="#eee2c8" strokeWidth="4"/>{[0,1,2,3,4,5,6].map(i=><path key={i} d={`M269 ${192+i*23}H531`} stroke={asset==="mat_blue"?"#b2c8cf":"#8f5849"} strokeWidth="6"/>)}</g>;
  if(asset.startsWith("boat")) return <rect x="265" y="213" width="270" height={asset==="boat_bench"?77:126} rx="6" fill="#b98c54" stroke="#5d716e" strokeWidth="8"/>;
  if(asset==="table_round") return <ellipse cx="400" cy="260" rx="145" ry="91" fill="#986137" stroke="#4b3021" strokeWidth="9"/>;
  return <rect x="265" y="178" width="270" height="166" rx={asset==="table_felt"?22:5} fill={asset==="table_felt"?"#2d654d":"#986137"} stroke="#4b3021" strokeWidth="9"/>;
}
function ObjectShape({id}:{id:string}) {
  if(id==="speaker_s50") return <g><rect x="-21" y="-35" width="42" height="70" rx="2" fill="#704c33"/><rect x="-17" y="-31" width="34" height="62" fill="#20272a"/>{[-16,10].map((y,i)=><circle key={y} cy={y} r={i?13:8} fill="#41484a" stroke="#a0a29a" strokeWidth="2"/>)}</g>;
  if(id==="plant") return <g><path d="M-14 15H14L9 35H-9Z" fill="#a96245"/>{[-18,0,18].map(x=><ellipse key={x} cx={x} cy="-7" rx="9" ry="23" transform={`rotate(${x*2} ${x} -7)`} fill="#668950"/>)}</g>;
  if(id==="lamp") return <g><path d="M0 -15V29M-16 29H16" stroke="#71583e" strokeWidth="6"/><path d="M-16 -32H16L26 -3H-26Z" fill="#e8c17e"/></g>;
  if(id==="bag") return <g><rect x="-25" y="-14" width="50" height="36" rx="6" fill="#577564" stroke="#344d43" strokeWidth="3"/><path d="M-10 -14V-26H10V-14" fill="none" stroke="#344d43" strokeWidth="4"/></g>;
  if(id==="cushion") return <rect x="-25" y="-19" width="50" height="38" rx="9" fill="#a85648" stroke="#debb8c" strokeWidth="3"/>;
  return <g><rect x="-20" y="-31" width="40" height="20" rx="4" fill={id==="chair_metal"?"#748b86":"#936747"}/><rect x="-23" y="-5" width="46" height="34" rx="5" fill={id==="chair_metal"?"#61766e":"#ae8056"} stroke="#4d4942" strokeWidth="4"/></g>;
}
export function Stereo({skin}:{skin:string}) {
  if(skin==="vega_122s_two_tier") return <g><rect x="-54" y="-25" width="108" height="24" rx="2" fill="#24282a" stroke="#a6a39b"/><rect x="-54" y="2" width="108" height="23" rx="2" fill="#292e30" stroke="#a6a39b"/>{[-30,12].map(x=><rect key={x} x={x} y="-19" width="31" height="12" rx="2" fill="#9b9e94"/>)}{[-37,-17,4,35].map(x=><circle key={x} cx={x} cy="14" r={x===35?7:4} fill="#9c9d96"/>)}<text x="-48" y="-2" fontSize="5" fill="#eee">VEGA MP-122S</text><text x="-48" y="8" fontSize="5" fill="#eee">50U-122S</text></g>;
  return <g><rect x="-54" y="-23" width="108" height="46" rx="5" fill={skin==="mayak_233"?"#22272a":"#b2ad9c"} stroke="#494b45" strokeWidth="3"/>{[-31,31].map(x=><circle key={x} cx={x} r="17" fill="#4a5150" stroke="#8e918a" strokeWidth="2"/>)}<rect x="-13" y="-10" width="26" height="17" fill="#303838" stroke="#969f94"/><text y="18" textAnchor="middle" fill={skin==="mayak_233"?"#eee":"#252929"} fontSize="6">{skin==="mayak_233"?"MAYAK 233":"VESNA 212S-4"}</text></g>;
}
export function SceneCanvas({scene,hide=false,selected,onSelect,onDrag}:{scene:Scene;hide?:boolean;selected?:string;onSelect?:(id:string)=>void;onDrag?:(id:string,x:number,y:number)=>void}) {
  function move(event:PointerEvent<SVGGElement>,object:DecorObject) {
    if(!onDrag || !event.currentTarget.hasPointerCapture(event.pointerId))return;
    const svg=event.currentTarget.ownerSVGElement;
    const matrix=svg?.getScreenCTM();if(!svg||!matrix)return;
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    onDrag(object.id,Math.max(8,Math.min(92,Math.round(p.x/8))),Math.max(12,Math.min(88,Math.round(p.y/4.5))));
  }
  return <svg viewBox="0 0 800 450" className={styles.scene} role="img" aria-label={name(scene.background)}><Background id={scene.background}/>{scene.lighting!=="day"&&<rect width="800" height="450" fill="#211c27" opacity={scene.lighting==="dim"?.48:.20}/>}{!hide&&[...scene.objects].sort((a,b)=>a.z-b.z||a.id.localeCompare(b.id)).map(o=><g key={o.id} transform={`translate(${o.x*8} ${o.y*4.5}) rotate(${o.rotation}) scale(${o.scale/100})`} onPointerDown={onSelect?event=>{onSelect(o.id);if(onDrag)event.currentTarget.setPointerCapture(event.pointerId);}:undefined} onPointerMove={event=>move(event,o)} onPointerUp={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);}} className={onSelect?styles.draggable:undefined}><title>{name(o.asset_id)}</title>{selected===o.id&&<rect x="-38" y="-40" width="76" height="80" fill="none" stroke="#fff" strokeDasharray="5 4" strokeWidth="3"/>}<ObjectShape id={o.asset_id}/></g>)}{scene.show_surface!==false&&<Surface asset={scene.surface}/>} {scene.show_stereo!==false&&<g transform="translate(400 66)"><Stereo skin={scene.skin}/></g>}</svg>;
}
