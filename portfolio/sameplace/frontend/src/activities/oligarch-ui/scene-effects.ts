/** Decorative effects using the shared revision/ordinal runtime. */
import {AnimationRuntime,type AnimationContext,type SceneEvent} from "../animation-runtime";
import {currentDice,currentDraw,movementRoute,routeKeyframes,type Frame,type ScenePacket} from "./scene-model";

export type SceneFrame = {previous:Frame|null;current:Frame;events:readonly ScenePacket[]};

export async function playEffect(node:HTMLElement|null,frames:Keyframe[],duration:number,signal:AbortSignal):Promise<void> {
  if(!node||!frames.length||signal.aborted||typeof node.animate!=="function")return;
  let effect:Animation;
  try{effect=node.animate(frames,{duration,easing:"linear",fill:"none"});}catch{return;}
  const cancel=()=>effect.cancel();
  signal.addEventListener("abort",cancel,{once:true});
  try{if(signal.aborted)cancel();await effect.finished;}catch{/* Superseded by a new authoritative revision. */}
  finally{signal.removeEventListener("abort",cancel);}
}

export function installSceneEffects(runtime:AnimationRuntime,read:()=>SceneFrame|null){
  const frameFor=(event:SceneEvent)=>{const f=read();return f?.current.activityId===event.activity_id&&f.current.revision===event.revision?f:null;};
  const pulse=(name:string,ctx:AnimationContext,duration=280)=>playEffect(ctx.anchor(name),[{transform:"scale(1)"},{transform:"scale(1.06)",offset:.45},{transform:"scale(1)"}],duration,ctx.signal);
  for(const kind of ["order_roll","rolled","jail_roll","utility_roll"]){
    runtime.register(kind,(event,ctx)=>{
      const f=frameFor(event);if(!f)return;
      const dice=currentDice(f.current,f.events);
      if(dice?.kind!==event.kind||dice.seat!==event.payload.seat)return;
      const args=event.payload.args;
      if(!Array.isArray(args)||args[0]!==dice.values[0]||args[1]!==dice.values[1])return;
      return playEffect(ctx.anchor("oligarch.dice"),[{transform:"translateY(0) rotate(0deg)"},{transform:"translateY(-5px) rotate(-6deg)",offset:.32},{transform:"translateY(0) rotate(4deg)",offset:.65},{transform:"translateY(0) rotate(0deg)"}],700,ctx.signal);
    });
  }
  runtime.register("moved",async(event,ctx)=>{
    const f=frameFor(event);if(!f||ctx.signal.aborted)return;
    const route=movementRoute(f.previous,f.current,event,f.events),layer=ctx.anchor("oligarch.motion");
    if(!layer||!route.length||typeof layer.animate!=="function")return;
    const marker=layer.ownerDocument.createElement("span");
    marker.dataset.oligarchTravel="true";
    marker.setAttribute("aria-hidden","true");
    const index=f.current.board.players.findIndex(p=>p.seat===event.payload.seat);
    marker.style.setProperty("--travel-color",`hsl(${(index*137.508+33)%360} 60% 48%)`);
    layer.appendChild(marker);
    try{await playEffect(marker,routeKeyframes(f.current.board.cells.length,route),Math.min(1800,(route.length-1)*115),ctx.signal);}
    finally{marker.remove();}
  });
  runtime.register("card_drawn",(event,ctx)=>{
    const f=frameFor(event);if(!f)return;
    const draw=currentDraw(f.current,f.events),args=event.payload.args;
    if(!draw||draw.seat!==event.payload.seat||!Array.isArray(args)||draw.card!==args[1])return;
    return playEffect(ctx.anchor("oligarch.card"),[{opacity:.65,transform:"rotateY(-50deg)"},{opacity:1,transform:"rotateY(0deg)"}],500,ctx.signal);
  });
  for(const kind of ["paid","salary","purchased","counter_penalty","trade_completed","bankrupt"]){
    runtime.register(kind,(event,ctx)=>{
      const f=frameFor(event),seat=event.payload.seat;
      if(!f||typeof seat!=="string"||!f.current.board.players.some(p=>p.seat===seat))return;
      return pulse(`oligarch.cash.${seat}`,ctx);
    });
  }
  for(const kind of ["auction_requested","auction_bid","auction_won","auction_unsold","building_auction_requested"]){
    runtime.register(kind,(event,ctx)=>{if(frameFor(event))return pulse("oligarch.auction",ctx);});
  }
}
