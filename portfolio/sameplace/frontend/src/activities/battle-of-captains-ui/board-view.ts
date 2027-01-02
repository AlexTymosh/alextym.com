/** Maritime Canvas2D art adapter. The host owns the RealtimeChannel. */
import type {RealtimeChannel} from "../realtime-channel";
import {activeSeat,authority,avatarPose,boardFrame,CELL_UNIT,fit,pointerHeading,SEAT_COLORS,SteeringInput,TICK_HZ,waterArea,ownHelm,type HelmKey,type BoardFrame,type AvatarPose} from "./board-model";
import type {BoatView,CaptainsBoard} from "./projection";
import {paintCoast,paintTerrain,paintNet,paintVessel} from "./maritime-art";
import {SurfaceLifecycle,type RenderSurface} from "./surface-lifecycle";
import {VisualEffects,boostRings,paintEffectRings,type EffectRing} from "./visual-effects";
/** Only a validated frame and the existing art cache cross the renderer boundary. */
export type GpuFrame={board:CaptainsBoard;area:NonNullable<ReturnType<typeof fit>>;w:number;h:number;css:{x:number;y:number;width:number;height:number};terrain:HTMLCanvasElement;terrainVersion:number;seat:number|null;effects:readonly EffectRing[];vessels:readonly {boat:BoatView;position:readonly [number,number]}[]};
export type GpuSurface=RenderSurface<GpuFrame>;

type Channel=Pick<RealtimeChannel,"state"|"input">;
const MAX_PIXELS=2_400_000;
/** Fit the external-HUD board to the real desktop content budget, not a
 * percentage of the window. Keep a usable, scrollable floor on very short
 * layouts; mobile remains outside the desktop full-map acceptance gate. */
function fitExternalCanvas(canvas:HTMLCanvasElement,help:HTMLElement,workspace:HTMLElement|null,rect:DOMRect):DOMRect {
  const scrollY=window.scrollY;
  // Measure from the unscrolled origin to avoid a scroll feedback loop.
  const top=Math.max(0,rect.top+scrollY+(workspace?.scrollTop??0));
  let bottom=window.innerHeight;
  if(workspace){
    const bounds=workspace.getBoundingClientRect();
    const padding=Number.parseFloat(getComputedStyle(workspace).paddingBottom)||0;
    bottom=Math.min(bottom,bounds.top+scrollY+workspace.clientTop+workspace.clientHeight-padding);
  }
  const limit=`${Math.max(160,Math.floor(bottom-top-help.offsetHeight))}px`;
  if(canvas.style.height===limit)return rect;
  canvas.style.height=limit;
  // Both renderers, the input and the avatar layer must use the new box in
  // the same frame, rather than the stale rectangle measured before resize.
  return canvas.getBoundingClientRect();
}
function text(tag:string,value:string):HTMLElement {const node=document.createElement(tag);node.textContent=value;return node;}
function boatPosition(boat:BoatView,previous:CaptainsBoard|null,fraction:number):[number,number]|null {
  if(!boat.position)return null;
  const old=previous?.boats[boat.seat];
  const x=boat.position[0]/CELL_UNIT,y=boat.position[1]/CELL_UNIT;
  if(!old?.position||old.deaths!==boat.deaths||old.status!=="alive")return [x,y];
  const ox=old.position[0]/CELL_UNIT,oy=old.position[1]/CELL_UNIT;
  if(Math.hypot(x-ox,y-oy)>5)return [x,y];
  return [ox+(x-ox)*fraction,oy+(y-oy)*fraction];
}
/** Mounts only into an explicitly supplied host-owned element. No navigation,
 * socket, API requests, global key handlers or renderer-level game authority. */
