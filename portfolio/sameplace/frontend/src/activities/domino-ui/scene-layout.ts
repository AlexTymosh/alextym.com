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
/** Physical table sizing is independent of board/tile zoom. */
export function activityTableScale(value:number|undefined):number{
  return (100+(activityScale(value)-100)/2)/100;
}
/** Keep a usable canvas and let the existing workspace scroll when necessary. */
export function activityBoardHeightLimit(available:number,overhead:number):number{
  if(!Number.isFinite(available)||!Number.isFinite(overhead))return 96;
  return Math.max(96,Math.floor(Math.max(0,available)-Math.max(0,overhead)));
}
/** Undo the physical table width multiplier (including the 100% grid cap).
 * The reference uses the same responsive width fraction as CSS; borders/padding
 * remain unscaled. A viewport change still recalculates the baseline. */
export function activityBoardReferenceWidth(canvasWidth:number,tableWidth:number,uiScale:number|undefined,fraction:number):number{
  if(!Number.isFinite(canvasWidth)||canvasWidth<=0)return 1;
  if(!Number.isFinite(tableWidth)||tableWidth<=0||!Number.isFinite(fraction)||fraction<=0||fraction>1)return canvasWidth;
  const scaledFraction=Math.min(1,fraction*activityTableScale(uiScale));
  const chrome=Math.max(0,tableWidth-canvasWidth);
  return Math.max(1,tableWidth*fraction/scaledFraction-chrome);
}
export function insideRect(x:number,y:number,rect:{left:number;right:number;top:number;bottom:number}|undefined):boolean{
  return !!rect&&x>=rect.left&&x<=rect.right&&y>=rect.top&&y<=rect.bottom;
}
export function pickPayload(action:string,slots:readonly string[],available:readonly string[],limit:number):{slots:string[]}|{slot:string}|null{
  if(!slots.length||new Set(slots).size!==slots.length||slots.some(slot=>!available.includes(slot)))return null;
  if(action==="deal_pick")return slots.length<=limit?{slots:[...slots]}:null;
  return (action==="draw"||action==="opening_draw")&&slots.length===1?{slot:slots[0]}:null;
}

/** A slot is a shuffled opaque index, not a tile value. Empty cells remain empty. */
export function stockRows(layout:readonly string[], selectable:readonly string[], count:number):string[]{
  if(layout.length)return [...layout];
  if(selectable.length)return [...selectable];
  return Array.from({length:Math.max(0,Math.min(28,count))},(_,i)=>`hidden-${i}`);
}
export function stockPosition(slot:string,round:number):Record<string,string>{
  const match=/^(?:hidden-)?(\d{1,2})$/.exec(slot);
  const n=match?Math.max(0,Math.min(27,Number(match[1]))):0;
  // Fixed permutation of 28 cells, then bounded independent jitter and rotation.
  // Never use the index in the currently visible list: removal cannot move neighbours.
  const index=(n*9+round*5)%28;
  const noise=(salt:number)=>((Math.imul(n+1,2654435761)^Math.imul(round+salt,1597334677))>>>0)%101/100;
  return {"--stock-x":`${(index%7+.5)*100/7+(noise(1)-.5)*2.5}%`,"--stock-y":`${(Math.floor(index/7)+.5)*25+(noise(2)-.5)*5}%`,"--stock-angle":`${(noise(3)-.5)*48}deg`,"--shuffle-x":`${Math.round(Math.cos(n*2.4)*(.8+noise(4))*42)}px`,"--shuffle-y":`${Math.round(Math.sin(n*2.4)*(.8+noise(5))*34)}px`,"--shuffle-delay":String(Math.round(noise(6)*90))};
}
export function displayHalves(pair:readonly [number,number],highTop:boolean):[number,number]{
  const lo=Math.min(...pair),hi=Math.max(...pair);
  return highTop?[hi,lo]:[lo,hi];
}
export function orderHand<T extends string>(tiles:readonly T[],direction:"asc"|"desc",doublesFirst:boolean):T[]{
  const pair=(tile:string)=>tile.split(":").map(Number);
  const sign=direction==="asc"?1:-1;
  return [...tiles].sort((a,b)=>{const [x,y]=pair(a),[u,v]=pair(b);return (doublesFirst?Number(u===v)-Number(x===y):0)||sign*(Math.max(x,y)-Math.max(u,v)||Math.min(x,y)-Math.min(u,v))||a.localeCompare(b);});
}

