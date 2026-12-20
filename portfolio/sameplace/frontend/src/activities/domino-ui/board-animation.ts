import {appendedTiles,type BoardItem} from "./board-presentation";
export type BoardSnapshot={round:string;revision:number;board:readonly BoardItem[];turn:string|null};
export function arrivalTiles(previous:BoardSnapshot|null,next:BoardSnapshot,actor:string|null){
  // The last actor is authoritative. A skipped revision can contain multiple moves;
  // never animate a guessed actor or replay the whole board after reconnect.
  if(!previous||previous.round!==next.round||next.revision!==previous.revision+1||!actor||previous.turn!==actor)return [];
  return appendedTiles(previous.board,next.board);
}
/** Local WAAPI flight overlay; existing DOM nodes stay mounted. */
export class BoardFlights{
  private running=new Map<string,()=>void>();
  cancel(){for(const stop of Array.from(this.running.values()))stop();}
  retain(tiles:readonly BoardItem[]){for(const [key,stop] of Array.from(this.running.entries()))if(!tiles.some(t=>t.tile===key))stop();}
  play(root:HTMLElement,overlay:HTMLDivElement,items:readonly BoardItem[],actor:string){
    if(typeof window==="undefined"||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const source=Array.from(root.querySelectorAll<HTMLElement>("[data-seat]")).find(e=>e.dataset.seat===actor);
    if(!source)return;const a=source.getBoundingClientRect();
    items.forEach((item,index)=>{
      if(this.running.has(item.tile))return;
      const node=Array.from(root.querySelectorAll<SVGGElement>('[data-domino-tile][data-ghost="false"]')).find(e=>e.dataset.dominoTile===item.tile);
      const face=node?.querySelector<SVGGElement>('[data-domino-art]');if(!node||!face||typeof node.animate!=="function")return;
      const b=face.getBoundingClientRect();if(b.width<2||b.height<2)return;
      const viewport=node.ownerSVGElement?.parentElement?.getBoundingClientRect();
      if(!viewport||b.left<viewport.left-1||b.right>viewport.right+1||b.top<viewport.top-1||b.bottom>viewport.bottom+1)return;
      const ns="http://www.w3.org/2000/svg",sprite=document.createElementNS(ns,"svg"),art=face.cloneNode(true) as SVGGElement;
      // Keep SVG IDs unique in the transient clone; gradients belong to this sprite.
      const ids=new Map<string,string>();const suffix=`-flight-${item.tile.replace(":","-")}`;
      for(const el of Array.from(art.querySelectorAll("[id]"))){const old=el.id;ids.set(old,old+suffix);el.id=old+suffix;}
      for(const el of [art,...Array.from(art.querySelectorAll("*"))])for(const attr of Array.from(el.attributes)){let val=attr.value;ids.forEach((id,old)=>{val=val.split(`url(#${old})`).join(`url(#${id})`);});if(val!==attr.value)el.setAttribute(attr.name,val);}
      const vertical=Number(node.dataset.direction)%2===1;
      sprite.setAttribute("viewBox","0 0 2 1");sprite.setAttribute("aria-hidden","true");sprite.setAttribute("data-domino-flight",item.tile);art.removeAttribute("transform");sprite.appendChild(art);
      const angle=Number(node.dataset.direction)*90,w=vertical?b.height:b.width,h=vertical?b.width:b.height;
      Object.assign(sprite.style,{position:"fixed",left:`${b.left+b.width/2-w/2}px`,top:`${b.top+b.height/2-h/2}px`,width:`${w}px`,height:`${h}px`,overflow:"visible",pointerEvents:"none",transformOrigin:"center",filter:"drop-shadow(0 4px 5px #20150e88)"});
      const dx=a.left+a.width/2-b.left-b.width/2,dy=a.top+a.height/2-b.top-b.height/2;
      overlay.appendChild(sprite);const previousVisibility=node.style.visibility;node.style.visibility="hidden";
      let animation:Animation;let stopped=false;
      const stop=()=>{if(stopped)return;stopped=true;animation?.cancel();sprite.remove();node.style.visibility=previousVisibility;this.running.delete(item.tile);};
      try{animation=sprite.animate([{transform:`translate(${dx}px,${dy}px) rotate(${angle-7}deg) scale(1.12)`},{transform:`translate(${dx*.25}px,${dy*.25-12}px) rotate(${angle+3}deg) scale(1.04)`,offset:.72},{transform:`translate(0px,0px) rotate(${angle}deg) scale(1)`}],{duration:760,delay:index*70,easing:"cubic-bezier(.2,.68,.25,1)",fill:"both"});}
      catch{stop();return;}
      this.running.set(item.tile,stop);animation.onfinish=stop;animation.oncancel=stop;
    });
  }
}

export type StockSnapshot={scope:string;activity:string;revision:number;round:number;attempt:number;phase:string;stock:number};
type StockEvent={activity_id:string;revision:number;kind:string;payload:Record<string,unknown>};
/** Public visual transfer only. No tile values, private slots or command replay. */
export function confirmedStockTransfer(previous:StockSnapshot|null,next:StockSnapshot,events:readonly StockEvent[]){
  if(!previous||previous.scope!==next.scope||previous.activity!==next.activity||previous.round!==next.round||previous.attempt!==next.attempt||next.revision!==previous.revision+1||previous.stock<0||next.stock<0)return null;
  const exact=events.filter(e=>e.activity_id===next.activity&&e.revision===next.revision&&['draw','opening_draw','deal_pick'].includes(e.kind)&&e.payload.round_no===next.round&&e.payload.deal_attempt===next.attempt);
  if(exact.length!==1)return null;
  const {stock_actor:actor,stock_taken:count}=exact[0].payload;
  return typeof actor==='string'&&/^seat_[0-9]+$/.test(actor)&&typeof count==='number'&&Number.isSafeInteger(count)&&count>0&&count<=28&&previous.stock-next.stock===count?{actor,count}:null;
}
/** Capture geometry of face-down stock from the previous committed projection. */
export class StockFlights{
  private previous:StockSnapshot|null=null;
  private stock=new Map<string,DOMRect>();
  private running=new Set<()=>void>();
  reset(){this.cancel();this.previous=null;this.stock.clear();}
  cancel(){for(const stop of Array.from(this.running))stop();}
  private play(root:HTMLElement,source:DOMRect,target:DOMRect,hand=false,delay=0){
    if(source.width<2||source.height<2||target.width<2||target.height<2)return;
    const sprite=document.createElement('div');sprite.setAttribute('aria-hidden','true');sprite.setAttribute(hand?'data-stock-gather-hand':'data-stock-flight','true');
    const bounds=root.getBoundingClientRect(),scaleX=bounds.width/Math.max(1,root.offsetWidth),scaleY=bounds.height/Math.max(1,root.offsetHeight);
    if(!Number.isFinite(scaleX)||!Number.isFinite(scaleY)||scaleX<=0||scaleY<=0)return;
    const sx=(source.left+source.width/2-bounds.left)/scaleX,sy=(source.top+source.height/2-bounds.top)/scaleY,tx=(target.left+target.width/2-bounds.left)/scaleX,ty=(target.top+target.height/2-bounds.top)/scaleY;
    const w=hand?Math.max(80,source.width*2/scaleX):source.width/scaleX,h=hand?w*2/3:source.height/scaleY;
    Object.assign(sprite.style,{position:'absolute',left:`${sx-w/2}px`,top:`${sy-h/2}px`,width:`${w}px`,height:`${h}px`,zIndex:'31',pointerEvents:'none',boxSizing:'border-box',...(hand?{}:{background:'linear-gradient(145deg,#554537,#261b16)',border:'2px solid #c8b9a0',borderRadius:'4px',boxShadow:'0 4px 8px #20150e88'})});
    root.appendChild(sprite);let animation:Animation|undefined;let stopped=false;
    const stop=()=>{if(stopped)return;stopped=true;animation?.cancel();sprite.remove();this.running.delete(stop);};
    this.running.add(stop);
    try{animation=sprite.animate([{transform:'translate(0px,0px) rotate(0deg)',opacity:1},{transform:`translate(${(tx-sx)*.64}px,${(ty-sy)*.64-22}px) rotate(-12deg)`,opacity:1,offset:.68},{transform:`translate(${tx-sx}px,${ty-sy}px) rotate(0deg) scale(.65)`,opacity:0}],{duration:hand?1000:620,delay,easing:'cubic-bezier(.2,.68,.25,1)',fill:'both'});void animation.finished.then(stop,stop);}catch{stop();}
  }
  accept(root:HTMLElement,next:StockSnapshot,events:readonly StockEvent[]){
    if(document.visibilityState==='hidden'||window.matchMedia('(prefers-reduced-motion: reduce)').matches){this.reset();return;}
    const current=new Map(Array.from(root.querySelectorAll<HTMLElement>('[data-stock-slot]')).map(node=>[node.dataset.stockSlot??'',node.getBoundingClientRect()]));
    const previous=this.previous,old=this.stock;
    if(previous&&previous.scope===next.scope&&previous.activity===next.activity&&next.revision<previous.revision)return;
    this.previous=next;this.stock=current;
    if(!previous||previous.scope!==next.scope||previous.activity!==next.activity||previous.round!==next.round||previous.attempt!==next.attempt){this.cancel();return;}
    if(next.revision===previous.revision)return;
    this.cancel();
    const transfer=confirmedStockTransfer(previous,next,events);
    if(transfer){
      const avatar=Array.from(root.querySelectorAll<HTMLElement>('[data-seat]')).find(node=>node.dataset.seat===transfer.actor);
      const sources=Array.from(old.entries()).filter(([slot])=>!current.has(slot)).map(([,rect])=>rect);
      if(avatar&&sources.length===transfer.count){const target=avatar.getBoundingClientRect();sources.forEach((rect,i)=>this.play(root,rect,target,false,i*65));}
    }
    // The remaining actual pile is already docked. Animate only decorative
    // copies and the existing hand artwork; never hide or move input targets.
    if(next.revision===previous.revision+1&&previous.phase==='dealing'&&['opening','opening_draw','playing'].includes(next.phase)&&next.stock>0){
      const retained=Array.from(current.entries()).filter(([slot])=>old.has(slot));
      const first=retained[0];
      if(first){this.play(root,old.get(first[0])!,first[1],true);retained.forEach(([slot,target],i)=>this.play(root,old.get(slot)!,target,false,Math.min(280,i*22)));}
    }
  }
}
