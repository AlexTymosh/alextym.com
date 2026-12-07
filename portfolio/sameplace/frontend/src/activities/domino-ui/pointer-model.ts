/** Local pointer gesture: only a primary pointer, explicit travel threshold, same revision. */
export type PointerStart={pointer:number;x:number;y:number;revision:number};
export function moved(start:PointerStart,x:number,y:number):boolean{return Math.hypot(x-start.x,y-start.y)>=6;}
export function sameGesture(start:PointerStart,pointer:number,revision:number,safe:boolean):boolean{return safe&&start.pointer===pointer&&start.revision===revision;}
