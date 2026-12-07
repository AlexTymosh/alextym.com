/** Presentation-only geometry. Never use these positions as server seat identities. */
export function opponentPositions(count:number):readonly string[]{
  switch(count){
    case 1:return ["opposite"];
    case 2:return ["leftTop","rightTop"];
    case 3:return ["leftTop","opposite","rightTop"];
    case 4:return ["leftBottom","leftTop","rightTop","rightBottom"];
    case 5:return ["leftBottom","leftTop","opposite","rightTop","rightBottom"];
    default:return ["leftBottom","leftTop","opposite","topRight","rightTop","rightBottom"];
  }
}
export function activityScale(value:number|undefined):number{
  return typeof value==="number"&&Number.isFinite(value)?Math.max(70,Math.min(160,value)):100;
}
export function insideRect(x:number,y:number,rect:{left:number;right:number;top:number;bottom:number}|undefined):boolean{
  return !!rect&&x>=rect.left&&x<=rect.right&&y>=rect.top&&y<=rect.bottom;
}
export function pickPayload(action:string,slots:readonly string[],available:readonly string[],limit:number):{slots:string[]}|{slot:string}|null{
  if(!slots.length||new Set(slots).size!==slots.length||slots.some(slot=>!available.includes(slot)))return null;
  if(action==="deal_pick")return slots.length<=limit?{slots:[...slots]}:null;
  return (action==="draw"||action==="opening_draw")&&slots.length===1?{slot:slots[0]}:null;
}
