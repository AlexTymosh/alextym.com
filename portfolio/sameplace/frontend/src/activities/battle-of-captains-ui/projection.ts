/** Validate the module projection before exposing it to a board renderer. */
import {decodeOwners} from "./ownership-wire";
const UNIT = 256;
const STATUSES = ["alive", "respawning", "eliminated", "dnf"] as const;
type BoatStatus = typeof STATUSES[number];
type Bot = "Easy" | "Normal" | "Hard" | null;
type RecordValue = Record<string, unknown>;
export type BoatSummary = {seat:number;status:BoatStatus;kills:number};
export type CaptainsSummary = {tick:number;remaining_ticks:number;areas:number[];boats:BoatSummary[]};
export type BoatView = BoatSummary & {
  bot:Bot;position:[number,number]|null;heading:number;area:number;path:number[];anchor:number|null;
  suspended:boolean;remaining_lives:number|null;protected_ticks:number;respawn_ticks:number;
  boost_ticks:number;cooldown_ticks:number;deaths:number;
};
export type CaptainsBoard = {
  tick:number;remaining_ticks:number;paused:boolean;finished:boolean;map_revision:number;
  width:number;height:number;owners:number[];protected:number[];boats:BoatView[];
};
export type CaptainsProjection = {kind:"board";board:CaptainsBoard} | {kind:"summary";summary:CaptainsSummary};
function record(value:unknown): value is RecordValue {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function integer(value:unknown, min=0, max=Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}
function exact(value:RecordValue, keys:readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key=>Object.prototype.hasOwnProperty.call(value,key));
}
function summaryBoat(value:unknown,index:number): value is BoatSummary {
  return record(value) && value.seat===index && STATUSES.some(status=>status===value.status) && integer(value.kills);
}
const summaryKeys=["tick","remaining_ticks","areas","boats"];
const boardKeys=["tick","remaining_ticks","paused","finished","map_revision","width","height","owners","protected","boats"];
const boatKeys=["seat","bot","status","position","heading","area","path","anchor","suspended","remaining_lives","protected_ticks","respawn_ticks","boost_ticks","cooldown_ticks","kills","deaths"];
function indices(value:unknown,size:number): value is number[] {
  return Array.isArray(value) && value.length<=size && value.every(v=>integer(v,0,size-1)) && new Set(value).size===value.length;
}
function fullBoat(value:unknown,index:number,width:number,height:number,area:number): boolean {
  if(!record(value)||!exact(value,boatKeys)||!summaryBoat(value,index))return false;
  // summaryBoat narrows structural keys; the other fields remain unknown.
  const b=value as RecordValue;
  const position=b.position;
  if(b.status==="alive"){
    if(!Array.isArray(position)||position.length!==2||!integer(position[0],0,width*UNIT-1)||!integer(position[1],0,height*UNIT-1))return false;
  }else if(position!==null)return false;
  return (b.bot===null||b.bot==="Easy"||b.bot==="Normal"||b.bot==="Hard") &&
    typeof b.heading==="number" && integer(b.heading*UNIT,0,16*UNIT-1) && b.area===area && indices(b.path,width*height) &&
    (b.anchor===null||integer(b.anchor,0,width*height-1)) && typeof b.suspended==="boolean" &&
    (b.remaining_lives===null||integer(b.remaining_lives,0,10)) &&
    [b.protected_ticks,b.respawn_ticks,b.boost_ticks,b.cooldown_ticks,b.deaths].every(v=>integer(v));
}
/** Spectator summaries deliberately cannot be promoted to board projections. */
export function parseCaptainsProjection(value:unknown): CaptainsProjection|null {
  if(!record(value)||!integer(value.tick)||!integer(value.remaining_ticks)||!Array.isArray(value.boats)||value.boats.length<1||value.boats.length>8)return null;
  const count=value.boats.length;
  if(exact(value,summaryKeys)){
    if(!Array.isArray(value.areas)||value.areas.length!==count||!value.areas.every(a=>integer(a,0,128*128))||
      value.areas.reduce((sum,a)=>sum+a,0)>128*128||!value.boats.every((b,i)=>record(b)&&exact(b,["seat","status","kills"])&&summaryBoat(b,i)))return null;
    return {kind:"summary",summary:value as CaptainsSummary};
  }
  if(!exact(value,boardKeys)||!integer(value.width,4,128)||!integer(value.height,4,128)||
      typeof value.paused!=="boolean"||typeof value.finished!=="boolean"||!integer(value.map_revision))return null;
  const width=value.width,height=value.height,size=width*height;
  const owners=decodeOwners(value.owners,size);
  if(!owners||!indices(value.protected,size))return null;
  const areas=Array<number>(count).fill(0);
  for(const owner of owners){
    if(!integer(owner,-2,count-1))return null;
    if(owner>=0)areas[owner]++;
  }
  if(value.protected.some(i=>owners[i]===-2))return null;
  if(!value.boats.every((b,i)=>fullBoat(b,i,width,height,areas[i])))return null;
  return {kind:"board",board:{...value,owners} as CaptainsBoard};
}
