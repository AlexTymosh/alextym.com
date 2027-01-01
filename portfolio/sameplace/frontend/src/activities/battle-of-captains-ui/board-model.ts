/** Renderer-facing, authorized view and input geometry. No game simulation. */
import type {RealtimeState} from "../realtime-channel";
import {parseCaptainsProjection,type CaptainsProjection} from "./projection";
import {MARITIME_COLORS} from "./maritime-art";

export const CELL_UNIT = 256;
export const TICK_HZ = 30;
export const SEAT_COLORS = MARITIME_COLORS;
export type BoardFrame = {projection:CaptainsProjection;epoch:string;tick:number;phase:"running"|"paused";seat:number|null;generation:number|null};
export type Steering = {heading:number;boost:boolean};

/** Never render a cached board, malformed data or another activity's data. */
export function boardFrame(state:RealtimeState,activity:string):BoardFrame|null {
  const snapshot=state.snapshot;
  if(state.phase!=="live"||state.code!==null||!snapshot||snapshot.activity_id!==activity)return null;
  const projection=parseCaptainsProjection(snapshot.projection);
  if(!projection)return null;
  const data=projection.kind==="board"?projection.board:projection.summary;
  if(data.tick!==snapshot.tick)return null;
  if(snapshot.role==="player"){
    if(projection.kind!=="board")return null;
    const boat=projection.board.boats[snapshot.seat];
    if(!boat||boat.bot!==null||boat.status==="eliminated"||boat.status==="dnf")return null;
  }
  return {projection,epoch:snapshot.epoch,tick:snapshot.tick,phase:snapshot.phase,seat:snapshot.role==="player"?snapshot.seat:null,generation:snapshot.role==="player"?snapshot.generation:null};
}
export function activeSeat(frame:BoardFrame|null):number|null {
  if(!frame||frame.phase!=="running"||frame.seat===null||frame.projection.kind!=="board"||frame.projection.board.finished)return null;
  return frame.projection.board.boats[frame.seat].status==="alive"?frame.seat:null;
}
export function authority(frame:BoardFrame|null):string|null {
  return activeSeat(frame)===null||!frame?null:JSON.stringify([frame.epoch,frame.seat,frame.generation]);
}
/** Screen y increases downward, exactly like the server's 16 headings. */
export function heading(dx:number,dy:number):number|null {
  if(!Number.isFinite(dx)||!Number.isFinite(dy)||(dx===0&&dy===0))return null;
  return (Math.round(Math.atan2(dy,dx)*8/Math.PI)+16)%16;
}
const KEYS:Readonly<Record<string,readonly [number,number]>>={ArrowRight:[1,0],KeyD:[1,0],ArrowLeft:[-1,0],KeyA:[-1,0],ArrowUp:[0,-1],KeyW:[0,-1],ArrowDown:[0,1],KeyS:[0,1]};
export function directionKey(code:string):boolean {return Object.prototype.hasOwnProperty.call(KEYS,code);}
export function keyHeading(keys:ReadonlySet<string>):number|null {
  let left=false,right=false,up=false,down=false;
  for(const code of Array.from(keys)){if(!directionKey(code))continue;const [x,y]=KEYS[code];left||=x<0;right||=x>0;up||=y<0;down||=y>0;}
  return heading(Number(right)-Number(left),Number(down)-Number(up));
}
export type Rect = {left:number;top:number;width:number;height:number};
export type Fit = {x:number;y:number;scale:number};
export function fit(width:number,height:number,columns:number,rows:number):Fit|null {
  if(![width,height,columns,rows].every(v=>Number.isFinite(v)&&v>0))return null;
  const scale=Math.min(width/columns,height/rows);
  return {x:(width-columns*scale)/2,y:(height-rows*scale)/2,scale};
}
export type AvatarPose={seat:number;x:number;y:number;size:number};
/** CSS pixels in the canvas, not backing-store pixels. Clamp inside the viewport. */
export function avatarPose(seat:number,position:readonly [number,number],area:Fit,width:number,height:number,backingWidth:number,backingHeight:number):AvatarPose|null {
  if(![width,height,backingWidth,backingHeight,area.scale].every(v=>Number.isFinite(v)&&v>0)||!position.every(Number.isFinite))return null;
  const sx=width/backingWidth,sy=height/backingHeight;
  const scale=area.scale*Math.min(sx,sy),size=Math.min(width,height,Math.max(26,Math.min(48,scale*2.5)));
  const x=(area.x+position[0]*area.scale)*sx,y=(area.y+position[1]*area.scale)*sy;
  const r=size/2;
  // Flip below the vessel if there is no room above it.
  const above=y-scale-r-2;
  return {seat,x:Math.max(r,Math.min(width-r,x)),y:Math.max(r,Math.min(height-r,above>=r?above:y+scale+r+2)),size};
}
export function pointerHeading(rect:Rect,columns:number,rows:number,position:readonly [number,number],clientX:number,clientY:number):number|null {
  const area=fit(rect.width,rect.height,columns,rows);
  if(!area)return null;
  const x=(clientX-rect.left-area.x)/area.scale,y=(clientY-rect.top-area.y)/area.scale;
  if(x<0||x>=columns||y<0||y>=rows)return null;
  const dx=x-position[0]/CELL_UNIT,dy=y-position[1]/CELL_UNIT;
  return Math.hypot(dx,dy)<0.3?null:heading(dx,dy);
}
export function waterArea(owners:readonly number[]):number {return owners.reduce((sum,value)=>sum+Number(value!==-2),0);}

