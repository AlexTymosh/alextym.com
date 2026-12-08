/** Decode only the current authorized projection. No saved state or rule engine. */
export const KINDS = ["start", "property", "transport", "utility", "tax", "deck", "jail_visit", "go_to_jail", "rest"] as const;
export type Kind = typeof KINDS[number];
export type Asset = {cell:string; owner:string|null; level:number; mortgaged:boolean};
export type Player = {seat:string; cash:number; available:number; position:number; jailed:boolean; held_count:number};
export type Cell = {position:number; kind:Kind; asset:Asset|null; group:number; deck:number; price:number; build:number; tax:number; rents:number[]};
export type Board = {cells:Cell[]; players:Player[]; currency:string; current:string|null; retired:string[]; phase:string; turn:number; digest:string};
export type Rect = {x:number;y:number;width:number;height:number};
export const object = (v:unknown):Record<string,unknown>|null => v!==null && typeof v==="object" && !Array.isArray(v) ? v as Record<string,unknown> : null;
const int = (v:unknown,min=0,max=Number.MAX_SAFE_INTEGER):v is number => typeof v==="number" && Number.isSafeInteger(v) && v>=min && v<=max;
const id = (v:unknown):v is string => typeof v==="string" && /^[a-z][a-z0-9_]{0,47}$/.test(v);
const list = (v:unknown):unknown[]|null => Array.isArray(v)?v:null;
export function readBoard(value:unknown):Board|null {
  const v=object(value), layout=object(v?.board_layout), ed=object(v?.edition);
  const rows=list(layout?.cells), rawAssets=list(v?.assets), rawPlayers=list(v?.players), retired=list(v?.retired);
  if(!v||!ed||typeof ed.digest!=="string"||!/^[0-9a-f]{64}$/.test(ed.digest)||layout?.version!==1||!rows||rows.length<8||rows.length>80||!rawAssets||rawAssets.length>rows.length||!rawPlayers||rawPlayers.length<2||rawPlayers.length>6||!retired||!retired.every(id)||new Set(retired).size!==retired.length||typeof v.currency!=="string"||!/^[A-Z]{3}$/.test(v.currency)||!int(v.turn)||typeof v.phase!=="string")return null;
  const players:Player[]=[];
  for(const raw of rawPlayers){
    const p=object(raw);
    if(!p||!id(p.seat)||players.some(a=>a.seat===p.seat)||!int(p.cash)||!int(p.available,0,p.cash)||!int(p.position,0,rows.length-1)||typeof p.jailed!=="boolean"||!int(p.held_count,0,256))return null;
    players.push({seat:p.seat,cash:p.cash,available:p.available,position:p.position,jailed:p.jailed,held_count:p.held_count});
  }
  const seats=new Set(players.map(p=>p.seat));
  if(!retired.every(s=>seats.has(s))||!(v.current===null||id(v.current)&&seats.has(v.current)))return null;
  const assets:Asset[]=[];
  for(const raw of rawAssets){
    const a=object(raw);
    if(!a||!id(a.cell)||assets.some(item=>item.cell===a.cell)||!(a.owner===null||id(a.owner)&&seats.has(a.owner))||!int(a.level,0,5)||typeof a.mortgaged!=="boolean")return null;
    assets.push({cell:a.cell,owner:a.owner,level:a.level,mortgaged:a.mortgaged});
  }
  const used=new Set<number>(),cells:Cell[]=[];
  for(const raw of rows){
    if(!Array.isArray(raw)||raw.length!==8)return null;
    const [kind,index,group,deck,price,build,tax,rents]=raw as unknown[];
    if(!int(kind,0,KINDS.length-1)||!int(index,-1,assets.length-1)||!int(group,-1,23)||!int(deck,-1,3)||!int(price)||!int(build)||!int(tax)||!Array.isArray(rents)||rents.length>8||!rents.every(r=>int(r,1)))return null;
    const type=KINDS[kind],ownable=type==="property"||type==="transport"||type==="utility";
    if(ownable!==(index>=0)|| (type==="property")!==(group>=0)|| (type==="deck")!==(deck>=0)||ownable!==(price>0)||(type==="property")!==(build>0)||(type==="tax")!==(tax>0)|| (type==="property"?rents.length!==6:ownable?rents.length===0:rents.length!==0))return null;
    if(index>=0&&used.has(index))return null;
    if(index>=0)used.add(index);
    cells.push({position:cells.length,kind:type,asset:index<0?null:assets[index],group,deck,price,build,tax,rents:[...rents]});
  }
  if(used.size!==assets.length||cells[0].kind!=="start"||["start","jail_visit","go_to_jail"].some(kind=>cells.filter(c=>c.kind===kind).length!==1))return null;
  return {cells,players,currency:v.currency,current:v.current,retired,phase:v.phase,turn:v.turn,digest:ed.digest};
}

/** A clockwise screen perimeter: start at bottom right, then left/up/right/down.
 * Each side owns one corner. Unequal sides (e.g. 42 cells) do not overlap.
 */
export function perimeter(count:number):Rect[] {
  if(!int(count,8,80))return [];
  const corner=12, inner=100-2*corner, result:Rect[]=[];
  for(let side=0;side<4;side++){
    const length=Math.floor(count/4)+(side<count%4?1:0), step=inner/(length-1);
    const corners:Rect[]=[{x:88,y:88,width:12,height:12},{x:0,y:88,width:12,height:12},{x:0,y:0,width:12,height:12},{x:88,y:0,width:12,height:12}];
    result.push(corners[side]);
    for(let j=0;j<length-1;j++){
      const forward=corner+j*step, reverse=100-corner-(j+1)*step;
      result.push(side===0?{x:reverse,y:88,width:step,height:12}:side===1?{x:0,y:reverse,width:12,height:step}:side===2?{x:forward,y:0,width:step,height:12}:{x:88,y:forward,width:12,height:step});
    }
  }
  return result;
}
export const SIMPLE_ACTIONS = ["order_roll","roll","end_turn","buy","decline_purchase","jail_roll","jail_pay","auction_pass","debt_pay","counter_start","counter_cancel"] as const;
export function canSendBasic(action:string, allowed:readonly string[], fresh:boolean, running:boolean, player:boolean):boolean {
  return fresh&&running&&player&&allowed.includes(action)&&(SIMPLE_ACTIONS as readonly string[]).includes(action);
}
