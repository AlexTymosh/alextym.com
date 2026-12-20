import {appendedTiles,type BoardItem} from "./board-presentation";
import type {SceneEvent} from "../animation-runtime";

export type GoatSnapshot={activity:string;scope:string;revision:number;round:number;attempt:number;authorized:boolean;phase:string;voting:boolean;direction:unknown;active:readonly string[];turn:string|null;lastPlayer:string|null;stock:number;board:readonly BoardItem[]};
export type GoatTrigger={mover:string;route:readonly string[]};
const same=(a:readonly string[],b:readonly string[])=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const sameBoard=(a:readonly BoardItem[],b:readonly BoardItem[])=>a.length===b.length&&a.every((v,i)=>v.tile===b[i].tile&&v.parent===b[i].parent&&v.closed===b[i].closed);
function turnRoute(s:GoatSnapshot,mover:string):string[]{
  const {active,direction}=s,index=active.indexOf(mover);
  if(index<0||active.length<2||active.length>6||new Set(active).size!==active.length||!['clockwise','counterclockwise'].includes(String(direction)))return [];
  const step=direction==='clockwise'?1:-1;
  return Array.from({length:active.length},(_,i)=>active[(index+step*(i+1)+active.length*2)%active.length]);
}
/** Consecutive, committed public projections only. No private hand or engine inference. */
export class GoatSequence{
  private previous:GoatSnapshot|null=null;
  private pending:{mover:string;route:string[];passed:number}|null=null;
  reset(){this.previous=null;this.pending=null;}
  accept(next:GoatSnapshot,events:readonly SceneEvent[]):GoatTrigger|null{
    if(!next.authorized||next.voting||!['opening','playing'].includes(next.phase)||!Number.isSafeInteger(next.revision)){
      this.reset();return null;
    }
    const prev=this.previous;
    if(prev&&prev.activity===next.activity&&prev.scope===next.scope&&next.revision<=prev.revision)return null;
    this.previous=next;
    const confirmation=events.filter(e=>e.activity_id===next.activity&&e.revision===next.revision&&e.kind==='pass'&&e.payload.round_no===next.round&&e.payload.deal_attempt===next.attempt);
    const mover=confirmation.length===1?confirmation[0].payload.goat_mover:undefined;
    if(prev&&prev.activity===next.activity&&prev.scope===next.scope&&next.revision>prev.revision&&prev.round===next.round&&prev.attempt===next.attempt&&same(prev.active,next.active)&&prev.direction===next.direction&&next.phase==='playing'&&next.stock===0&&typeof mover==='string'&&next.turn===mover&&next.lastPlayer===mover){
      const route=turnRoute(next,mover);this.pending=null;
      return route.length?{mover,route}:null;
    }
    if(!prev||prev.activity!==next.activity||prev.scope!==next.scope||next.revision!==prev.revision+1||prev.round!==next.round||prev.attempt!==next.attempt||!same(prev.active,next.active)||prev.direction!==next.direction||prev.stock!==0||next.stock!==0||next.phase!=='playing'){
      this.pending=null;return null;
    }
    const exact=events.filter(e=>e.activity_id===next.activity&&e.revision===next.revision);
    // The current Domino adapter publishes exactly one public event for a command.
    // Unknown, duplicate, missing or other revision events fail closed.
    if(exact.length!==1||exact[0].payload.round_no!==next.round){this.pending=null;return null;}
    if(exact[0].kind==='place'){
      this.pending=null;
      const mover=prev.turn;
      if(!mover||next.lastPlayer!==mover||!appendedTiles(prev.board,next.board).length)return null;
      const route=turnRoute(next,mover);
      if(route.length&&next.turn===route[0])this.pending={mover,route,passed:0};
      return null;
    }
    const p=this.pending;
    if(exact[0].kind!=='pass'||!p||prev.phase!=='playing'||next.lastPlayer!==p.mover||!sameBoard(prev.board,next.board)||prev.turn!==p.route[p.passed]||next.turn!==p.route[p.passed+1]){
      this.pending=null;return null;
    }
    p.passed++;
    if(p.passed!==p.route.length-1)return null;
    this.pending=null;
    return {mover:p.mover,route:p.route};
  }
}

export type Point={x:number;y:number};
/** Sample a rounded rectangle, clockwise. Points stay on the table perimeter. */
export function roundedTrack(left:number,top:number,right:number,bottom:number,steps=72):Point[]{
  const w=right-left,h=bottom-top;
  if(w<16||h<16)return [];
  const radius=Math.min(w,h)*.16;
  const centers=[[right-radius,top+radius],[right-radius,bottom-radius],[left+radius,bottom-radius],[left+radius,top+radius]];
  const corners=centers.map(([x,y],i)=>Array.from({length:9},(_,j)=>{const angle=(-Math.PI/2+i*Math.PI/2)+j*Math.PI/16;return {x:x+Math.cos(angle)*radius,y:y+Math.sin(angle)*radius};})).flat();
  const path=[...corners,corners[0]],lengths=[0];
  for(let i=1;i<path.length;i++)lengths.push(lengths[i-1]+Math.hypot(path[i].x-path[i-1].x,path[i].y-path[i-1].y));
  const total=lengths[lengths.length-1];
  return Array.from({length:steps},(_,i)=>{const distance=total*i/steps;let j=1;while(j<lengths.length-1&&lengths[j]<distance)j++;const ratio=(distance-lengths[j-1])/(lengths[j]-lengths[j-1]);return {x:path[j-1].x+(path[j].x-path[j-1].x)*ratio,y:path[j-1].y+(path[j].y-path[j-1].y)*ratio};});
}
/** Visit the projected seat anchors in real turn order; choose the shorter perimeter direction. */
export function seatTrack(track:readonly Point[],seats:readonly Point[]):Point[]{
  if(!track.length||seats.length<2)return [];
  const n=track.length;
  const indexes=seats.map(seat=>track.reduce((best,p,i)=>Math.hypot(p.x-seat.x,p.y-seat.y)<Math.hypot(track[best].x-seat.x,track[best].y-seat.y)?i:best,0));
  const distance=(a:number,b:number,step:number)=>(step*(b-a)+n)%n;
  const cost=(step:number)=>indexes.slice(1).reduce((sum,b,i)=>sum+distance(indexes[i],b,step),0);
  const step=cost(1)<=cost(-1)?1:-1;
  const result=[track[indexes[0]]];
  for(let i=1;i<indexes.length;i++)for(let j=1;j<=distance(indexes[i-1],indexes[i],step);j++)result.push(track[(indexes[i-1]+step*j+n)%n]);
  return result;
}
