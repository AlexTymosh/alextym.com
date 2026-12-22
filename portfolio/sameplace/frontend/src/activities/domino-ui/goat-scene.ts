import {useEffect,useRef,type RefObject} from "react";
import {AnimationRuntime,type SceneEvent} from "../animation-runtime";
import {GoatSequence,roundedTrack,seatTrack,type GoatSnapshot,type GoatTrigger,type Point} from "./goat-model";
import {playDominoSound} from "./sound";

const ANNOUNCEMENT="\u041e\u0442 \u0442\u043e\u043f\u043e\u0442\u0430 \u043a\u043e\u043f\u044b\u0442 \u043f\u044b\u043b\u044c \u043f\u043e \u043f\u043e\u043b\u044e \u043b\u0435\u0442\u0438\u0442";
const ART=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 100" aria-hidden="true">
 <g data-goat-dust fill="#d8ba82" opacity=".5"><ellipse cx="18" cy="80" rx="14" ry="7"/><ellipse cx="10" cy="69" rx="8" ry="4"/><ellipse cx="26" cy="88" rx="9" ry="5"/></g>
 <g data-goat-body stroke="#4c392c" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">
 <ellipse cx="50" cy="81" rx="40" ry="7" fill="#3b2a1c" opacity=".24" stroke="none"/>
 <path d="M22 50q-14-17-16-3 1 11 16 8" fill="#bba58b"/>
 <path d="M29 64l-9 17 7 4 13-20M57 65l5 19h8l-2-22" fill="#c3b29c" data-goat-leg="back"/>
 <path d="M24 34q23-14 49 3 12 16-2 31-28 14-48-2-10-17 1-32" fill="#e6d5b6"/>
 <path d="M37 42q12-5 19 1M31 56q11 4 15 1" stroke="#b9a17f" fill="none"/>
 <path d="M74 34l8-20 21 6 7 26-23 16-21-14z" fill="#dec5a0"/>
 <path d="M83 18Q71 2 79 2q9 5 12 16M99 20q9-18 14-15 4 6-5 19" fill="#a78b67"/>
 <path d="M80 26Q63 19 65 32q8 8 15 2M102 28q14-6 15 5-6 8-13 3" fill="#d9bb96"/>
 <path d="M94 51l-5 18-7-16" fill="#b79877"/>
 <circle cx="94" cy="33" r="6.8" fill="#fffaf1"/><circle cx="96" cy="34" r="2.7" fill="#33261f" stroke="none"/>
 <path d="M87 25l12 4" fill="none" stroke-width="3.3"/>
 <ellipse cx="105" cy="46" rx="9" ry="6" fill="#c58a80"/><path d="M101 44h.1m7 0h.1M99 51q5 4 10 0" fill="none"/>
 <path d="M70 60l9 19 7-2-4-20" fill="#d0b79b" data-goat-leg="front"/>
 <path d="M26 81l-7-2-3 6h10zM62 82h8l2 5h-10zM78 77l8-2 3 5-10 3z" fill="#514139"/>
 <path data-goat-hoof="true" d="M77 59q16 10 30 1l4 7q-19 12-37 0" fill="#d0b79b" opacity="0"/>
 </g></svg>`;
function element(tag:string,attribute:string){const node=document.createElement(tag);node.setAttribute(attribute,"true");return node;}
function soundBleat(context:AudioContext,signal:AbortSignal){
  if(signal.aborted||context.state!=="running")return;
  const osc=context.createOscillator(),gain=context.createGain(),now=context.currentTime;
  osc.type="triangle";osc.frequency.setValueAtTime(345,now);osc.frequency.setValueAtTime(276,now+.12);osc.frequency.linearRampToValueAtTime(215,now+.48);
  gain.gain.setValueAtTime(.0001,now);gain.gain.linearRampToValueAtTime(.055,now+.035);gain.gain.exponentialRampToValueAtTime(.0001,now+.48);
  osc.connect(gain).connect(context.destination);osc.start();osc.stop(now+.5);
  const stop=()=>{try{osc.stop();}catch{/* already stopped */}};signal.addEventListener("abort",stop,{once:true});
  osc.onended=()=>{signal.removeEventListener("abort",stop);osc.disconnect();gain.disconnect();};
}
/** Decorative scene: never reads a hand, captures input or issues an action. */
function playGoat(root:HTMLElement,trigger:GoatTrigger,signal:AbortSignal,getAudio:()=>AudioContext|null):Promise<void>{
  if(signal.aborted||document.visibilityState==='hidden')return Promise.resolve();
  const table=root.querySelector<HTMLElement>('[data-goat-table]'),bounds=root.getBoundingClientRect();
  if(!table||bounds.width<2||bounds.height<2)return Promise.resolve();
  const scaleX=bounds.width/Math.max(1,root.offsetWidth),scaleY=bounds.height/Math.max(1,root.offsetHeight);
  const local=(x:number,y:number):Point=>({x:(x-bounds.left)/scaleX,y:(y-bounds.top)/scaleY});
  const rect=table.getBoundingClientRect(),a=local(rect.left,rect.top),b=local(rect.right,rect.bottom);
  const seats=trigger.route.map(id=>Array.from(root.querySelectorAll<HTMLElement>('[data-seat]')).find(n=>n.dataset.seat===id));
  if(seats.some(n=>!n))return Promise.resolve();
  const points=seats.map(n=>{const r=n!.getBoundingClientRect();return local(r.left+r.width/2,r.top+r.height/2);});
  const path=seatTrack(roundedTrack(a.x+12,a.y+12,b.x-12,b.y-12),points);
  if(!path.length)return Promise.resolve();
  const overlay=element('div','data-goat-effect'),banner=element('div','data-goat-banner');
  overlay.setAttribute('aria-hidden','true');banner.textContent=ANNOUNCEMENT;overlay.appendChild(banner);root.appendChild(overlay);
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  overlay.dataset.goatReduced=String(reduced);
  let animation:Animation|undefined;
  const timers:number[]=[];
  return new Promise(resolve=>{
    let finished=false;
    const end=()=>{if(finished)return;finished=true;timers.forEach(id=>window.clearTimeout(id));animation?.cancel();overlay.remove();signal.removeEventListener('abort',end);resolve();};
    signal.addEventListener('abort',end,{once:true});
    const later=(fn:()=>void,ms:number)=>timers.push(window.setTimeout(()=>{if(!signal.aborted&&!finished)fn();},ms));
    if(reduced){later(end,3000);return;}
    const sprite=element('div','data-goat-sprite');
    const art=new DOMParser().parseFromString(ART,'image/svg+xml').documentElement;
    sprite.appendChild(document.importNode(art,true));overlay.appendChild(sprite);
    const barrier=element('div','data-goat-barrier'),last=path[path.length-1];barrier.style.left=`${last.x}px`;barrier.style.top=`${last.y}px`;overlay.appendChild(barrier);
    const transform=(p:Point,flip:number,angle=0)=>`translate3d(${p.x}px,${p.y}px,0) translate(-50%,-50%) scaleX(${flip}) rotate(${angle}deg)`;
    const frames:Keyframe[]=[{offset:0,transform:transform(path[0],1)},{offset:.19,transform:transform(path[0],1)}];
    path.forEach((p,i)=>{const d=path[Math.min(path.length-1,i+1)].x-path[Math.max(0,i-1)].x,flip=d<-.5?-1:1;frames.push({offset:.20+.50*i/Math.max(1,path.length-1),transform:transform(p,flip)});});
    frames.push({offset:.76,transform:transform(last,1,-10)},{offset:.84,transform:transform(last,1,19)},{offset:1,transform:transform(last,1,19)});
    try{animation=sprite.animate(frames,{duration:5600,fill:'both',easing:'linear'});void animation.finished.then(end,end);}catch{later(end,3000);return;}
    for(const time of [90,390,710,1500,2020,2520,3020,3520])later(()=>{const c=getAudio();if(c)playDominoSound(c,'tile');},time);
    later(()=>{const c=getAudio();if(c)playDominoSound(c,'closed');},4050);
    later(()=>{const c=getAudio();if(c)soundBleat(c,signal);},4620);
    later(end,5750);
  });
}
export function useDominoGoat(root:RefObject<HTMLElement|null>,snapshot:GoatSnapshot,events:readonly SceneEvent[],enabled:boolean,sound:boolean,audio:RefObject<AudioContext|null>){
  const instance=useRef<{sequence:GoatSequence;runtime:AnimationRuntime;scope:string}|null>(null),soundOn=useRef(false);
  useEffect(()=>{soundOn.current=sound;},[sound]);
  useEffect(()=>{
    const sequence=new GoatSequence(),runtime=new AnimationRuntime(()=>null);
    runtime.register('domino_goat',(event,context)=>{
      const node=root.current,route=event.payload.route,mover=event.payload.mover;
      if(!node||!Array.isArray(route)||!route.every(x=>typeof x==='string')||typeof mover!=='string')return;
      return playGoat(node,{mover,route},context.signal,()=>soundOn.current?audio.current:null);
    });
    const state={sequence,runtime,scope:''};instance.current=state;
    const reset=()=>{sequence.reset();runtime.reset(null);};
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)');motion.addEventListener('change',reset);
    const visibility=()=>{if(document.visibilityState==='hidden')reset();};document.addEventListener('visibilitychange',visibility);
    return()=>{instance.current=null;motion.removeEventListener('change',reset);document.removeEventListener('visibilitychange',visibility);sequence.reset();runtime.dispose();};
  },[root,audio]);
  useEffect(()=>{
    const state=instance.current;if(!state)return;
    if(!snapshot.authorized||snapshot.voting||!enabled||!['opening','playing'].includes(snapshot.phase)||document.visibilityState==='hidden'){
      state.sequence.reset();state.runtime.reset(null);return;
    }
    const scope=JSON.stringify([snapshot.scope,snapshot.round,snapshot.attempt]);
    if(state.scope!==scope){state.scope=scope;state.sequence.reset();state.runtime.reset(null);}
    const trigger=state.sequence.accept(snapshot,events);
    if(!trigger)return;
    state.runtime.reset(snapshot.activity,snapshot.revision-1);
    state.runtime.accept(snapshot.activity,snapshot.revision,[{activity_id:snapshot.activity,revision:snapshot.revision,ordinal:0,kind:'domino_goat',payload:{mover:trigger.mover,route:trigger.route}}]);
  },[snapshot,events,enabled]);
}
