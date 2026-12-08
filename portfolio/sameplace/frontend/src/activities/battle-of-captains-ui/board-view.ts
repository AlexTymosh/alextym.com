/** Minimal closed-candidate Canvas2D view. The host owns the RealtimeChannel. */
import type {RealtimeChannel} from "../realtime-channel";
import {activeSeat,authority,avatarPose,boardFrame,CELL_UNIT,fit,pointerHeading,SEAT_COLORS,SteeringInput,TICK_HZ,waterArea,type BoardFrame,type AvatarPose} from "./board-model";
import type {BoatView,CaptainsBoard} from "./projection";

type Channel=Pick<RealtimeChannel,"state"|"input">;
const WATER="#88b9d0",LAND="#d9c295",BASE="#f7e5b3";
const MAX_PIXELS=2_400_000;
function text(tag:string,value:string):HTMLElement {const node=document.createElement(tag);node.textContent=value;return node;}
function point(index:number,width:number):[number,number] {return [index%width+0.5,Math.floor(index/width)+0.5];}
function cellPattern(ctx:CanvasRenderingContext2D,x:number,y:number,seat:number){
  // Distinct shape/direction plus the seat number on the vessel.
  ctx.strokeStyle="rgba(255,255,255,0.35)";ctx.lineWidth=0.055;
  ctx.beginPath();
  switch(seat){
    case 0:ctx.moveTo(x+0.16,y+0.2);ctx.lineTo(x+0.84,y+0.8);break;
    case 1:ctx.moveTo(x+0.16,y+0.8);ctx.lineTo(x+0.84,y+0.2);break;
    case 2:ctx.moveTo(x+0.15,y+0.5);ctx.lineTo(x+0.85,y+0.5);break;
    case 3:ctx.moveTo(x+0.5,y+0.15);ctx.lineTo(x+0.5,y+0.85);break;
    case 4:ctx.moveTo(x+0.15,y+0.5);ctx.lineTo(x+0.85,y+0.5);ctx.moveTo(x+0.5,y+0.15);ctx.lineTo(x+0.5,y+0.85);break;
    case 5:ctx.rect(x+0.28,y+0.28,0.44,0.44);break;
    case 6:ctx.arc(x+0.5,y+0.5,0.24,0,Math.PI*2);break;
    case 7:ctx.moveTo(x+0.2,y+0.5);ctx.lineTo(x+0.5,y+0.2);ctx.lineTo(x+0.8,y+0.5);ctx.lineTo(x+0.5,y+0.8);ctx.closePath();break;
  }
  ctx.stroke();
}
function terrain(ctx:CanvasRenderingContext2D,board:CaptainsBoard){
  const {width,height,owners}=board;
  ctx.clearRect(0,0,width,height);ctx.fillStyle=WATER;ctx.fillRect(0,0,width,height);
  for(let i=0;i<owners.length;i++){
    const owner=owners[i],x=i%width,y=Math.floor(i/width);
    if(owner===-1)continue;
    ctx.fillStyle=owner===-2?LAND:SEAT_COLORS[owner];ctx.fillRect(x,y,1,1);
    if(owner>=0)cellPattern(ctx,x,y,owner);
  }
  for(const i of board.protected){ctx.strokeStyle=BASE;ctx.lineWidth=0.13;ctx.strokeRect(i%width+0.09,Math.floor(i/width)+0.09,0.82,0.82);}
}
function drawNet(ctx:CanvasRenderingContext2D,boat:BoatView,width:number){
  if(boat.anchor===null||!boat.path.length)return;
  const [x,y]=point(boat.anchor,width);
  ctx.lineCap="round";ctx.lineJoin="round";ctx.beginPath();ctx.moveTo(x,y);
  for(const i of boat.path){const [px,py]=point(i,width);ctx.lineTo(px,py);}
  if(boat.position&&!boat.suspended)ctx.lineTo(boat.position[0]/CELL_UNIT,boat.position[1]/CELL_UNIT);
  ctx.lineWidth=0.28;ctx.strokeStyle="#fff0cc";ctx.stroke();
  ctx.lineWidth=0.12;ctx.strokeStyle=SEAT_COLORS[boat.seat];ctx.setLineDash([0.2,0.15]);ctx.stroke();ctx.setLineDash([]);
}
function boatPosition(boat:BoatView,previous:CaptainsBoard|null,fraction:number):[number,number]|null {
  if(!boat.position)return null;
  const old=previous?.boats[boat.seat];
  const x=boat.position[0]/CELL_UNIT,y=boat.position[1]/CELL_UNIT;
  if(!old?.position||old.deaths!==boat.deaths||old.status!=="alive")return [x,y];
  const ox=old.position[0]/CELL_UNIT,oy=old.position[1]/CELL_UNIT;
  if(Math.hypot(x-ox,y-oy)>5)return [x,y];
  return [ox+(x-ox)*fraction,oy+(y-oy)*fraction];
}
function drawBoat(ctx:CanvasRenderingContext2D,boat:BoatView,position:[number,number],mine:boolean){
  const [x,y]=position;ctx.save();ctx.translate(x,y);
  if(mine||boat.protected_ticks){ctx.strokeStyle=mine?"#fff8de":"rgba(255,255,255,0.65)";ctx.lineWidth=0.12;ctx.beginPath();ctx.arc(0,0,0.93,0,Math.PI*2);ctx.stroke();}
  ctx.rotate(boat.heading*Math.PI/8);ctx.fillStyle="#704b37";ctx.strokeStyle="#f6e6b7";ctx.lineWidth=0.08;
  ctx.beginPath();ctx.moveTo(0.85,0);ctx.lineTo(0.23,-0.43);ctx.lineTo(-0.62,-0.43);ctx.lineTo(-0.82,0);ctx.lineTo(-0.62,0.43);ctx.lineTo(0.23,0.43);ctx.closePath();ctx.fill();ctx.stroke();
  ctx.fillStyle=SEAT_COLORS[boat.seat];ctx.fillRect(-0.3,-0.29,0.57,0.58);ctx.restore();
  ctx.font="bold 0.55px system-ui,sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";ctx.lineWidth=0.12;ctx.strokeStyle="#382b20";ctx.strokeText(String(boat.seat+1),x,y);ctx.fillStyle="#fff";ctx.fillText(String(boat.seat+1),x,y);
}

