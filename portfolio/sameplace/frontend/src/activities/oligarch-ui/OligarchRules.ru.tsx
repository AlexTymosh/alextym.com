"use client";

import type {JsonValue} from "../wire.generated";
import {defaultConfig,EXPRESS_DEFAULT_MS,readConfig,readDraft,validRules,type OligarchConfig} from "./rules-model";
import {EDITIONS,findEdition} from "./edition-catalog";

const money=(base:number,multiplier:number,currency:string)=>`${new Intl.NumberFormat("ru-RU").format(base*multiplier)} ${currency==="UAH"?"₴":currency}`;
export function validateOligarchRules(config:Record<string,JsonValue>,count:number):string|null {
  return validRules(config,count)?null:"Проверь редакцию, число игроков, денежный коэффициент и длительность таймеров.";
}
function NumberField({label,value,min,max,step=1,change}:{label:string;value:number;min:number;max:number;step?:number;change:(v:number)=>void}){
  return <label>{label}<input type="number" min={min} max={max} step={step} value={value} onChange={e=>change(e.target.value===""?0:Number(e.target.value))}/></label>;
}
function FixedRules(){return <p>Два кубика, обязательный аукцион при отказе от покупки, автоматическая рента, равномерное строительство, залог после продажи улучшений группы. При банкротстве место выбывает; обмен имуществом и деньгами требует согласия обеих сторон.</p>;}
function Summary({config}:{config:OligarchConfig}){
  const entry=findEdition(config.edition_id,config.edition_version,config.edition_digest);
  if(!entry)return <p role="alert">Редакция недоступна.</p>;
  return <><p><strong>{entry.city.titles.ru}</strong> · редакция {config.edition_version} (черновик для закрытой приёмки)</p><dl>
    <dt>Режим</dt><dd>{config.express_ms===null?"Классический: до последнего платёжеспособного игрока":`Экспресс: ${config.express_ms/1000} с активного времени; завершение текущего хода и сравнение чистых активов`}</dd>
    <dt>Денежный коэффициент</dt><dd>×{config.multiplier}</dd>
    <dt>Стартовый капитал</dt><dd>{money(entry.initial_cash,config.multiplier,entry.currency)}</dd>
    <dt>Доход за круг</dt><dd>{money(entry.salary,config.multiplier,entry.currency)}</dd>
    <dt>Освобождение из тюрьмы</dt><dd>{money(entry.jail_fee,config.multiplier,entry.currency)}</dd>
    <dt>Аукцион</dt><dd>{config.auction_ms/1000} с от последней принятой ставки; шаг {money(1,config.multiplier,entry.currency)}</dd>
    <dt>Удвоение ренты незаложенного участка полной группы при залоге другого участка</dt><dd>{config.full_group_with_mortgage?"Да":"Нет"}</dd>
    <dt>Заложенный транспорт/коммунальный объект учитывается в количестве объектов владельца</dt><dd>{config.count_mortgaged_network?"Да":"Нет"}</dd>
    </dl><FixedRules/><details><summary>Точный идентификатор редакции</summary><p><code>{config.edition_id}:{config.edition_version}</code></p><p style={{overflowWrap:"anywhere"}}><code>{config.edition_digest}</code></p></details></>;
}
export function OligarchRules({raw,onChange,count}:{raw:string;onChange:(value:string)=>void;count:number}){
  const c=readDraft(raw),valid=!!c&&validRules(c,count);
  const reset=()=>onChange(JSON.stringify(defaultConfig(),null,2));
  const update=(patch:Partial<OligarchConfig>)=>{if(c)onChange(JSON.stringify({...c,...patch},null,2));};
  return <section><p>«Олигарх» · 2–6 участников · проверяемые версии редакций.</p>
    <button type="button" onClick={reset}>{c?"Восстановить стандартные правила":"Применить стандартные правила"}</button>
    {!c?<p role="status">Примени стандартные правила, чтобы заполнить точную конфигурацию. Неизвестные или повреждённые сохранённые правила не заменяются автоматически.</p>:<fieldset><legend>Правила партии</legend>
      <label>Редакция<select value={c.edition_digest} onChange={e=>{const entry=EDITIONS.find(v=>v.city.economic_digest===e.target.value);if(entry)update({edition_id:entry.city.edition_id,edition_version:entry.city.edition_version,edition_digest:entry.city.economic_digest});}}>{EDITIONS.map(entry=><option key={entry.city.economic_digest} value={entry.city.economic_digest}>{entry.city.titles.ru} · v{entry.city.edition_version}</option>)}</select></label>
      <label>Режим<select value={c.express_ms===null?"classic":"express"} onChange={e=>update({express_ms:e.target.value==="classic"?null:EXPRESS_DEFAULT_MS})}><option value="classic">Классический</option><option value="express">Экспресс (30 минут по умолчанию)</option></select></label>
      {c.express_ms!==null&&<NumberField label="Активное время экспресс-партии (секунды)" value={c.express_ms/1000} min={1} max={86400} step={0.001} change={v=>update({express_ms:Math.round(v*1000)})}/>}
      <NumberField label="Денежный коэффициент" value={c.multiplier} min={1} max={1000} change={v=>update({multiplier:v})}/>
      <NumberField label="Окно аукциона (секунды)" value={c.auction_ms/1000} min={1} max={120} step={0.001} change={v=>update({auction_ms:Math.round(v*1000)})}/>
      <label><input type="checkbox" checked={c.full_group_with_mortgage} onChange={e=>update({full_group_with_mortgage:e.target.checked})}/>Сохранять удвоение ренты полной группы для незаложенного участка при залоге другого</label>
      <label><input type="checkbox" checked={c.count_mortgaged_network} onChange={e=>update({count_mortgaged_network:e.target.checked})}/>Учитывать заложенный транспорт/коммунальные объекты в числе принадлежащих объектов</label>
      {valid?<Summary config={c}/>:<p role="alert">Параметры вне допустимых границ. Исправь их перед подтверждением.</p>}
    </fieldset>}
  </section>;
}
export function OligarchRulesReview({config,expanded=false}:{config:Record<string,JsonValue>;expanded?:boolean}){
  const c=readConfig(config);
  return <details open={expanded||undefined}><summary>Правила «Олигарха»</summary>{c&&validRules(c,2)?<Summary config={c}/>:<p role="alert">Эта конфигурация или версия редакции не поддерживается.</p>}</details>;
}
