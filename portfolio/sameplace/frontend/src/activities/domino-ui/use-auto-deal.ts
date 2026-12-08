"use client";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {dealSeconds} from "./scene-layout";

/** One local clock per round. Other players' revisions never restart it.
 * A current authorized projection is still required to dispatch a batch. */
export function useAutoDeal(scope:string|null,manual:boolean,eligible:boolean,revision:number,onTake:()=>void):number{
  const [display,setDisplay]=useState<{scope:string;seconds:number}|null>(null);
  const latest=useRef({scope,manual,eligible,revision,onTake});
  useLayoutEffect(()=>{latest.current={scope,manual,eligible,revision,onTake};},[scope,manual,eligible,revision,onTake]);
  useEffect(()=>{
    if(!scope||manual)return;
    const deadline=Date.now()+7000;
    let sent:number|null=null;
    const tick=()=>{
      const value=latest.current;
      if(value.scope!==scope||value.manual)return;
      const seconds=dealSeconds(deadline,Date.now());
      setDisplay(old=>old?.scope===scope&&old.seconds===seconds?old:{scope,seconds});
      if(seconds===0&&value.eligible&&document.visibilityState!=="hidden"&&sent!==value.revision){sent=value.revision;value.onTake();}
    };
    const timer=window.setInterval(tick,200);
    return()=>window.clearInterval(timer);
  },[scope,manual]);
  return display?.scope===scope?display.seconds:7;
}