export function mountCaptainsBoard(root:HTMLElement,activityId:string,channel:Channel,onAvatars:(positions:readonly AvatarPose[])=>void=()=>{},presentation:{tilt?:number;externalHud?:boolean;help?:string;boardLabel?:string;unavailable?:string;helmLabel?:string;translateHelm?:(key:HelmKey,count?:number)=>string;loadSurface?:(canvas:HTMLCanvasElement)=>Promise<GpuSurface>}={}){
  const header=document.createElement("div"),clock=text("strong","--:--"),status=text("span","Waiting for authorized snapshot");
  header.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;color:#f7ead3;background:linear-gradient(174deg,#a66f47,#65412e 52%,#855538);border:1px solid #b78b64;border-radius:12px 12px 0 0;text-shadow:0 1px 2px #39241b";
  header.append(text("strong","Battle of Captains"),clock,status);
  const canvas=document.createElement("canvas");canvas.tabIndex=0;canvas.setAttribute("aria-label",presentation.boardLabel??"Captains board. Focus to steer with WASD, arrows or mouse. Space boosts.");canvas.style.cssText="display:block;width:100%;height:auto;aspect-ratio:16/10;background:#553c2e;border:0;outline-offset:-3px;order:2;touch-action:manipulation";
  const scores=document.createElement("div");scores.style.cssText="display:flex;flex-wrap:wrap;gap:6px;padding:8px;background:linear-gradient(#845638,#61402d);color:#392f25;order:1";
  const help=text("p",presentation.help??"Click the board to focus. WASD / arrows / mouse to steer; Space to boost.");help.dataset.captainsHelp="true";help.style.cssText="margin:0;padding:8px 12px;background:#f2e8d5;color:#392f25;order:3;border-radius:0 0 10px 10px";
  const previousDisplay=root.style.display,previousDirection=root.style.flexDirection,previousPosition=root.style.position;
  root.style.display="flex";root.style.flexDirection="column";root.style.position="relative";
  const workspace=presentation.externalHud?root.closest<HTMLElement>("[data-activity-workspace]"):null;
  if(presentation.externalHud){header.hidden=true;header.style.display="none";scores.hidden=true;scores.style.display="none";canvas.style.height="160px";}
  const helm=document.createElement("div");helm.dataset.captainsHelm="true";helm.hidden=true;helm.setAttribute("role","group");helm.setAttribute("aria-label",presentation.helmLabel??"Your boat status");
  helm.style.cssText="display:none;order:1;box-sizing:border-box;min-width:0;flex-wrap:wrap;gap:4px;padding:4px 8px;background:#755039;color:#3c2c20;font-size:.75rem;line-height:1.25;font-variant-numeric:tabular-nums";
  root.replaceChildren(header,canvas,scores,help,helm);
  const context=canvas.getContext("2d"),cache=document.createElement("canvas"),cached=cache.getContext("2d",{willReadFrequently:true});
  const coast=document.createElement("canvas"),base=coast.getContext("2d",{willReadFrequently:true});
  if(!context||!cached){root.replaceChildren(text("p",presentation.unavailable??"Canvas unavailable"));return {update:()=>{},dispose:()=>{root.style.display=previousDisplay;root.style.flexDirection=previousDirection;root.style.position=previousPosition;root.replaceChildren();}};}
  const gpu=new SurfaceLifecycle<GpuFrame>();let terrainVersion=0;
  const effects=new VisualEffects(),reduced=window.matchMedia("(prefers-reduced-motion: reduce)");
  const steering=new SteeringInput();let disposed=false,raf=0,lastState:Channel["state"]|null=null,frame:BoardFrame|null=null,previous:CaptainsBoard|null=null,receivedAt=0,interval=0,cacheKey="",cachedOwners:number[]|null=null;
  const now=()=>performance.now();
  const helmEnglish:Record<HelmKey,string>={lives:"Lives: {count}",unlimited:"Unlimited lives",respawn:"Respawn: {count}s",respawn_wait:"Awaiting respawn",protected:"Protection: {count}s",boost_ready:"Boost ready - Space",boost_active:"Boost: {count}s",boost_cooldown:"Boost cooldown: {count}s",boost_blocked:"Boost unavailable",net_suspended:"Net suspended - return to endpoint",paused:"Paused",finished:"Match finished",transition:"Awaiting location transition"};
  let helmKey="",helmBlocked=false;
  function renderHelm(current:BoardFrame|null){
    helmBlocked=!!root.closest("[inert]");
    const items=ownHelm(current,helmBlocked),key=JSON.stringify(items);
    if(key===helmKey)return;helmKey=key;
    helm.hidden=!items.length;helm.style.display=items.length?"flex":"none";
    helm.replaceChildren(...items.map(item=>{
      const chip=text("span",presentation.translateHelm?.(item.key,item.count)??helmEnglish[item.key].replace("{count}",String(item.count??0)));
      chip.dataset.helmStatus=item.key;chip.style.cssText="box-sizing:border-box;max-width:100%;overflow-wrap:anywhere;padding:3px 7px;border:1px solid #b38e61;border-radius:5px;background:#f5e5c5";
      return chip;
    }));
  }
  function resetCanvas(){context!.setTransform(1,0,0,1,0,0);context!.clearRect(0,0,canvas.width,canvas.height);}
  function clear(){renderHelm(null);effects.clear();gpu.clear();onAvatars([]);steering.setAuthority(null);previous=null;cacheKey="";cachedOwners=null;coast.width=coast.height=cache.width=cache.height=1;resetCanvas();scores.replaceChildren();clock.textContent="--:--";}
  let review:BoardFrame|null|undefined;
  function setReview(value:BoardFrame|null|undefined){
    if(review===value)return;
    review=value;lastState=null;update();
  }
  function update(){
    if(disposed)return;
    const state=channel.state;if(state===lastState)return;lastState=state;
    const old=frame;frame=review===undefined?boardFrame(state,activityId):review;renderHelm(frame);
    if(reduced.matches||document.hidden)effects.clear();else effects.observe(old,frame,now());
    // Hide the previous pose synchronously on every new authorization/snapshot.
    // A normal same-epoch tick keeps its last pose until the next paint.
    if(!frame||!old||frame.epoch!==old.epoch||frame.generation!==old.generation||frame.seat!==old.seat){gpu.clear();resetCanvas();onAvatars([]);}
    if(!frame){clear();status.textContent=state.code?`Unavailable: ${state.code}`:"Waiting for authorized snapshot";return;}
    const data=frame.projection.kind==="board"?frame.projection.board:frame.projection.summary;
    const oldBoard=old?.projection.kind==="board"?old.projection.board:null;
    const current=frame.projection.kind==="board"?frame.projection.board:null;
    const same=!!current&&!!oldBoard&&old?.epoch===frame.epoch&&old.generation===frame.generation&&old.seat===frame.seat&&old.phase===frame.phase&&frame.phase==="running"&&current.tick>oldBoard.tick&&current.tick-oldBoard.tick<=6&&oldBoard.width===current.width&&oldBoard.height===current.height;
    previous=same?oldBoard:null;interval=previous&&current?Math.min(200,(current.tick-previous.tick)*1000/TICK_HZ):0;receivedAt=now();
    steering.setAuthority(authority(frame));
    const seconds=Math.ceil(data.remaining_ticks/TICK_HZ);clock.textContent=`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,"0")}`;
    status.textContent=frame.phase==="paused"?"Paused":frame.seat===null?"Spectator":`Captain ${frame.seat+1}`;
    if(!presentation.externalHud){
    const denominator=current?waterArea(current.owners):0;
    const areas=frame.projection.kind==="board"?frame.projection.board.boats.map(b=>b.area):frame.projection.summary.areas;
    scores.replaceChildren(...data.boats.map((b,i)=>{const score=text("span",`${i+1}${current?.boats[i].bot?` (${current.boats[i].bot})`:""}  ${denominator?(100*areas[i]/denominator).toFixed(1)+"%":areas[i]+" cells"}  |  ${b.kills} cuts  |  ${b.status}`);score.style.cssText=`padding:5px 9px;border:2px solid ${SEAT_COLORS[i]};background:#fff2d9;border-radius:999px;font-size:.78rem;box-shadow:0 2px 3px #301a164d`;return score;}));
    }
    if(!current){effects.clear();gpu.clear();onAvatars([]);previous=null;cacheKey="";cachedOwners=null;resetCanvas();}
    else if(presentation.loadSurface){const load=presentation.loadSurface;void gpu.start(()=>load(canvas));}
  }
  function paint(time:number){
    if(!frame||frame.projection.kind!=="board"){onAvatars([]);return;}
    const board=frame.projection.board;
    let rect=canvas.getBoundingClientRect();
    if(presentation.externalHud)rect=fitExternalCanvas(canvas,help,workspace,rect);
    if(rect.width<=0||rect.height<=0){onAvatars([]);return;}
    const dpr=Math.min(2,window.devicePixelRatio||1,Math.sqrt(MAX_PIXELS/(rect.width*rect.height)));
    const w=Math.max(1,Math.floor(rect.width*dpr)),h=Math.max(1,Math.floor(rect.height*dpr));
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    const area=fit(w,h,board.width,board.height,presentation.tilt);if(!area)return;
    const key=JSON.stringify([frame.epoch,board.width,board.height,board.map_revision]);
    // In addition to revision, compare the bounded owner grid: never trust a
    // stale cache after reconnect, retirement, or an inconsistent revision.
    if(cacheKey!==key||!cachedOwners||cachedOwners.some((v,i)=>v!==board.owners[i])){
      const density=Math.min(16,Math.floor(Math.sqrt(MAX_PIXELS/(board.width*board.height))));
      const cw=board.width*density,ch=board.height*density;
      if(base&&(coast.width!==cw||coast.height!==ch||!cachedOwners||cachedOwners.some((v,i)=>(v===-2)!==(board.owners[i]===-2)))){
        coast.width=cw;coast.height=ch;base.setTransform(density,0,0,density,0,0);paintCoast(base,board);
      }
      if(cache.width!==cw||cache.height!==ch){cache.width=cw;cache.height=ch;}
      cached!.setTransform(density,0,0,density,0,0);
      paintTerrain(cached!,board,base?coast:undefined);
      cacheKey=key;cachedOwners=board.owners.slice();terrainVersion++;
    }
    const fraction=interval?Math.max(0,Math.min(1,(time-receivedAt)/interval)):1;
    const positions:AvatarPose[]=[],vessels:{boat:BoatView;position:readonly [number,number]}[]=[];
    const rootRect=root.getBoundingClientRect();
    for(const b of board.boats){
      const pos=boatPosition(b,previous,fraction);
      if(!pos)continue;
      const prior=previous?.boats[b.seat];
      const angle=prior?.position&&prior.deaths===b.deaths?prior.heading+((b.heading-prior.heading+24)%16-8)*fraction:b.heading;
      vessels.push({boat:{...b,heading:(angle+16)%16},position:pos});
      if(b.bot===null&&b.status==="alive"){
        const pose=avatarPose(b.seat,pos,area,rect.width,rect.height,w,h);
        if(pose)positions.push({...pose,x:pose.x+rect.left-rootRect.left,y:pose.y+rect.top-rootRect.top});
      }
    }
    const rings=[...boostRings(vessels),...effects.rings(time,reduced.matches)];
    // Do not rasterize the entire frame on the CPU and then copy it to WebGL.
    // The GPU backend owns the model and overlay layers.
    if(!gpu.draw({board,area,w,h,css:{x:rect.left-rootRect.left,y:rect.top-rootRect.top,width:rect.width,height:rect.height},terrain:cache,terrainVersion,seat:frame.seat,vessels,effects:rings})){
      resetCanvas();
      const wood=context!.createLinearGradient(0,0,w,h);wood.addColorStop(0,"#b77b4d");wood.addColorStop(.5,"#755039");wood.addColorStop(1,"#523728");context!.fillStyle=wood;context!.fillRect(0,0,w,h);
      const vertical=area.scale*(area.tilt??1);
      context!.drawImage(cache,area.x,area.y,board.width*area.scale,board.height*vertical);
      context!.setTransform(area.scale,0,0,vertical,area.x,area.y);
      context!.save();context!.beginPath();context!.rect(0,0,board.width,board.height);context!.clip();
      for(const b of board.boats)paintNet(context!,b,board.width);
      paintEffectRings(context!,rings);
      for(const {boat,position} of vessels)paintVessel(context!,boat,position,frame.seat===boat.seat);
      context!.restore();
    }
    onAvatars(positions);
  }
  function clearInput(){steering.clear();if(document.hidden){effects.clear();onAvatars([]);}}
  function interactive(){return !document.hidden&&document.activeElement===canvas&&!canvas.closest("[inert]");}
  function flushInput(){
    const seat=activeSeat(frame);
    if(seat!==null&&frame?.projection.kind==="board"&&interactive())steering.flush(frame.projection.board.boats[seat].heading,value=>channel.input(value));
  }
  function keydown(e:KeyboardEvent){if(!interactive())return;update();if(steering.keyDown(e.code,e.repeat)){e.preventDefault();if(!e.repeat)flushInput();}}
  function keyup(e:KeyboardEvent){if(interactive()&&steering.keyUp(e.code))e.preventDefault();}
  function mouse(e:PointerEvent){
    if(e.type==="pointermove"&&!(e.buttons&1))return;
    if(!interactive())return;update();
    const seat=activeSeat(frame);if(seat===null||frame?.projection.kind!=="board")return;
    const b=frame.projection.board,p=b.boats[seat].position;if(p)steering.point(pointerHeading(canvas.getBoundingClientRect(),b.width,b.height,p,e.clientX,e.clientY,presentation.tilt));
  }
  function focus(e:PointerEvent){if(e.button===0&&!canvas.closest("[inert]")){canvas.focus({preventScroll:true});mouse(e);flushInput();}}
  function loop(time:number){
    if(disposed)return;update();
    if(helmBlocked!==!!root.closest("[inert]"))renderHelm(frame);
    if(!document.hidden){
      paint(time);
      if(!interactive())steering.clear();
      else flushInput();
    }
    raf=requestAnimationFrame(loop);
  }
  canvas.addEventListener("keydown",keydown);canvas.addEventListener("keyup",keyup);canvas.addEventListener("pointerdown",focus);canvas.addEventListener("pointermove",mouse);canvas.addEventListener("blur",clearInput);window.addEventListener("blur",clearInput);document.addEventListener("visibilitychange",clearInput);
  update();raf=requestAnimationFrame(loop);
  return {update,setReview,dispose(){if(disposed)return;disposed=true;cancelAnimationFrame(raf);clear();gpu.dispose();canvas.removeEventListener("keydown",keydown);canvas.removeEventListener("keyup",keyup);canvas.removeEventListener("pointerdown",focus);canvas.removeEventListener("pointermove",mouse);canvas.removeEventListener("blur",clearInput);window.removeEventListener("blur",clearInput);document.removeEventListener("visibilitychange",clearInput);root.style.display=previousDisplay;root.style.flexDirection=previousDirection;root.style.position=previousPosition;root.replaceChildren();}};
}
