"use client";
import {DIFFICULTIES,defaults,maxBots,parseRules,readRules,type CaptainsRules,type Difficulty} from "./rules-model";
import type {JsonValue} from "../wire.generated";
import {CaptainsTutorial} from "./CaptainsTutorial.ru";
const labels:Record<Difficulty,string>={Easy:"Лёгкий",Normal:"Обычный",Hard:"Сложный"};
export function CaptainsRules({raw,onChange,count}:{raw:string;onChange:(value:string)=>void;count:number}){
  const rules=parseRules(raw,count);
  if(!rules)return <div><p role="alert">Проверьте настройки партии.</p><button type="button" onClick={()=>onChange(JSON.stringify(defaults()))}>Восстановить настройки по умолчанию</button></div>;
  function update(patch:Partial<CaptainsRules>){onChange(JSON.stringify({...rules,...patch}));}
  function number(value:string,min:number,max:number,apply:(n:number)=>void){if(value!==""&&Number.isInteger(Number(value))&&Number(value)>=min&&Number(value)<=max)apply(Number(value));}
  return <fieldset style={{display:"grid",gap:6}}><legend>Правила «Битвы капитанов»</legend>
    <label>Длительность (сек.) <input type="number" min={30} max={900} value={rules.duration} onChange={e=>number(e.target.value,30,900,n=>update({duration:n}))}/></label>
    <label><input type="checkbox" checked={rules.early_percent!==null} onChange={e=>update({early_percent:e.target.checked?50:null})}/> Досрочная победа по площади</label>
    {rules.early_percent!==null&&<label>Порог (%) <input type="number" min={1} max={99} value={rules.early_percent} onChange={e=>number(e.target.value,1,99,n=>update({early_percent:n}))}/></label>}
    <label>Чужая территория <select value={rules.mode} onChange={e=>update({mode:e.target.value==="guest"?"guest":"aggressive"})}><option value="aggressive">Захват разрешён</option><option value="guest">Гостевой режим</option></select></label>
    <label><input type="checkbox" checked={rules.lives!==null} onChange={e=>update({lives:e.target.checked?3:null})}/> Ограничить число жизней</label>
    {rules.lives!==null&&<label>Жизни <input type="number" min={1} max={10} value={rules.lives} onChange={e=>number(e.target.value,1,10,n=>update({lives:n}))}/></label>}
    <label>Боты <select value={rules.bots.length} onChange={e=>{const n=Number(e.target.value);update({bots:Array.from({length:n},(_,i)=>rules.bots[i]??"Normal")});}}>{Array.from({length:maxBots(count)+1},(_,i)=><option key={i} value={i}>{i}</option>)}</select></label>
    {rules.bots.map((bot,i)=><label key={i}>Бот {i+1} <select value={bot} onChange={e=>{const next=e.target.value as Difficulty;if(DIFFICULTIES.includes(next))update({bots:rules.bots.map((b,j)=>i===j?next:b)});}}>{DIFFICULTIES.map(level=><option key={level} value={level}>{labels[level]}</option>)}</select></label>)}
  </fieldset>;
}

/** Frozen rules are reviewed before the existing explicit readiness action. */
export function CaptainsRulesReview({config,expanded=false}:{config:Record<string,JsonValue>;expanded?:boolean}){
  const rules=readRules(config,1);
  if(!rules)return <p role="alert">Не удалось прочитать правила партии.</p>;
  return <><details open={expanded||undefined}><summary>Правила партии</summary>
    <dl>
      <dt>Длительность</dt><dd>{rules.duration} сек.</dd>
      <dt>Досрочная победа</dt><dd>{rules.early_percent===null?"Отключена":`Более ${rules.early_percent}% акватории`}</dd>
      <dt>Чужая территория</dt><dd>{rules.mode==="aggressive"?"Захват разрешён":"Гостевой режим"}</dd>
      <dt>Жизни</dt><dd>{rules.lives??"Без ограничений"}</dd>
      <dt>Скорость</dt><dd>{rules.speed}</dd>
      <dt>Боты</dt><dd>{rules.bots.length?rules.bots.map(bot=>labels[bot]).join(", "):"Нет"}</dd>
    </dl>
  </details><CaptainsTutorial/></>;
}
