"use client";
import {useEffect,useState} from "react";
import type {RoomControls} from "./preferans-ui/game-model.ru";
import styles from "./preferans-ui/preferans-table.module.css";

// Render the host's remaining budget; the browser never applies a penalty.
export function CounterDisplay({counter,paused,name,multiplier}:{counter:NonNullable<RoomControls["counter"]>;paused:boolean;name:(seat:number)=>string;multiplier:number}) {
  const [start]=useState(()=>performance.now());
  const [now,setNow]=useState(start);
  useEffect(()=>{if(paused)return;const timer=setInterval(()=>setNow(performance.now()),200);return()=>clearInterval(timer);},[paused]);
  const remaining=typeof counter.remaining_ms==="number"?counter.remaining_ms:0;
  const left=Math.max(0,Math.ceil((remaining-(paused?0:Math.max(0,now-start)))/1000));
  return <div className={styles.counterDisplay}><strong>{name(counter.initiator)} поставил на счётчик {name(counter.target)}</strong><span className={styles.counterDigits} aria-live="off" aria-label={`Осталось ${left} секунд`}>{String(Math.floor(left/60)).padStart(2,"0")}:{String(left%60).padStart(2,"0")}</span><small>Не успеешь - штраф {multiplier}х в гору!</small><small>{counter.penalty} в гору однократно{paused?" · пауза":""}</small></div>;
}
