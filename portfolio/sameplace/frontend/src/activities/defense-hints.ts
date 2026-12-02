import type {Card,RoomView} from "./preferans-ui/game-model.ru";
export type HintMark={owner:number;card:Card};
export type HintProjection={activity_id:string;runtime_revision:number;revision:number;cards:HintMark[];raised:HintMark[]};
export const hintKey=(owner:number,c:Card)=>`${owner}:${c.suit}:${c.rank}`;
export function validHints(value:unknown):value is HintProjection {
  if(!value||typeof value!=="object")return false;
  const v=value as HintProjection;
  const valid=(x:unknown):x is HintMark=>{if(!x||typeof x!=="object")return false;const m=x as HintMark;return [0,1,2].includes(m.owner)&&!!m.card&&["S","C","D","H"].includes(m.card.suit)&&Number.isInteger(m.card.rank)&&m.card.rank>=7&&m.card.rank<=14;};
  if(typeof v.activity_id!=="string"||!/^[a-f0-9]{32}$/.test(v.activity_id)||!Number.isSafeInteger(v.runtime_revision)||v.runtime_revision<0||!Number.isSafeInteger(v.revision)||v.revision<0||!Array.isArray(v.cards)||!Array.isArray(v.raised)||v.cards.length>20||v.raised.length>20||!v.cards.every(valid)||!v.raised.every(valid))return false;
  const keys=new Set(v.cards.map(m=>hintKey(m.owner,m.card)));
  return keys.size===v.cards.length&&v.raised.every(m=>keys.has(hintKey(m.owner,m.card)));
}
export function canRaiseOwn(v:RoomView,owner:number,card:Card):boolean {
  return v.status==="playing"&&v.my_seat!==null&&v.my_seat===owner&&v.phase!=="finished"&&v.phase!=="misere_offer"&&v.phase!=="discard"&&!v.controls?.paused&&!v.controls?.undo&&v.claim?.status!=="pending"&&v.hand?.some(c=>hintKey(owner,c)===hintKey(owner,card))===true;
}
