export type PredealView={revision:number;order:string[];dealer:number;proposal:{actor:string;target:string;approved:string[]}|null};
const id=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
export function validPredeal(value:unknown,members:string[]):value is PredealView {
  if(!value||typeof value!=="object")return false;
  const v=value as PredealView;
  if(!Number.isSafeInteger(v.revision)||v.revision<0||!Array.isArray(v.order)||![0,3].includes(v.order.length)||!v.order.every(x=>id(x)&&members.includes(x))||new Set(v.order).size!==v.order.length||![0,1,2].includes(v.dealer))return false;
  const p=v.proposal;
  return p===null||!!p&&v.order.length===3&&id(p.actor)&&id(p.target)&&p.actor!==p.target&&v.order.includes(p.actor)&&v.order.includes(p.target)&&Array.isArray(p.approved)&&p.approved.length>=1&&p.approved.length<3&&p.approved.every(x=>v.order.includes(x))&&new Set(p.approved).size===p.approved.length&&p.approved.includes(p.actor);
}