/** Only the latest local steering intent is retained, never a command FIFO.
 * No boost replay after a rejected send, no input crosses an authority fence. */
export class SteeringInput {
  private keys=new Set<string>();
  private desired:number|null=null;
  private lastSent:number|null=null;
  private boost=false;
  private fence:string|null=null;
  setAuthority(value:string|null):void {
    if(value===this.fence)return;
    this.clear();this.fence=value;
  }
  clear():void {this.keys.clear();this.desired=null;this.lastSent=null;this.boost=false;}
  keyDown(code:string,repeat=false):boolean {
    if(!this.fence)return false;
    if(code==="Space") {if(!repeat)this.boost=true;return true;}
    if(!directionKey(code))return false;
    this.keys.add(code);this.desired=keyHeading(this.keys);return true;
  }
  keyUp(code:string):boolean {
    if(!directionKey(code))return code==="Space"&&this.fence!==null;
    this.keys.delete(code);this.desired=keyHeading(this.keys);return this.fence!==null;
  }
  point(value:number|null):void {
    if(this.fence&&value!==null&&Number.isInteger(value)&&value>=0&&value<16){this.keys.clear();this.desired=value;}
  }
  flush(currentHeading:number,send:(input:Steering)=>boolean):boolean {
    if(!this.fence||!Number.isInteger(currentHeading)||currentHeading<0||currentHeading>15)return false;
    const next=this.desired??this.lastSent??currentHeading;
    const boost=this.boost;this.boost=false;
    if(!boost&&(this.desired===null||next===this.lastSent))return false;
    if(!send({heading:next,boost}))return false;
    this.lastSent=next;return true;
  }
}
export type HudSeat={seat:number;area:number;share:number|null;status:"alive"|"respawning"|"eliminated"|"dnf";bot:"Easy"|"Normal"|"Hard"|null;kills:number;mine:boolean;leading:boolean};
export type CaptainsHud={clock:string;phase:"running"|"paused";seat:number|null;rows:HudSeat[]};
/** Derived only from the authorized projection. A summary has no denominator,
 * roster or bot identity; an area leader is not a match winner. */
export function captainsHud(frame:BoardFrame|null):CaptainsHud|null {
  if(!frame)return null;
  const board=frame.projection.kind==="board"?frame.projection.board:null;
  const data=frame.projection.kind==="board"?frame.projection.board:frame.projection.summary;
  const areas=frame.projection.kind==="board"?frame.projection.board.boats.map(b=>b.area):frame.projection.summary.areas;
  const denominator=board?waterArea(board.owners):0;
  const eligible=data.boats.filter(b=>b.status==="alive"||b.status==="respawning");
  const max=eligible.length?Math.max(...eligible.map(b=>areas[b.seat])):0;
  const leaders=eligible.filter(b=>areas[b.seat]===max&&max>0);
  const seconds=Math.ceil(data.remaining_ticks/TICK_HZ);
  return {clock:`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,"0")}`,phase:frame.phase,seat:frame.seat,rows:data.boats.map(b=>({seat:b.seat,area:areas[b.seat],share:denominator?100*areas[b.seat]/denominator:null,status:b.status,bot:board?.boats[b.seat].bot??null,kills:b.kills,mine:frame.seat===b.seat,leading:leaders.length===1&&leaders[0].seat===b.seat}))};
}

export type HelmKey="lives"|"unlimited"|"respawn"|"respawn_wait"|"protected"|"boost_ready"|"boost_active"|"boost_cooldown"|"boost_blocked"|"net_suspended"|"paused"|"finished"|"transition";
export type HelmItem={key:HelmKey;count?:number};
/** Only the currently authorized human player's boat. Timers are server ticks,
 * never interpolated locally, so pause/reconnect cannot invent readiness. */
export function ownHelm(frame:BoardFrame|null,blocked=false):HelmItem[]{
  if(!frame||frame.seat===null||frame.projection.kind!=="board")return [];
  const board=frame.projection.board,boat=board.boats[frame.seat];
  if(!boat||boat.seat!==frame.seat||boat.bot!==null||(boat.status!=="alive"&&boat.status!=="respawning"))return [];
  const items:HelmItem[]=[boat.remaining_lives===null?{key:"unlimited"}:{key:"lives",count:boat.remaining_lives}];
  const seconds=(ticks:number)=>Math.ceil(ticks/TICK_HZ);
  if(board.finished)return [{key:"finished"},...items];
  const paused=frame.phase==="paused"||board.paused;
  if(blocked)items.push({key:"transition"});
  if(paused)items.push({key:"paused"});
  if(boat.status==="respawning"){
    items.push(boat.respawn_ticks>0?{key:"respawn",count:seconds(boat.respawn_ticks)}:{key:"respawn_wait"});
    return items;
  }
  if(boat.protected_ticks>0)items.push({key:"protected",count:seconds(boat.protected_ticks)});
  if(boat.suspended)items.push({key:"net_suspended"});
  if(blocked||paused||boat.protected_ticks>0)items.push({key:"boost_blocked"});
  else if(boat.boost_ticks>0)items.push({key:"boost_active",count:seconds(boat.boost_ticks)});
  else if(boat.cooldown_ticks>0)items.push({key:"boost_cooldown",count:seconds(boat.cooldown_ticks)});
  else items.push({key:"boost_ready"});
  return items;
}
