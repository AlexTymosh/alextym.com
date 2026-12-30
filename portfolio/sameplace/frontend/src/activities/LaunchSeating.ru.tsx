"use client";
import {useState} from "react";
import type {PredealView} from "./predeal-model";
import {RoomIcon} from "../social/RoomIcon";
import styles from "./launch-overlay.module.css";

/** The server is the only authority for seat order and unanimous approval. */
export function LaunchSeating({view,people,self,disabled,send,allowSwap=true}:{allowSwap?:boolean;view:PredealView;people:{id:string;nickname:string}[];self?:string;disabled:boolean;send:(action:string,fields:object)=>void}){
  const [target,setTarget]=useState("");
  const name=(id:string)=>people.find(p=>p.id===id)?.nickname??"Игрок";
  const member=!!self&&view.order.includes(self),vote=view.proposal;
  const choices=view.order.filter(id=>id!==self),selected=choices.includes(target)?target:"";
  const action=(kind:string,fields:object)=>send(kind,{seat_revision:view.revision,...fields});
  if(!view.order.length)return null;
  return <section className={styles.seating} aria-label="Места за столом">
    <ol>{view.order.map(id=><li key={id}>{name(id)}{id===self?" · Ты":""}</li>)}</ol>
    {allowSwap&&member&&!vote&&choices.length>0&&<div className={styles.inline}><select aria-label="Поменяться местами с" value={selected} onChange={e=>setTarget(e.target.value)}><option value="">Поменяться местами с…</option>{choices.map(id=><option key={id} value={id}>{name(id)}</option>)}</select><button type="button" disabled={disabled||!selected} onClick={()=>action("seat_swap_offer",{seat_target:selected})}><RoomIcon name="participants"/> Предложить</button></div>}
    {vote&&<div role="status"><p>{name(vote.actor)} предлагает поменяться с {name(vote.target)} · {vote.approved.length}/{view.order.length}</p>{member&&self&&!vote.approved.includes(self)&&<div className={styles.inline}><button type="button" disabled={disabled} onClick={()=>action("seat_swap_vote",{accept:true})}>Согласен</button><button type="button" disabled={disabled} onClick={()=>action("seat_swap_vote",{accept:false})}>Не согласен</button></div>}{self===vote.actor&&<button type="button" disabled={disabled} onClick={()=>action("seat_swap_vote",{accept:false})}>Отозвать предложение</button>}</div>}
  </section>;
}
