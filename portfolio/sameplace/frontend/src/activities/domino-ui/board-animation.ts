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
