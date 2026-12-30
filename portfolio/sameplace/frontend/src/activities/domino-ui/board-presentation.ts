/** Presentation only: no permissions or game commands in this module. */
export type Frame=readonly [number,number,number,number];
export type BoardItem={tile:string;parent:string|null;closed:boolean};
export const BOARD_ZOOM_MIN=15,BOARD_ZOOM_MAX=180;
// 100% now matches the former 80%; keep zoom, fit and pointer geometry on one scale.
export const BOARD_BASE_SCALE=.8;
// Artwork only. Logical tile dimensions, ports, snap and pointer targets are unchanged.
export const BOARD_ART_SCALE=.98;
export const BOARD_ART_TRANSFORM=`translate(1 .5) scale(${BOARD_ART_SCALE}) translate(-1 -.5)`;
/** Fade only when current, authorized placement choices are known. */
export function handPlacementKnown(input:{safe:boolean;ownTurn:boolean;phase:string;canPlace:boolean;legalCount:number;selectionOpen:boolean}):boolean{
  return input.safe&&input.ownTurn&&["opening","playing"].includes(input.phase)&&input.canPlace&&input.legalCount>0&&input.selectionOpen;
}
/** Presentation only: a confirmed opening/playing decision, not dealing or a vote. */
export function decisionHighlightSeat(input:{safe:boolean;running:boolean;voting:boolean;phase:string;turn:unknown;active:readonly string[];actionSeats:readonly string[]}):string|null{
  const {safe,running,voting,phase,turn,active,actionSeats}=input;
  return safe&&running&&!voting&&(phase==="opening"||phase==="playing")&&typeof turn==="string"&&active.includes(turn)&&actionSeats.includes(turn)?turn:null;
}
export function boardZoom(value:number):number{return Math.max(BOARD_ZOOM_MIN,Math.min(BOARD_ZOOM_MAX,Number.isFinite(value)?Math.round(value):100));}
type BoardReference={width:number;height:number};
export function boardMetrics(width:number,height:number,zoom:number,reference:BoardReference={width,height}){
  const w=Math.max(1,width),h=Math.max(1,height);
  const rw=Number.isFinite(reference.width)&&reference.width>0?reference.width:w,rh=Number.isFinite(reference.height)&&reference.height>0?reference.height:h;
  const cell=Math.min(rw*.66/11,rh*.66/8)*1.15*BOARD_BASE_SCALE*boardZoom(zoom)/100;
  const vw=w/cell,vh=h/cell;
  return {cell,width:w,height:h,frame:[.5-vw/2,.5-vh/2,vw,vh] as Frame};
}
export function fitBoardZoom(width:number,height:number,extent:Frame,zoom:number,reference?:BoardReference):number{
  const base=boardMetrics(width,height,100,reference).frame;
  return boardZoom(Math.min(zoom,Math.floor(100*Math.min(base[2]/extent[2],base[3]/extent[3]))));
}
/** At 100%, fit the symmetric logical extent into the actual viewport.
 * Manual zoom is relative to that adaptive baseline, not a clamped request.
 * A selected placement may temporarily cap the requested magnification so
 * all legal ghost targets remain reachable. The central double never moves. */
export function expandedBoardMetrics(width:number,height:number,zoom:number,reference:BoardReference,extent:Frame,keepTargetsVisible=false){
  const base=boardMetrics(width,height,100,reference);
  const requested=boardMetrics(width,height,zoom,reference);
  // A tiny inward margin avoids floating point clipping at the fit boundary.
  const maxCell=Math.min(base.width/extent[2],base.height/extent[3])*(1-1e-10);
  const automatic=Math.min(base.cell,maxCell);
  const desired=requested.cell*(automatic/base.cell);
  const cell=keepTargetsVisible?Math.min(desired,maxCell):desired;
  if(cell===requested.cell)return requested;
  const vw=base.width/cell,vh=base.height/cell;
  return {...base,cell,frame:[.5-vw/2,.5-vh/2,vw,vh] as Frame};
}
export function isBoardClipped(frame:Frame,extent:Frame):boolean{
  return extent[0]<frame[0]||extent[1]<frame[1]||extent[0]+extent[2]>frame[0]+frame[2]||extent[1]+extent[3]>frame[1]+frame[3];
}
/** True append only; undo, replacement, reconnect and new deal never replay moves. */
export function appendedTiles(previous:readonly BoardItem[],next:readonly BoardItem[]):BoardItem[]{
  if(next.length<=previous.length||!previous.every((p,i)=>p.tile===next[i]?.tile&&p.parent===next[i]?.parent&&p.closed===next[i]?.closed))return [];
  return next.slice(previous.length);
}
/** Both lines of three pips run along the long axis of the bone (local X). */
export const SIX_PIPS:readonly (readonly [number,number])[]=[[.22,.25],[.5,.25],[.78,.25],[.22,.75],[.5,.75],[.78,.75]];
/** Tiny deterministic deviations, never modify logical anchors or hit targets. */
export function tilePatina(tile:string):{angle:number;x:number;y:number}{
  let n=0;for(let i=0;i<tile.length;i++)n=(n*31+tile.charCodeAt(i))>>>0;
  return {angle:((n%17)-8)*.10,x:((n%7)-3)*.003,y:((Math.floor(n/7)%7)-3)*.003};
}
/** Stable positions at quarter turns around the pile centre. */
export function shuffleOrbit(slot:string,round:number):Record<string,string>{
  const n=Number(slot.replace(/^hidden-/,""));const seed=Number.isFinite(n)?n:0;
  const angle=(seed*2.3999632297+round*.17),radius=.47+.42*((seed*7+round)%11)/10;
  const result:Record<string,string>={};
  for(let i=0;i<4;i++){const a=angle+i*Math.PI/2;result[`--mix-x${i}`]=`${50+Math.cos(a)*39*radius}%`;result[`--mix-y${i}`]=`${50+Math.sin(a)*38*radius}%`;result[`--mix-a${i}`]=`${Math.round(a*180/Math.PI)%360}deg`;}
  return result;
}
