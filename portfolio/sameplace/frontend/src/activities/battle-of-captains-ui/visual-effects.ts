/** Cosmetic feedback from authorized consecutive snapshots, never game events or prediction. */
import type {BoardFrame} from "./board-model";
import type {BoatView} from "./projection";
import {MARITIME_COLORS} from "./maritime-art";

type Kind="gain"|"cut"|"loss"|"return";
type Pulse={seat:number;kind:Kind;x:number;y:number;start:number};
export type EffectRing={x:number;y:number;radius:number;width:number;color:string;alpha:number};
const DURATION=650;
const UNIT=256;
const COLORS:Record<Exclude<Kind,"gain">,string>={cut:"#fff1c2",loss:"#eeb79a",return:"#d8f1da"};
function pulse(kind:Kind,b:BoatView,position:BoatView["position"],start:number):Pulse|null{
  return position?{seat:b.seat,kind,x:position[0]/UNIT,y:position[1]/UNIT,start}:null;
}
function adjacent(old:BoardFrame|null,next:BoardFrame|null){
  return !!old&&!!next&&old.phase==="running"&&next.phase==="running"&&old.epoch===next.epoch&&old.generation===next.generation&&old.seat===next.seat&&old.projection.kind==="board"&&next.projection.kind==="board"&&old.tick<next.tick&&next.tick-old.tick<=6&&old.projection.board.width===next.projection.board.width&&old.projection.board.height===next.projection.board.height&&old.projection.board.boats.length===next.projection.board.boats.length&&!old.projection.board.finished&&!next.projection.board.finished;
}
/** One bounded pulse per seat/kind; no history queue or gameplay authority. */
export class VisualEffects {
  private pulses=new Map<string,Pulse>();
  clear(){this.pulses.clear();}
  observe(old:BoardFrame|null,next:BoardFrame|null,now:number){
    if(!adjacent(old,next)||!Number.isFinite(now)){this.clear();return;}
    if(old?.projection.kind!=="board"||next?.projection.kind!=="board")return;
    const add=(p:Pulse|null)=>{if(p)this.pulses.set(`${p.seat}:${p.kind}`,p);};
    for(const b of next.projection.board.boats){
      const prev=old.projection.board.boats[b.seat];
      if(!prev||prev.bot!==b.bot)continue;
      // A positive area delta is a gain, not proof of a particular capture event.
      if(b.area>prev.area&&b.status==="alive"&&prev.status==="alive"&&b.deaths===prev.deaths)add(pulse("gain",b,b.position,now));
      if(b.kills>prev.kills&&b.status==="alive"&&prev.status==="alive"&&b.deaths===prev.deaths)add(pulse("cut",b,b.position,now));
      if(b.deaths>prev.deaths&&prev.status==="alive"&&b.status!=="dnf")add(pulse("loss",b,prev.position,now));
      if(prev.status==="respawning"&&b.status==="alive"&&b.deaths===prev.deaths)add(pulse("return",b,b.position,now));
    }
  }
  rings(now:number,reduced:boolean):EffectRing[]{
    if(reduced||!Number.isFinite(now)){this.clear();return [];}
    const result:EffectRing[]=[];
    for(const [key,p] of Array.from(this.pulses.entries())){
      // rAF timestamps can precede the update() call in the same frame.
      const elapsed=Math.max(0,now-p.start);
      if(elapsed>=DURATION){this.pulses.delete(key);continue;}
      const t=elapsed/DURATION;
      result.push({x:p.x,y:p.y,radius:.85+1.7*t,width:.13*(1-.45*t),color:p.kind==="gain"?MARITIME_COLORS[p.seat]:COLORS[p.kind],alpha:.8*(1-t)});
    }
    return result;
  }
}
/** A steady boost indicator uses the current authoritative flag, not a predicted timer. */
export function boostRings(vessels:readonly {boat:BoatView;position:readonly [number,number]}[]):EffectRing[]{
  return vessels.filter(v=>v.boat.status==="alive"&&v.boat.boost_ticks>0).map(({position})=>({x:position[0],y:position[1],radius:1.18,width:.09,color:"#ffdf91",alpha:.86}));
}
export function paintEffectRings(ctx:CanvasRenderingContext2D,rings:readonly EffectRing[]){
  ctx.save();for(const r of rings){ctx.beginPath();ctx.arc(r.x,r.y,r.radius,0,2*Math.PI);ctx.globalAlpha=r.alpha;ctx.strokeStyle=r.color;ctx.lineWidth=r.width;ctx.stroke();}ctx.restore();
}
