import {buildingUnits,depthOrder,lotFaces,type CameraMode,type Lot,type Point} from "./camera-model";
import styles from "./oligarch.module.css";

// Original schematic miniature: no geospatial claim, external media or brand imagery.
const residences:readonly Lot[] = [
  {id:"r1",x:7,y:13,width:7,depth:10,height:2.8,kind:"house"},
  {id:"r2",x:18,y:13,width:7,depth:10,height:4,kind:"house"},
  {id:"r3",x:7,y:29,width:7,depth:10,height:3.2,kind:"house"},
  {id:"r4",x:18,y:29,width:7,depth:10,height:2,kind:"house"},
  {id:"r5",x:7,y:66,width:9,depth:10,height:3,kind:"house"},
  {id:"r6",x:19,y:66,width:6,depth:10,height:2,kind:"house"},
  {id:"r7",x:7,y:80,width:10,depth:9,height:2.2,kind:"house"},
  {id:"r8",x:20,y:80,width:6,depth:9,height:3.5,kind:"house"},
  {id:"c1",x:74,y:60,width:12,depth:9,height:4,kind:"civic"},
  {id:"c2",x:77,y:77,width:13,depth:10,height:3,kind:"civic"},
];
const industrial:readonly Lot[] = [
  {id:"i1",x:74,y:14,width:17,depth:8,height:3,kind:"industry"},
  {id:"i2",x:72,y:29,width:10,depth:10,height:4.6,kind:"industry"},
  {id:"i3",x:86,y:30,width:7,depth:9,height:2.7,kind:"industry"},
];
const trees = [[5,10],[16,10],[28,10],[5,44],[14,44],[25,44],[5,61],[16,61],[28,63],[31,75],[31,85],[9,94],[21,94],[68,53],[88,53],[94,65],[70,72],[94,92],[67,94],[84,94]];
const colors={house:["#ddd0a7","#8e8872","#b4a488"],industry:["#bcc2b9","#66756f","#869087"],civic:["#e2bf91","#926f55","#bc9471"]};
const points=(vertices:Point[])=>vertices.map(p=>`${p.x},${p.y}`).join(" ");

export function OligarchDiorama({mode,city}:{mode:CameraMode;city:boolean}){
  const lots=depthOrder(city?[...residences,...industrial]:residences);
  return <svg className={styles.diorama} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
    <rect width="100" height="100" fill="#a5b68d"/>
    <path d="M32 -5 C30 14 43 26 35 42 C27 61 39 80 35 105 L66 105 C60 83 73 64 65 45 C59 31 75 15 66 -5 Z" fill="#4d8295" stroke="#8ba7a1" strokeWidth="1.4"/>
    <path d="M45 29 C55 22 62 38 58 50 C54 67 57 80 48 85 C42 79 39 67 42 55 C46 44 40 36 45 29Z" fill="#698958" stroke="#496e4e" strokeWidth=".7"/>
    <path d="M49 34 Q47 54 50 76" fill="none" stroke="#a0b285" strokeWidth="1.2" strokeDasharray="1.5 1"/>
    <g fill="none" stroke="#778379" strokeWidth="3.1"><path d="M3 25 H29 M3 49 H33 M3 77 H31 M15 5 V94 M30 5 V94"/><path d="M68 25 H97 M69 49 H97 M70 73 H97 M72 5 V96 M94 5 V96"/></g>
    <g fill="none" stroke="#d3c9a3" strokeWidth=".45" strokeDasharray="1.5 1"><path d="M3 25 H29 M3 49 H33 M3 77 H31 M15 5 V94 M30 5 V94 M68 25 H97 M69 49 H97 M70 73 H97 M72 5 V96 M94 5 V96"/></g>
    <g strokeLinecap="square"><path d="M28 17 L69 12" stroke="#676f66" strokeWidth="4.5"/><path d="M28 16.5 L69 11.5" stroke="#c7c7ac" strokeWidth="2.7"/><path d="M31 57 L71 50 M31 60 L71 53" stroke="#546564" strokeWidth="2.8"/><path d="M31 57 L71 50 M31 60 L71 53" stroke="#cfbb94" strokeWidth="1.6"/></g>
    {city&&<g stroke="#686d65" strokeWidth=".6" fill="#d7d0b0"><rect x="43" y="11" width="3" height="7"/><rect x="49" y="10" width="3" height="7"/><rect x="55" y="9" width="3" height="7"/><rect x="61" y="8" width="3" height="7"/></g>}
    {trees.map(([x,y])=><g key={`${x}:${y}`}><ellipse cx={x-.7} cy={y+.7} rx="1.6" ry="1.3" fill="#43583f" opacity=".3"/><circle cx={x} cy={y} r="1.45" fill="#547c50"/><circle cx={x+.4} cy={y-.4} r=".8" fill="#78995f"/></g>)}
    {lots.map(lot=>{const faces=lotFaces(lot,mode),[roof,west,south]=colors[lot.kind];return <g key={lot.id} stroke="#5f6659" strokeWidth=".25" strokeLinejoin="round"><polygon points={points(faces.ground.map(p=>({x:p.x-.8,y:p.y+1.1})))} fill="#344238" opacity=".25" stroke="none"/>{mode==="isometric"&&<><polygon points={points(faces.west)} fill={west}/><polygon points={points(faces.south)} fill={south}/></>}<polygon points={points(faces.roof)} fill={roof}/><path d={`M${faces.roof[0].x+1} ${faces.roof[0].y+1} H${faces.roof[1].x-1}`} stroke="#f5ebcf" strokeWidth=".45"/></g>;})}
  </svg>;
}

/** Exact level indicator: four ordinary units or one final development, never both. */
export function BuildingLevel({level}:{level:number}){
  const units=buildingUnits(level);if(!units)return null;
  return <svg className={styles.buildingLevel} viewBox="0 0 52 16" aria-hidden="true" focusable="false" data-building-level={level}>
    {units.final?<g stroke="#715943" strokeWidth=".7"><path d="M10 14V5L18 1H37L43 5V14Z" fill="#c39757"/><path d="M10 5H43L37 1H18Z" fill="#f0d59b"/><path d="M16 8H37M16 11H37" stroke="#78684d" strokeWidth="1.4"/></g>:units.ordinary?Array.from({length:units.ordinary},(_,i)=><g key={i} transform={`translate(${3+12*i} 0)`} stroke="#547052" strokeWidth=".7"><path d="M0 14V6L5 2L10 6V14Z" fill="#93aa79"/><path d="M0 6L5 2L10 6Z" fill="#e1d6ad"/><path d="M4 9H6V14H4Z" fill="#546957"/></g>):<path d="M4 12H48V4H4Z" fill="none" stroke="#968c70" strokeDasharray="2 2"/>}
  </svg>;
}