/** Preserve the user's local order; new tiles are appended at the right. */
export function mergeHandOrder<T extends string>(manual:readonly T[],hand:readonly T[]):T[]{
  const retained=manual.filter((tile,i)=>hand.includes(tile)&&manual.indexOf(tile)===i);
  return [...retained,...hand.filter(t=>!retained.includes(t))];
}
export function moveHandTile<T extends string>(hand:readonly T[],tile:T,target:number):T[]{
  const from=hand.indexOf(tile);if(from<0||!Number.isInteger(target))return [...hand];
  const next=[...hand];next.splice(from,1);next.splice(Math.max(0,Math.min(next.length,target)),0,tile);return next;
}
export function remainingDoubleMoves<T extends {tile:string;end:string|null}>(legal:readonly T[],group:readonly {tile:string;end:string|null}[],max:number):T[]{
  if(group.length>=max)return [];
  return legal.filter(m=>m.end!==null&&m.tile[0]===m.tile[2]&&!group.some(g=>g.tile===m.tile||g.end===m.end));
}
export function enlargeFrame(frame:readonly [number,number,number,number],factor:number):[number,number,number,number]{
  const [x,y,w,h]=frame,k=Math.max(1,factor);return [x-w*(k-1)/2,y-h*(k-1)/2,w*k,h*k];
}

/** Select opaque stock slots only; one batch, no tile faces or local dealing. */
export function randomStock(slots:readonly string[],limit:number,random:()=>number=Math.random):string[]{
  const pool=Array.from(new Set(slots));const n=Math.min(pool.length,Math.max(0,Math.floor(limit)));
  for(let i=0;i<n;i++){const j=i+Math.min(pool.length-i-1,Math.max(0,Math.floor(random()*(pool.length-i))));[pool[i],pool[j]]=[pool[j],pool[i]];}
  return pool.slice(0,n);
}
/** Port sides on a single parent tile are equivalent for the double-click shortcut.
 * The chosen canonical port is still validated by the authoritative host. */
export function logicalParent(end:string|null):string|null{return end===null?null:end.split("/")[0];}
export function uniqueMove<T extends {end:string|null;bend:number;reflow:boolean}>(snaps:readonly T[]):T|null{
  if(!snaps.length||new Set(snaps.map(s=>logicalParent(s.end))).size!==1)return null;
  return snaps.find(s=>s.bend===0&&!s.reflow)??snaps.find(s=>!s.reflow)??snaps[0];
}

/** Fixed cell scale per viewport. New tiles expand the scrollable canvas, never shrink it.
 * A symmetric view box keeps the opening tile at the viewport centre by default. */
export function fixedBoardMetrics(width:number,height:number,extent:readonly [number,number,number,number]){
  const w=Math.max(1,width),h=Math.max(1,height),cell=Math.min(w*.66/11,h*.66/8)*1.15;
  const canvasWidth=Math.max(w,Math.ceil(extent[2]*cell)),canvasHeight=Math.max(h,Math.ceil(extent[3]*cell));
  const vw=canvasWidth/cell,vh=canvasHeight/cell;
  return {cell,width:canvasWidth,height:canvasHeight,frame:[.5-vw/2,.5-vh/2,vw,vh] as const};
}
export function dealSeconds(deadline:number,now:number):number{return Math.max(0,Math.ceil((deadline-now)/1000));}

/** The passed view must already be fenced by the SDK. Never cache the hand here.
 * A same-connection streamed revision gap is display-only; missing/error/recovery
 * projections fail closed. Command dispatch still requires fresh authority. */
export function canDisplayHand(fresh:boolean,streamed:boolean,recovering:boolean,connected:boolean,role:string,generation:number|null|undefined,hand:unknown):boolean{
  return !recovering&&connected&&role==="player"&&generation!=null&&Array.isArray(hand)&&(fresh||streamed);
}
/** Home-rule shortcut: equal matching pip values are equivalent, even when the
 * physical ports or parent tiles differ. Different matched values are a genuine
 * choice. Evaluate ALL server-legal ends before looking at geometry, so clipping
 * or a failed layout cannot turn ambiguity into a unique move. */
export function resolveMatchingMove<T extends {end:string|null;bend:number;reflow:boolean}>(legal:readonly {end:string|null}[],snaps:readonly T[],ends:Readonly<Record<string,unknown>>):{kind:"none"|"ambiguous"|"unavailable"|"unique";snap:T|null}{
  if(!legal.length)return {kind:"none",snap:null};
  const matches=legal.map(move=>move.end===null?"opening":ends[move.end]);
  if(matches.some(v=>v!=="opening"&&(typeof v!=="number"||!Number.isInteger(v)||v<0||v>6)))return {kind:"unavailable",snap:null};
  if(new Set(matches).size!==1)return {kind:"ambiguous",snap:null};
  const permitted=snaps.filter(s=>legal.some(m=>m.end===s.end));
  const snap=[...permitted].sort((a,b)=>Number(a.reflow)-Number(b.reflow)||Number(a.bend!==0)-Number(b.bend!==0)||String(a.end).localeCompare(String(b.end))||a.bend-b.bend)[0]??null;
  return {kind:snap?"unique":"unavailable",snap};
}

/** An uncertain command may already have committed. Do not issue another command
 * on its original (or older) revision. Only a newer authoritative view or a
 * newly mounted controller can release this local gate. */
export function requiresCommandReconciliation(blockedRevision:number|null,viewRevision:number):boolean{
  return blockedRevision!==null&&viewRevision<=blockedRevision;
}
