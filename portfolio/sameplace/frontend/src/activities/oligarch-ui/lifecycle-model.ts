/** Retirement is projected by the server, never inferred from an absent participant. */
import {object} from "./board-model";

function seatIds(value:unknown):string[]|undefined {
  if(!Array.isArray(value)||value.length>6)return undefined;
  const result:string[]=[];
  for(const item of value){
    const seat=object(item)?.seat_id;
    if(typeof seat!=="string"||!seat||result.includes(seat))return undefined;
    result.push(seat);
  }
  return result;
}
export function oligarchActiveSeats(view:unknown,session:unknown):readonly string[]|undefined {
  const v=object(view),s=object(session),vm=object(v?.module),sm=object(s?.module);
  if(!v||!s||!vm||!sm||vm.module_id!=="oligarch"||vm.module_version!=="0.1.0"||vm.contract_version!==1||vm.state_schema_version!==1||vm.rules_schema_version!==1||
    !["module_id","module_version","contract_version","state_schema_version","rules_schema_version"].every(k=>vm[k]===sm[k])||
    typeof s.activity_id!=="string"||!s.activity_id||v.activity_id!==s.activity_id||!Number.isSafeInteger(s.revision)||v.revision!==s.revision||v.lifecycle!==s.lifecycle||
    !["running","paused","final_review","completed"].includes(String(s.lifecycle)))return undefined;
  const roster=seatIds(s.seats),projected=seatIds(v.seats),data=object(v.view);
  if(!roster||roster.length<2||!projected||projected.length!==roster.length||!roster.every(x=>projected.includes(x)))return undefined;
  const a=data?.active,r=data?.retired;
  if(!Array.isArray(a)||!Array.isArray(r)||a.length+r.length!==roster.length)return undefined;
  const all=[...a,...r];
  if(!all.every(x=>typeof x==="string"&&roster.includes(x))||new Set(all).size!==roster.length)return undefined;
  return a as string[];
}
