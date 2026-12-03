"use client";
import {useState} from "react";
import type {PredealView} from "./predeal-model";
import {GameButton} from "./GameChrome.ru";
import styles from "./game-chrome.module.css";
import {seatSwapPreview} from "./predeal-preview";

const colors=["#467eb7","#d3a449","#a65c76"];
const places=[[50,75],[16,25],[84,25]];
function SeatingDiagram({before,after,self,dealer,name}:{before:string[];after:string[];self:string|undefined;dealer:string|undefined;name:(id:string)=>string}){
  const rotate=(order:string[])=>{const i=self?order.indexOf(self):-1;return i<0?order:[order[i],order[(i+1)%3],order[(i+2)%3]];};
  return <svg className={styles.seatingPreview} viewBox="0 0 240 110" role="img" aria-label="Расположение игроков до и после обмена местами">
    {[before,after].map((order,side)=><g key={side} transform={`translate(${side*130} 12)`}>
      <text x="50" y="0" textAnchor="middle" fill="currentColor" fontSize="10">{side?"Стало":"Было"}</text>
      <circle cx="50" cy="42" r="33" fill="#195143" stroke="#b29868" strokeWidth="4"/><circle cx="50" cy="42" r="25" fill="none" stroke="#88b6a0" strokeOpacity=".45"/>
      <g transform="rotate(-12 45 43)"><rect x="39" y="33" width="13" height="19" rx="2" fill="#fff7e7" stroke="#b5a68d" strokeWidth=".45"/><text x="45.5" y="45.5" fill="#273b35" fontSize="10" textAnchor="middle">♣</text></g><rect x="49" y="32" width="13" height="19" rx="2" fill="#fff7e7" stroke="#b5a68d" strokeWidth=".45" transform="rotate(12 55 42)"/><text x="55" y="46" fill="#b72d39" fontSize="12" textAnchor="middle" transform="rotate(12 55 42)">♥</text>
      {rotate(order).map((id,i)=>{const [x,y]=places[i];const n=before.indexOf(id);return <g key={id} transform={`translate(${x} ${y})`}><title>{name(id)}{id===self?" · Ты":""}{id===dealer?" · Первый раздающий":""}</title><rect x="-12" y="-12" width="24" height="24" rx="7" fill={colors[n]} stroke={id===self?"#fff4db":"#c8b58c"} strokeWidth={id===self?2:1}/><circle cy="-4" r="4" fill="white"/><path d="M-7 7v-2a7 7 0 0 1 14 0v2Z" fill="white"/><circle cx="10" cy="-11" r="8" fill={colors[n]} stroke="white"/><text x="10" y="-8" textAnchor="middle" fontSize="8" fill="white">{n+1}</text>{id===dealer&&<text x="-14" y="13" fill="#f5d382" fontSize="10" fontWeight="bold">С</text>}</g>;})}
    </g>)}<path d="M106 54h18m-6-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}
export function PredealSeats({view,people,self,organizer,disabled,send}:{view:PredealView;people:{id:string;nickname:string}[];self:string|undefined;organizer:boolean;disabled:boolean;send:(action:string,fields:object)=>void}){
  const [draft,setDraft]=useState<{base:string;ids:string[]}|null>(null);
  const base=view.order.join(":");
  const selected=draft?.base===base?draft.ids.filter(id=>people.some(p=>p.id===id)):view.order;
  const name=(id:string)=>people.find(p=>p.id===id)?.nickname??"Игрок";
  const vote=view.proposal,member=!!self&&view.order.includes(self);
  const action=(kind:string,fields:object)=>send(kind,{seat_revision:view.revision,...fields});
  const preview=seatSwapPreview(view.order,vote?.actor??self,vote?.target);
  return <section className={styles.predealSeats} aria-label="Места за столом">
    {organizer&&people.length>3&&<fieldset><legend>Выбрать троих игроков</legend>{people.map(p=><label key={p.id}><input type="checkbox" checked={selected.includes(p.id)} disabled={disabled||!!vote||(!selected.includes(p.id)&&selected.length>=3)} onChange={e=>setDraft({base,ids:e.target.checked?[...selected,p.id]:selected.filter(id=>id!==p.id)})}/>{p.nickname}</label>)}<GameButton disabled={disabled||!!vote||selected.length!==3||selected.every(id=>view.order.includes(id))} onClick={()=>action("seat_roster",{seat_roster:selected})}>Утвердить состав</GameButton></fieldset>}
    {preview&&<SeatingDiagram before={view.order} after={preview.order} self={self} dealer={view.order[view.dealer]} name={name}/>}
    {member&&!vote&&preview&&<GameButton disabled={disabled} onClick={()=>action("seat_swap_offer",{seat_target:preview.target})}>⇆ Предложить пересесть</GameButton>}
    {vote&&<div role="status"><p>{name(vote.actor)} предлагает пересесть · {vote.approved.length}/3</p>{member&&self&&!vote.approved.includes(self)&&<><GameButton disabled={disabled} onClick={()=>action("seat_swap_vote",{accept:true})}>Согласен</GameButton><GameButton disabled={disabled} onClick={()=>action("seat_swap_vote",{accept:false})}>Отказать</GameButton></>}{self===vote.actor&&<GameButton disabled={disabled} onClick={()=>action("seat_swap_vote",{accept:false})}>Отозвать предложение</GameButton>}</div>}
  </section>;
}
