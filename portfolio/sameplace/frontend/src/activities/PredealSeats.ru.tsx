"use client";
import {useState} from "react";
import type {PredealView} from "./predeal-model";
import {GameButton} from "./GameChrome.ru";
export function PredealSeats({view,people,self,organizer,disabled,send}:{view:PredealView;people:{id:string;nickname:string}[];self:string|undefined;organizer:boolean;disabled:boolean;send:(action:string,fields:object)=>void}){
  const [draft,setDraft]=useState<{base:string;ids:string[]}|null>(null);
  const base=view.order.join(":");
  const selected=draft?.base===base?draft.ids.filter(id=>people.some(p=>p.id===id)):view.order;
  const name=(id:string)=>people.find(p=>p.id===id)?.nickname??"Игрок";
  const vote=view.proposal,member=!!self&&view.order.includes(self);
  const action=(kind:string,fields:object)=>send(kind,{seat_revision:view.revision,...fields});
  return <section aria-label="Места за столом"><strong>Места за столом</strong>
    {organizer&&people.length>3&&<fieldset><legend>Выбрать троих игроков</legend>{people.map(p=><label key={p.id}><input type="checkbox" checked={selected.includes(p.id)} disabled={disabled||!!vote||(!selected.includes(p.id)&&selected.length>=3)} onChange={e=>setDraft({base,ids:e.target.checked?[...selected,p.id]:selected.filter(id=>id!==p.id)})}/>{p.nickname}</label>)}<GameButton disabled={disabled||!!vote||selected.length!==3||selected.every(id=>view.order.includes(id))} onClick={()=>action("seat_roster",{seat_roster:selected})}>Утвердить состав</GameButton></fieldset>}
    {view.order.length===3&&<ol>{view.order.map((id,i)=><li key={id}>{name(id)}{i===view.dealer?" · Раздающий":""}{member&&id!==self&&!vote&&<GameButton disabled={disabled} onClick={()=>action("seat_swap_offer",{seat_target:id})}>Поменяться</GameButton>}</li>)}</ol>}
    {vote&&<div role="status"><p>{name(vote.actor)} предлагает поменяться местами с {name(vote.target)}.</p><p>Согласны: {vote.approved.map(name).join(", ")} ({vote.approved.length}/3)</p>{member&&self&&!vote.approved.includes(self)&&<><GameButton disabled={disabled} onClick={()=>action("seat_swap_vote",{accept:true})}>Согласен</GameButton><GameButton disabled={disabled} onClick={()=>action("seat_swap_vote",{accept:false})}>Отказать</GameButton></>}{self===vote.actor&&<GameButton disabled={disabled} onClick={()=>action("seat_swap_vote",{accept:false})}>Отозвать предложение</GameButton>}</div>}
  </section>;
}
