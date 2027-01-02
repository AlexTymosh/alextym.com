/** Lazy WebGL compositor. The Canvas2D art remains the source of texture pixels.
 * No game authority, input handling, network, ticker, or media ownership. */
import {Application,Container,Graphics,Sprite,Texture} from "pixi.js";
import {paintNet,paintVessel} from "./maritime-art";
import type {GpuFrame,GpuSurface} from "./board-view";

const MAX_BOAT_TEXTURES=8*16;
const BOAT_PIXELS=128;
const BOAT_WORLD=4;
const MAX_PIXELS=2_400_000;
function context(canvas:HTMLCanvasElement){
  const value=canvas.getContext("2d");if(!value)throw Error("Texture canvas unavailable");return value;
}

/** Initialized only on entry to the game, on a separate non-interactive canvas.
 * The original input canvas stays mounted and is the fail-safe renderer. */
export async function createPixiSurface(input:HTMLCanvasElement):Promise<GpuSurface>{
  const root=input.parentElement;if(!root)throw Error("Board host missing");
  const canvas=document.createElement("canvas");
  canvas.dataset.captainsPixi="true";canvas.setAttribute("aria-hidden","true");
  canvas.style.cssText="position:absolute;left:0;top:0;pointer-events:none;visibility:hidden;z-index:0;background:linear-gradient(145deg,#b77b4d,#755039 50%,#523728)";
  const app=new Application();let lost=false,disposed=false;
  const onLoss=(event:Event)=>{event.preventDefault();lost=true;canvas.style.visibility="hidden";if(canvas.parentElement===root)delete root.dataset.captainsRenderer;};
  canvas.addEventListener("webglcontextlost",onLoss);
  try{
    await app.init({canvas,width:1,height:1,resolution:1,preference:["webgl"],backgroundAlpha:0,antialias:true,autoStart:false,sharedTicker:false});
  }catch(error){canvas.removeEventListener("webglcontextlost",onLoss);try{if(app.renderer)app.destroy({removeView:true},true);}catch{/* initialization may be incomplete */}throw error;}
  if(input.parentElement!==root){canvas.removeEventListener("webglcontextlost",onLoss);app.destroy({removeView:true},{children:true});throw Error("Board host was closed");}
  const world=new Container(),content=new Container(),mask=new Graphics(),rings=new Graphics(),feedback=new Graphics();
  const terrain=new Sprite(Texture.EMPTY),nets=new Sprite(Texture.EMPTY),boats=Array.from({length:8},()=>new Sprite(Texture.EMPTY));
  const boatTextures=new Map<number,Texture>();
  let terrainTexture:Texture|null=null,netTexture:Texture|null=null,terrainVersion=-1,netCanvas:HTMLCanvasElement|null=null;
  let terrainCanvas:HTMLCanvasElement|null=null;
  let lastBoard:GpuFrame["board"]|null=null,mapWidth=0,mapHeight=0,screenWidth=0,screenHeight=0;
  function hide(){canvas.style.visibility="hidden";if(canvas.parentElement===root)delete root!.dataset.captainsRenderer;}
  function releaseMap(){
    terrain.texture=Texture.EMPTY;nets.texture=Texture.EMPTY;
    terrainTexture?.destroy(true);netTexture?.destroy(true);terrainTexture=netTexture=null;terrainCanvas=null;netCanvas=null;lastBoard=null;terrainVersion=-1;
  }
  function clear(){
    if(disposed)return;hide();world.visible=false;
    releaseMap();rings.clear();feedback.clear();for(const boat of boats)boat.visible=false;
    // Visibility is the synchronous privacy boundary. No authorized pixels
    // remain on screen even if the context has already failed.
    if(!lost)app.render();
  }
  function dispose(){
    if(disposed)return;disposed=true;hide();canvas.removeEventListener("webglcontextlost",onLoss);
    try{
      releaseMap();for(const boat of boats)boat.texture=Texture.EMPTY;
      for(const texture of Array.from(boatTextures.values()))texture.destroy(true);boatTextures.clear();
    }finally{try{app.destroy({removeView:true},{children:true});}finally{canvas.remove();}}
  }
  try{
    root.appendChild(canvas);
    app.stage.addChild(world);world.addChild(content,mask);content.mask=mask;
    content.addChild(terrain,nets,feedback,rings,...boats);
    for(const boat of boats){boat.anchor.set(.5);boat.visible=false;}
    world.visible=false;
  }catch(error){try{dispose();}catch{/* fallback remains available */}throw error;}
  function vesselTexture(boat:GpuFrame["board"]["boats"][number]){
    const heading=Math.round(boat.heading)%16;
    const key=boat.seat*16+heading;let texture=boatTextures.get(key);if(texture)return texture;
    if(boatTextures.size>=MAX_BOAT_TEXTURES)throw Error("Vessel texture budget exceeded");
    const source=document.createElement("canvas");source.width=source.height=BOAT_PIXELS;
    const ctx=context(source),scale=BOAT_PIXELS/BOAT_WORLD;ctx.setTransform(scale,0,0,scale,BOAT_PIXELS/2,BOAT_PIXELS/2);
    // The local/protection ring is separate, so every seat needs at most 16 textures.
    paintVessel(ctx,{...boat,heading,protected_ticks:0},[0,0],false);
    texture=Texture.from(source,true);boatTextures.set(key,texture);return texture;
  }
  function draw(frame:GpuFrame){
    if(disposed||lost)throw Error("WebGL unavailable");
    const {board,area,w,h}=frame;
    if(screenWidth!==w||screenHeight!==h){app.renderer.resize(w,h);screenWidth=w;screenHeight=h;}
    if(mapWidth!==board.width||mapHeight!==board.height){
      mapWidth=board.width;mapHeight=board.height;mask.clear().rect(0,0,mapWidth,mapHeight).fill(0xffffff);releaseMap();
    }
    if(terrainVersion!==frame.terrainVersion||!terrainTexture){
      // Own a separate texture backing canvas. Destroying a GPU resource must
      // never mutate the Canvas2D fallback's cached terrain.
      if(!terrainCanvas||terrainCanvas.width!==frame.terrain.width||terrainCanvas.height!==frame.terrain.height){
        terrain.texture=Texture.EMPTY;terrainTexture?.destroy(true);terrainTexture=null;
        terrainCanvas=document.createElement("canvas");terrainCanvas.width=frame.terrain.width;terrainCanvas.height=frame.terrain.height;
      }
      const ctx=context(terrainCanvas);ctx.clearRect(0,0,terrainCanvas.width,terrainCanvas.height);ctx.drawImage(frame.terrain,0,0);
      if(!terrainTexture){terrainTexture=Texture.from(terrainCanvas,true);terrain.texture=terrainTexture;terrain.width=mapWidth;terrain.height=mapHeight;}
      else terrainTexture.source.update();
      terrainVersion=frame.terrainVersion;
    }
    if(lastBoard!==board||!netTexture){
      // One bounded transparent net layer per authoritative snapshot, not per animation frame.
      const density=Math.min(16,Math.floor(Math.sqrt(MAX_PIXELS/(mapWidth*mapHeight))));
      if(!netCanvas){netCanvas=document.createElement("canvas");netCanvas.width=mapWidth*density;netCanvas.height=mapHeight*density;}
      const ctx=context(netCanvas);ctx.setTransform(density,0,0,density,0,0);ctx.clearRect(0,0,mapWidth,mapHeight);
      for(const boat of board.boats)paintNet(ctx,boat,mapWidth);
      if(!netTexture){netTexture=Texture.from(netCanvas,true);nets.texture=netTexture;nets.width=mapWidth;nets.height=mapHeight;}else netTexture.source.update();
      lastBoard=board;
    }
    world.position.set(area.x,area.y);world.scale.set(area.scale);world.visible=true;
    feedback.clear();for(const r of frame.effects)feedback.circle(r.x,r.y,r.radius).stroke({width:r.width,color:r.color,alpha:r.alpha});
    rings.clear();for(const sprite of boats)sprite.visible=false;
    for(const {boat,position} of frame.vessels){
      const sprite=boats[boat.seat],texture=vesselTexture(boat);sprite.texture=texture;sprite.width=BOAT_WORLD;sprite.height=BOAT_WORLD;
      sprite.rotation=(boat.heading-Math.round(boat.heading))*Math.PI/8;
      sprite.position.set(position[0],position[1]);sprite.visible=true;
      if(frame.seat===boat.seat||boat.protected_ticks){rings.circle(position[0],position[1],.94).stroke({width:.09,color:frame.seat===boat.seat?0xfff1c8:0xffffff,alpha:frame.seat===boat.seat?1:.7});}
    }
    canvas.style.left=`${frame.css.x}px`;canvas.style.top=`${frame.css.y}px`;
    canvas.style.width=`${frame.css.width}px`;canvas.style.height=`${frame.css.height}px`;
    canvas.style.outline=document.activeElement===input?"2px solid #fff0cc":"none";canvas.style.outlineOffset="-3px";
    app.render();canvas.style.visibility="visible";root!.dataset.captainsRenderer="pixi-webgl";
  }
  return {draw,clear,dispose};
}
