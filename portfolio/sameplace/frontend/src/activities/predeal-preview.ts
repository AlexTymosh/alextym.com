/** A transposition reverses the opponents as seen from each player's own seat. */
export function seatSwapPreview(order:readonly string[],actor:string|undefined,target?:string){
  if(order.length!==3||new Set(order).size!==3||actor===undefined)return null;
  const a=order.indexOf(actor);if(a<0)return null;
  const selected=target??order[(a+1)%3],b=order.indexOf(selected);
  if(b<0||a===b)return null;
  const result=[...order];[result[a],result[b]]=[result[b],result[a]];
  return {target:selected,order:result};
}
export function validPool(value:string):number|null {
  if(!/^\d{1,2}$/.test(value))return null;
  const n=Number(value);return n>=2&&n<=40&&n%2===0?n:null;
}
