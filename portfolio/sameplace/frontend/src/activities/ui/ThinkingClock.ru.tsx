"use client";
import {useEffect,useState} from "react";
const format=(seconds:number)=>`${String(Math.floor(seconds/60)).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;
/** Display-only; the host, never the browser, posts penalties. Key on the authoritative clock snapshot. */
export function ThinkingClock({since,serverNow,remaining,paused=false,charged=0}:{since?:number;serverNow?:number;remaining?:number;paused?:boolean;charged?:number}){
  const [anchor]=useState(()=>({local:performance.now(),server:serverNow??Date.now()}));
  const [elapsed,setElapsed]=useState(0);
  useEffect(()=>{if(paused)return;const id=setInterval(()=>setElapsed(Math.max(0,performance.now()-anchor.local)),500);return()=>clearInterval(id);},[paused,anchor]);
  const thinking=Math.max(0,Math.floor((anchor.server+(paused?0:elapsed)-(since??anchor.server))/1000));
  const left=remaining===undefined?undefined:Math.max(0,Math.ceil((remaining-(paused?0:elapsed))/1000));
  return <span data-thinking-clock="true" aria-live="off">{paused?"Пауза":`Ждём… ${format(thinking)}`}{left!==undefined&&<><br/>{`Штраф через ${format(left)}${charged?` · +${charged}`:""}`}</>}</span>;
}
