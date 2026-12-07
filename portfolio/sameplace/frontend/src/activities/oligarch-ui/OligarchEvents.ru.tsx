"use client";

import type {Board} from "./board-model";
import type {City} from "./city-model";
import {currentDice,currentDraw,type ScenePacket} from "./scene-model";
import {useOligarchI18n} from "./OligarchPreferences";
import styles from "./oligarch.module.css";

const sides=["⚀","⚁","⚂","⚃","⚄","⚅"];
export function OligarchEvents({board,city,activityId,revision,events,lastRoll}:{board:Board;city:City|null;activityId:string;revision:number;events:readonly ScenePacket[];lastRoll:unknown}){
  const {locale,tr}=useOligarchI18n();
  const diceLabels={order_roll:tr("order"),rolled:tr("roll"),jail_roll:tr("jail_roll"),utility_roll:tr("utility_roll")};
  const frame={activityId,revision,board},dice=currentDice(frame,events),draw=currentDraw(frame,events);
  const values=dice?.values??(Array.isArray(lastRoll)&&lastRoll.length===2&&lastRoll.every(v=>Number.isInteger(v)&&v>=1&&v<=6)?lastRoll as [number,number]:null);
  const playerName=(seat:string)=>`${tr("player") + " "}${board.players.findIndex(p=>p.seat===seat)+1}`;
  const label=draw?city?.cards.find(c=>c.id===draw.card)?.labels[locale]:undefined;
  return <div className={styles.eventStrip}>
    {values&&<div className={styles.dicePanel} data-scene-anchor="oligarch.dice" aria-label={`${dice?diceLabels[dice.kind]:tr("last_roll")}: ${values[0]}${" " + tr("and") + " "}${values[1]}`}>
      <div className={styles.diceFaces} aria-hidden="true">{values.map((value,i)=><span key={i}>{sides[value-1]}</span>)}</div>
      <span>{dice?`${playerName(dice.seat)} · ${diceLabels[dice.kind]}`:tr("last_roll")} · {values[0]} + {values[1]}</span>
    </div>}
    {draw&&<div className={styles.eventCard} data-scene-anchor="oligarch.card"><strong>{playerName(draw.seat)}{" " + tr("event_card")}</strong><span>{label??`${tr("card") + " "}${draw.card}`}</span>{draw.guest&&<small>{tr("guest") + " "}{playerName(draw.guest)}</small>}</div>}
  </div>;
}
