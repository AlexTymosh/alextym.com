"use client";
import type { MessageKey } from "../i18n/messages";
import { t } from "../social/helpers";

type Values=Record<string,number|number[]>;
const parameters:Values={pool_target:20,regular_costs:[2,4,6,8,10],misere_cost:10,passout_costs:[1,2,3],half_vist_award:8,trick_vist_multiplier:2,consolation_multiplier:2,help_vists_per_point:10,surplus_vists_per_opponent:5,hill_vist_numerator:10,hill_vist_denominator:3};
const policy:Values={counter_seconds:180,counter_multiplier:3,undo_seconds:120};
function record(v:unknown):Record<string,unknown>{return v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};}
export function PreferansRules({raw,onChange}:{raw:string;onChange:(value:string)=>void}){
  let current:Record<string,unknown>={};try{current=record(JSON.parse(raw));}catch{/* server validates all configuration fields */}
  const values={...parameters,...record(current.parameters)}, timers={...policy,...record(current.policy)};
  function update(group:"parameters"|"policy",key:string,value:number|number[]){onChange(JSON.stringify({...current,dealer:current.dealer??2,[group]:{...record(current[group]),[key]:value}},null,2));}
  function fields(group:"parameters"|"policy",defaults:Values,values:Record<string,unknown>){return Object.entries(defaults).map(([key,fallback])=>{
    const v=values[key];const val=Array.isArray(fallback)?(Array.isArray(v)&&v.length===fallback.length?v:fallback):typeof v==="number"?v:fallback;
    return <div key={key}><label>{t(`preferans.rule_${key}` as MessageKey)} {Array.isArray(val)?val.map((n,i)=><input key={i} aria-label={`${t(`preferans.rule_${key}` as MessageKey)} ${i+1}`} type="number" min={1} max={100} value={typeof n==="number"?n:1} onChange={e=>update(group,key,val.map((old,j)=>j===i?Number(e.target.value):Number(old)))}/>):<input type="number" min={1} max={group==="policy"?600:key==="pool_target"?40:100} step={key==="pool_target"?2:1} value={val} onChange={e=>update(group,key,Number(e.target.value))}/>}</label></div>;
  });}
  return <section><label>{t("preferans.dealer")} <select value={typeof current.dealer==="number"?current.dealer:2} onChange={e=>onChange(JSON.stringify({...current,dealer:Number(e.target.value)},null,2))}>{[0,1,2].map(i=><option key={i} value={i}>{i+1}</option>)}</select></label><label>{t("preferans.rule_pool_target")} <input type="number" min={2} max={40} step={2} value={typeof values.pool_target==="number"?values.pool_target:20} onChange={e=>update("parameters","pool_target",Number(e.target.value))}/></label><details><summary>{t("preferans.advanced_rules")}</summary>{fields("parameters",Object.fromEntries(Object.entries(parameters).filter(([key])=>key!=="pool_target")),values)}{fields("policy",policy,timers)}</details></section>;
}

export function PreferansRulesReview({config}:{config:Record<string,unknown>}){
  const values={...parameters,...record(config.parameters)},timers={...policy,...record(config.policy)};
  return <dl>{[...Object.entries(values),...Object.entries(timers)].map(([key,value])=><div key={key}><dt>{t(`preferans.rule_${key}` as MessageKey)}</dt><dd>{Array.isArray(value)?value.join(" / "):String(value)}</dd></div>)}</dl>;
}