/** Mounts only into an explicitly supplied host-owned element. No navigation,
 * socket, API requests, global key handlers or renderer-level game authority. */
export function mountCaptainsBoard(root:HTMLElement,activityId:string,channel:Channel,onAvatars:(positions:readonly AvatarPose[])=>void=()=>{}){
  const header=document.createElement("div"),clock=text("strong","--:--"),status=text("span","Waiting for authorized snapshot");
  header.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;color:#f7ead3;background:#694b35;border-radius:8px 8px 0 0";
  header.append(text("strong","Battle of Captains"),clock,status);
  const canvas=document.createElement("canvas");canvas.tabIndex=0;canvas.setAttribute("aria-label","Captains board. Focus to steer with WASD, arrows or mouse. Space boosts.");canvas.style.cssText="display:block;width:100%;height:auto;aspect-ratio:16/10;background:#d9e7eb;border:0;outline-offset:-3px;touch-action:manipulation";
  const scores=document.createElement("div");scores.style.cssText="display:flex;flex-wrap:wrap;gap:8px;padding:10px;background:#f2e8d5;color:#392f25";
  const help=text("p","Click the board to focus. WASD / arrows / mouse to steer; Space to boost.");help.style.cssText="margin:0;padding:8px 12px;background:#f2e8d5;color:#392f25";
  root.replaceChildren(header,canvas,scores,help);
  const context=canvas.getContext("2d"),cache=document.createElement("canvas"),cached=cache.getContext("2d");
  if(!context||!cached){root.replaceChildren(text("p","Canvas unavailable"));return {update:()=>{},dispose:()=>root.replaceChildren()};}
  const steering=new SteeringInput();let disposed=false,raf=0,lastState:Channel["state"]|null=null,frame:BoardFrame|null=null,previous:CaptainsBoard|null=null,receivedAt=0,interval=0,cacheKey="",cachedOwners:number[]|null=null;
  const now=()=>performance.now();
  function resetCanvas(){context!.setTransform(1,0,0,1,0,0);context!.clearRect(0,0,canvas.width,canvas.height);}
  function clear(){onAvatars([]);steering.setAuthority(null);previous=null;cacheKey="";cachedOwners=null;cache.width=1;cache.height=1;resetCanvas();scores.replaceChildren();clock.textContent="--:--";}
  function update(){
    if(disposed)return;
    const state=channel.state;if(state===lastState)return;lastState=state;
    const old=frame;frame=boardFrame(state,activityId);
    // Hide the previous pose synchronously on every new authorization/snapshot.
    // A normal same-epoch tick keeps its last pose until the next paint.
    if(!frame||!old||frame.epoch!==old.epoch||frame.generation!==old.generation||frame.seat!==old.seat)onAvatars([]);
    if(!frame){clear();status.textContent=state.code?`Unavailable: ${state.code}`:"Waiting for authorized snapshot";return;}
    const data=frame.projection.kind==="board"?frame.projection.board:frame.projection.summary;
    const oldBoard=old?.projection.kind==="board"?old.projection.board:null;
    const current=frame.projection.kind==="board"?frame.projection.board:null;
    const same=!!current&&!!oldBoard&&old?.epoch===frame.epoch&&old.generation===frame.generation&&old.seat===frame.seat&&old.phase===frame.phase&&frame.phase==="running"&&current.tick>oldBoard.tick&&current.tick-oldBoard.tick<=6&&oldBoard.width===current.width&&oldBoard.height===current.height;
    previous=same?oldBoard:null;interval=previous&&current?Math.min(200,(current.tick-previous.tick)*1000/TICK_HZ):0;receivedAt=now();
    steering.setAuthority(authority(frame));
    const seconds=Math.ceil(data.remaining_ticks/TICK_HZ);clock.textContent=`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,"0")}`;
    status.textContent=frame.phase==="paused"?"Paused":frame.seat===null?"Spectator":`Captain ${frame.seat+1}`;
    const denominator=current?waterArea(current.owners):0;
    const areas=frame.projection.kind==="board"?frame.projection.board.boats.map(b=>b.area):frame.projection.summary.areas;
    scores.replaceChildren(...data.boats.map((b,i)=>{const score=text("span",`${i+1}${current?.boats[i].bot?` (${current.boats[i].bot})`:""}  ${denominator?(100*areas[i]/denominator).toFixed(1)+"%":areas[i]+" cells"}  |  ${b.kills} cuts  |  ${b.status}`);score.style.cssText=`padding:5px 8px;border-left:5px solid ${SEAT_COLORS[i]};background:#fff8e9;border-radius:3px`;return score;}));
    if(!current){onAvatars([]);previous=null;cacheKey="";cachedOwners=null;resetCanvas();}
  }
  function paint(time:number){
    if(!frame||frame.projection.kind!=="board"){onAvatars([]);return;}
    const board=frame.projection.board,rect=canvas.getBoundingClientRect();
    if(rect.width<=0||rect.height<=0){onAvatars([]);return;}
    const dpr=Math.min(2,window.devicePixelRatio||1,Math.sqrt(MAX_PIXELS/(rect.width*rect.height)));
    const w=Math.max(1,Math.floor(rect.width*dpr)),h=Math.max(1,Math.floor(rect.height*dpr));
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    const area=fit(w,h,board.width,board.height);if(!area)return;
    resetCanvas();context!.fillStyle="#d9e7eb";context!.fillRect(0,0,w,h);
    const key=JSON.stringify([frame.epoch,board.width,board.height,board.map_revision]);
    // In addition to revision, compare the bounded owner grid: never trust a
    // stale cache after reconnect, retirement, or an inconsistent revision.
    if(cacheKey!==key||!cachedOwners||cachedOwners.some((v,i)=>v!==board.owners[i])){
      cache.width=board.width*8;cache.height=board.height*8;cached!.setTransform(8,0,0,8,0,0);terrain(cached!,board);cacheKey=key;cachedOwners=board.owners.slice();
    }
    context!.drawImage(cache,area.x,area.y,board.width*area.scale,board.height*area.scale);
    context!.setTransform(area.scale,0,0,area.scale,area.x,area.y);
    context!.save();context!.beginPath();context!.rect(0,0,board.width,board.height);context!.clip();
    for(const b of board.boats)drawNet(context!,b,board.width);
    const fraction=interval?Math.max(0,Math.min(1,(time-receivedAt)/interval)):1;
    const positions:AvatarPose[]=[];
    const rootRect=root.getBoundingClientRect();
    for(const b of board.boats){
      const pos=boatPosition(b,previous,fraction);
      if(!pos)continue;
      drawBoat(context!,b,pos,frame.seat===b.seat);
      if(b.bot===null&&b.status==="alive"){
        const pose=avatarPose(b.seat,pos,area,rect.width,rect.height,w,h);
        if(pose)positions.push({...pose,x:pose.x+rect.left-rootRect.left,y:pose.y+rect.top-rootRect.top});
      }
    }
    context!.restore();
    onAvatars(positions);
  }
  function clearInput(){steering.clear();if(document.hidden)onAvatars([]);}
  function keydown(e:KeyboardEvent){if(document.hidden||document.activeElement!==canvas)return;update();if(steering.keyDown(e.code,e.repeat))e.preventDefault();}
  function keyup(e:KeyboardEvent){if(document.activeElement===canvas&&steering.keyUp(e.code))e.preventDefault();}
  function mouse(e:PointerEvent){
    if(document.activeElement!==canvas||document.hidden)return;update();
    const seat=activeSeat(frame);if(seat===null||frame?.projection.kind!=="board")return;
    const b=frame.projection.board,p=b.boats[seat].position;if(p)steering.point(pointerHeading(canvas.getBoundingClientRect(),b.width,b.height,p,e.clientX,e.clientY));
  }
  function focus(e:PointerEvent){if(e.button===0){canvas.focus();mouse(e);}}
  function loop(time:number){
    if(disposed)return;update();
    if(!document.hidden){
      paint(time);
      const seat=activeSeat(frame);if(seat!==null&&frame?.projection.kind==="board"&&document.activeElement===canvas){steering.flush(frame.projection.board.boats[seat].heading,value=>channel.input(value));}
    }
    raf=requestAnimationFrame(loop);
  }
  canvas.addEventListener("keydown",keydown);canvas.addEventListener("keyup",keyup);canvas.addEventListener("pointerdown",focus);canvas.addEventListener("pointermove",mouse);canvas.addEventListener("blur",clearInput);window.addEventListener("blur",clearInput);document.addEventListener("visibilitychange",clearInput);
  update();raf=requestAnimationFrame(loop);
  return {update,dispose(){if(disposed)return;disposed=true;cancelAnimationFrame(raf);clear();canvas.removeEventListener("keydown",keydown);canvas.removeEventListener("keyup",keyup);canvas.removeEventListener("pointerdown",focus);canvas.removeEventListener("pointermove",mouse);canvas.removeEventListener("blur",clearInput);window.removeEventListener("blur",clearInput);document.removeEventListener("visibilitychange",clearInput);root.replaceChildren();}};
}
