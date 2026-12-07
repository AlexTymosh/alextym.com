"use client";

import type {Board} from "./board-model";
import type {City} from "./city-model";
import {currentDice,currentDraw,type ScenePacket} from "./scene-model";
import styles from "./oligarch.module.css";

const sides=["⚀","⚁","⚂","⚃","⚄","⚅"];
const diceLabels={order_roll:"Определение очереди",rolled:"Бросок кубиков",jail_roll:"Бросок в тюрьме",utility_roll:"Бросок для расчёта тарифа"};
export function OligarchEvents({board,city,activityId,revision,events,lastRoll}:{board:Board;city:City|null;activityId:string;revision:number;events:readonly ScenePacket[];lastRoll:unknown}){
  const frame={activityId,revision,board},dice=currentDice(frame,events),draw=currentDraw(frame,events);
  const values=dice?.values??(Array.isArray(lastRoll)&&lastRoll.length===2&&lastRoll.every(v=>Number.isInteger(v)&&v>=1&&v<=6)?lastRoll as [number,number]:null);
  const playerName=(seat:string)=>`Игрок ${board.players.findIndex(p=>p.seat===seat)+1}`;
  const label=draw?city?.cards.find(c=>c.id===draw.card)?.labels.ru:undefined;
  return <div className={styles.eventStrip}>
    {values&&<div className={styles.dicePanel} data-scene-anchor="oligarch.dice" aria-label={`${dice?diceLabels[dice.kind]:"Последний бросок"}: ${values[0]} и ${values[1]}`}>
      <div className={styles.diceFaces} aria-hidden="true">{values.map((value,i)=><span key={i}>{sides[value-1]}</span>)}</div>
      <span>{dice?`${playerName(dice.seat)} · ${diceLabels[dice.kind]}`:"Последний бросок"} · {values[0]} + {values[1]}</span>
    </div>}
    {draw&&<div className={styles.eventCard} data-scene-anchor="oligarch.card"><strong>{playerName(draw.seat)} · Карточка события</strong><span>{label??`Карта ${draw.card}`}</span>{draw.guest&&<small>Участник события: {playerName(draw.guest)}</small>}</div>}
  </div>;
}
