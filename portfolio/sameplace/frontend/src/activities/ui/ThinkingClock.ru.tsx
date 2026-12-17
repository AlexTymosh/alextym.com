"use client";
import {useEffect,useId,useState} from "react";
const format=(seconds:number)=>`${String(Math.floor(seconds/60)).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;
/** Display-only; the host, never the browser, posts penalties. Key on the authoritative clock snapshot. */
export function ThinkingClock({since,serverNow,remaining,paused=false,charged=0,ring=false,showCounterHourglass=false}:{since?:number;serverNow?:number;remaining?:number;paused?:boolean;charged?:number;ring?:boolean;showCounterHourglass?:boolean}){
  const ringId=useId().replace(/[^a-zA-Z0-9_-]/g,"");
  const [anchor]=useState(()=>({local:performance.now(),server:serverNow??Date.now()}));
  const [elapsed,setElapsed]=useState(0);
  useEffect(()=>{if(paused)return;const id=setInterval(()=>setElapsed(Math.max(0,performance.now()-anchor.local)),500);return()=>clearInterval(id);},[paused,anchor]);
  const thinking=Math.max(0,Math.floor((anchor.server+(paused?0:elapsed)-(since??anchor.server))/1000));
  const left=remaining===undefined?undefined:Math.max(0,Math.ceil((remaining-(paused?0:elapsed))/1000));
  const progress=Math.min(100,thinking/180*100);
  return <>{ring&&since!==undefined&&<svg data-thinking-ring="true" viewBox="0 0 160 90" preserveAspectRatio="none" aria-hidden="true"><defs><mask id={ringId} maskUnits="userSpaceOnUse" x="0" y="0" width="160" height="90"><rect x="3" y="3" width="154" height="84" rx="6" pathLength="100" fill="none" stroke="white" strokeWidth="3" strokeDasharray={`${progress} 100`}/></mask></defs>{progress>0&&<rect x="3" y="3" width="154" height="84" rx="6" pathLength="100" fill="none" stroke="#f2ca71" strokeWidth="1.5" strokeDasharray="1.5 1.1" mask={`url(#${ringId})`}/>}</svg>}<span data-thinking-clock="true" aria-live="off">{paused?"Пауза":`Ждём… ${format(thinking)}`}{left!==undefined&&<><br/>{showCounterHourglass&&<svg data-thinking-hourglass="true" data-ticking={!paused&&left>0} width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 3h14M5 21h14M7 3v3c0 3 5 5 5 6s-5 3-5 6v3M17 3v3c0 3-5 5-5 6s5 3 5 6v3"/><path d="M9 6h6l-3 3zM9 18l3-3 3 3z" fill="currentColor" stroke="none"/></svg>}{`Штраф через ${format(left)}${charged?` · +${charged}`:""}`}</>}</span></>;
}
