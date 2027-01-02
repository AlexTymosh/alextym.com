// Real Chromium + actual Canvas renderer, projection parser and RealtimeChannel.
// Replay real server-engine fixtures; the send function is intentionally synthetic.
// No Firestore, production room admission, live socket or AV claim.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url)),src=resolve(root,"portfolio/sameplace/frontend/src");
const host=createRequire(resolve(root,"frontend/package.json")),out=mkdtempSync(join(tmpdir(),"sameplace-captains-browser-"));
let html;
try{
  execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--skipLibCheck","--target","ES2020","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"activities/battle-of-captains-ui/board-view.ts"),join(src,"activities/battle-of-captains-ui/pixi-renderer.ts"),join(src,"activities/realtime-channel.ts")]);
  const files={effects:"activities/battle-of-captains-ui/visual-effects.js",surface:"activities/battle-of-captains-ui/surface-lifecycle.js",pixiRenderer:"activities/battle-of-captains-ui/pixi-renderer.js",art:"activities/battle-of-captains-ui/maritime-art.js",projection:"activities/battle-of-captains-ui/projection.js",ownership:"activities/battle-of-captains-ui/ownership-wire.js",model:"activities/battle-of-captains-ui/board-model.js",view:"activities/battle-of-captains-ui/board-view.js",channel:"activities/realtime-channel.js"};
  const deps={effects:{"./maritime-art":"art"},surface:{},pixiRenderer:{"pixi.js":"pixiLib","./maritime-art":"art"},art:{},projection:{"./ownership-wire":"ownership"},ownership:{},model:{"./projection":"projection","./maritime-art":"art"},view:{"./board-model":"model","./maritime-art":"art","./surface-lifecycle":"surface","./visual-effects":"effects"},channel:{}};
  const definitions=Object.entries(files).map(([id,path])=>`${JSON.stringify(id)}:[function(module,exports,require){\n${readFileSync(join(out,path),"utf8")}\n},${JSON.stringify(deps[id])}]`).join(",\n");
  const fixture=JSON.parse(readFileSync(resolve(root,"portfolio/sameplace/tests/captains-board.fixture.json"),"utf8"));
  html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Captains board verification</title><style>body{margin:20px;background:#edf1ed;font:16px system-ui}#board{max-width:1100px;margin:auto}#outside{margin:10px}</style></head><body><button id="outside">Outside board</button><main id="board"></main><script>
const definitions={${definitions}},cache={};
function load(id){if(id==="pixiLib")return globalThis.PIXI;if(cache[id])return cache[id].exports;const [fn,deps]=definitions[id]??[];if(!fn)throw Error('Unknown module '+id);const m={exports:{}};cache[id]=m;fn(m,m.exports,key=>load(deps[key]));return m.exports;}
const frames=${JSON.stringify(fixture)};
const {RealtimeChannel}=load('channel'),{mountCaptainsBoard}=load('view');
const scope={room:'room',meeting:'meeting',connection:'conn',space:'space',activity:'activity',roomRevision:1,activityRevision:1};
const sent=[];let mounted;const channel=new RealtimeChannel(frame=>{sent.push(frame);return true;},()=>mounted?.update());
let poses=[];channel.setScope(scope);channel.attach();mounted=mountCaptainsBoard(document.getElementById('board'),'activity',channel,value=>{poses=value;});
const board=document.querySelector('canvas'),ctx=board.getContext('2d'),root=document.getElementById('board');
const snapshot=(projection,extra={})=>({type:'activity.realtime.snapshot',activity_id:'activity',epoch:'epoch',tick:projection.tick,phase:'running',role:'player',seat:0,generation:1,ack:-1,projection,...extra});
const next=()=>new Promise(requestAnimationFrame),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let assertions=0;const check=(value,message)=>{if(!value)throw Error(message);assertions++;};
async function until(fn,message){const deadline=performance.now()+1500;while(!fn()){if(performance.now()>deadline)throw Error(message);await next();}}
const inputs=()=>sent.filter(x=>x.type==='activity.realtime.input');
const key=(type,code,repeat=false)=>board.dispatchEvent(new KeyboardEvent(type,{code,repeat,bubbles:true,cancelable:true}));
const alpha=()=>ctx.getImageData(Math.floor(board.width/2),Math.floor(board.height/2),1,1).data[3];
window.showFixture=(index=1)=>channel.receive(snapshot(frames[index]));
window.runChecks=async()=>{
  channel.receive(snapshot({...frames[1],owners:"d1:"+frames[1].owners.map(owner=>String(owner+2)).join("")}));await next();await next();
  check(alpha()===255,'real board painted');check(root.children[2].children.length===8,'eight score rows');
  check(root.textContent.includes('1:58'),'authoritative timer');
  check(poses.length===frames[1].boats.filter(b=>b.bot===null&&b.status==='alive').length,'poses only for living human boats');
  check(poses.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.size>=26&&p.size<=48),'finite CSS avatar geometry');
  const {MOTIFS,MARITIME_COLORS,exposedEdges,paintTerrain,paintNet,paintVessel}=load("art");
  check(MOTIFS.length===8&&new Set(MOTIFS).size===8&&new Set(MARITIME_COLORS).size===8,"distinct maritime seat identities");
  const small={width:4,height:4,owners:[0,0,-1,-1,...Array(12).fill(-1)],protected:[]};
  check(exposedEdges(small,0).length===6,"only exposed territory edges");
  const artCanvas=document.createElement("canvas");artCanvas.width=artCanvas.height=64;const artCtx=artCanvas.getContext("2d");artCtx.scale(16,16);
  const before=JSON.stringify(small);paintTerrain(artCtx,small);const firstPixel=Array.from(artCtx.getImageData(8,8,1,1).data);
  check(JSON.stringify(small)===before,"art never mutates ownership");small.owners[0]=1;paintTerrain(artCtx,small);
  check(firstPixel.join(",")!==Array.from(artCtx.getImageData(8,8,1,1).data).join(","),"changed ownership repaints");
  artCtx.clearRect(0,0,4,4);paintNet(artCtx,{seat:1,heading:0,protected_ticks:0,anchor:0,path:[1],position:[896,128],suspended:true},4);
  check(artCtx.getImageData(56,8,1,1).data[3]===0&&artCtx.getImageData(24,8,1,1).data[3]>0,"suspended net stops at its endpoint");
  const textureCanvas=document.createElement("canvas");textureCanvas.width=384;textureCanvas.height=192;const textureCtx=textureCanvas.getContext("2d",{willReadFrequently:true});textureCtx.scale(16,16);
  const textured={width:24,height:12,owners:Array.from({length:288},(_,i)=>Math.floor((i%24)/3)),protected:[]};
  for(let y=4;y<7;y++)for(let x=10;x<13;x++)textured.owners[y*24+x]=-2;
  textured.owners[3*24+1]=-1;
  const materialBefore=JSON.stringify(textured);
  paintTerrain(textureCtx,textured);const materialA=textureCtx.getImageData(0,0,384,192).data;
  paintTerrain(textureCtx,textured);const materialB=textureCtx.getImageData(0,0,384,192).data;
  check(materialA.every((v,i)=>v===materialB[i]),"material repaint is deterministic within the browser");
  const coast=document.createElement("canvas");coast.width=384;coast.height=192;
  const base=coast.getContext("2d",{willReadFrequently:true});base.scale(16,16);load("art").paintCoast(base,textured);
  paintTerrain(textureCtx,textured,coast);
  const cachedMaterial=textureCtx.getImageData(0,0,384,192).data;
  check(materialA.every((v,i)=>v===cachedMaterial[i]),"cached coast preserves water, land and territory pixels");
  check(JSON.stringify(textured)===materialBefore,"all eight materials and island preserve input grid");
  check(materialB.every((v,i)=>i%4!==3||v===255),"terrain remains opaque even at pattern cut-outs");
  const samples=Array.from({length:8},(_,seat)=>Array.from(textureCtx.getImageData((seat*3+1.5)*16,16,1,1).data).join(","));
  check(new Set(samples).size===8,"eight distinct rendered seat colours");
  for(let seat=0;seat<8;seat++)for(let heading=0;heading<16;heading++){
    const vessel=document.createElement("canvas");vessel.width=vessel.height=128;const vc=vessel.getContext("2d");vc.setTransform(32,0,0,32,64,64);
    paintVessel(vc,{seat,heading,protected_ticks:0},[0,0],false);
    const rgba=vc.getImageData(0,0,128,128).data;
    if(rgba[4*(64*128+64)+3]===0||rgba[3]!==0||rgba[4*(128*128-1)+3]!==0)throw Error("invalid vessel alpha or pivot");
  }
  check(true,"all 128 vessel variants render with transparent corners and occupied centre");
  const pixelCap=board.width*board.height;check(pixelCap<=2400000,'bounded canvas backing store');
  board.focus();key('keydown','KeyW');await until(()=>inputs().length===1,'keyboard input missing');
  check(inputs()[0].payload.heading===12&&inputs()[0].seq===0,'keyboard heading and seq');
  key('keyup','KeyW');await sleep(55);key('keydown','Space');await until(()=>inputs().length===2,'boost missing');
  check(inputs()[1].payload.boost===true,'boost payload');key('keydown','Space',true);await sleep(60);check(inputs().length===2,'repeat boost suppressed');
  channel.receive(snapshot(frames[2],{phase:'paused'}));key('keydown','KeyA');await sleep(70);check(inputs().length===2,'pause input blocked');
  channel.receive(snapshot(frames[2],{generation:2}));await sleep(70);check(inputs().length===2,'no old steering after generation change');
  const rect=board.getBoundingClientRect(),p=frames[2].boats[0].position,scale=Math.min(rect.width/frames[2].width,rect.height/frames[2].height),x=(rect.width-frames[2].width*scale)/2+p[0]/256*scale,y=(rect.height-frames[2].height*scale)/2+p[1]/256*scale;
  const east=p[0]/256<frames[2].width-2;
  board.dispatchEvent(new PointerEvent('pointerdown',{clientX:rect.left+x+(east?scale:-scale),clientY:rect.top+y,bubbles:true}));
  await until(()=>inputs().length===3,'pointer steering missing');check(inputs()[2].payload.heading===(east?0:8)&&inputs()[2].seq===0,'pointer direction and generation reset');
  document.getElementById('outside').focus();key('keydown','KeyS');await sleep(60);check(inputs().length===3,'unfocused board input blocked');
  channel.setScope({...scope,roomRevision:2});mounted.update();check(alpha()===0&&root.children[2].children.length===0,'revocation clears old board immediately');check(poses.length===0,'revocation clears avatar poses immediately');
  const source=frames[3],summary={tick:source.tick,remaining_ticks:source.remaining_ticks,areas:source.boats.map(b=>b.area),boats:source.boats.map(b=>({seat:b.seat,status:b.status,kills:b.kills}))};
  channel.receive({type:'activity.realtime.snapshot',activity_id:'activity',epoch:'epoch',tick:summary.tick,phase:'running',role:'spectator',projection:summary});await next();
  check(alpha()===0&&root.children[2].children.length===8,'summary displays scores without map');check(poses.length===0,'summary has no moving avatar poses');
  board.focus();key('keydown','KeyD');await sleep(60);check(inputs().length===3,'spectator input blocked');
  channel.receive({type:'activity.realtime.unavailable',activity_id:'activity',code:'REALTIME_REVOKED'});check(root.children[2].children.length===0,'definitive denial clears scores');
  mounted.dispose();check(root.children.length===0,'dispose removes DOM');
  const external=mountCaptainsBoard(root,'activity',channel,()=>{},{externalHud:true,help:'localized help',boardLabel:'localized board'});
  check(getComputedStyle(root.children[0]).display==='none'&&getComputedStyle(root.children[2]).display==='none','external HUD has no duplicate legacy panel');
  check(root.querySelector('canvas').getAttribute('aria-label')==='localized board'&&root.children[3].textContent==='localized help','external HUD localizes board controls');
  external.dispose();check(root.children.length===0,'external HUD teardown');
  // Actual board DOM, a separate channel, and authoritative fixture mutations.
  let helmMount;
  const helmChannel=new RealtimeChannel(()=>true,()=>helmMount?.update());
  helmChannel.setScope(scope);helmChannel.attach();
  helmMount=mountCaptainsBoard(root,'activity',helmChannel,()=>{},{externalHud:true,helmLabel:'Boat status',translateHelm:(key,count)=>key+(count===undefined?'':':'+count)});
  const helmNode=root.querySelector('[data-captains-helm]');
  const helmHas=(key,count)=>Array.from(helmNode.children).some(n=>n.dataset.helmStatus===key&&(count===undefined||n.textContent===key+':'+count));
  check(helmNode.hidden&&helmNode.textContent==='', 'helm starts without authority');
  const live=JSON.parse(JSON.stringify(frames[1]));
  const mine=live.boats[0];Object.assign(mine,{remaining_lives:3,boost_ticks:0,cooldown_ticks:0,protected_ticks:0,suspended:false});
  const sendHelm=(extra={})=>{live.tick++;helmChannel.receive(snapshot(JSON.parse(JSON.stringify(live)),{...extra}));};
  sendHelm();check(!helmNode.hidden&&helmHas('lives',3)&&helmHas('boost_ready'),'own helm displays lives and boost readiness');
  Object.assign(mine,{boost_ticks:60,cooldown_ticks:300});sendHelm();check(helmHas('boost_active',2)&&!helmHas('boost_cooldown'),'active boost has priority');
  mine.boost_ticks=0;mine.cooldown_ticks=31;sendHelm();check(helmHas('boost_cooldown',2),'authoritative cooldown');
  Object.assign(mine,{protected_ticks:90,suspended:true});sendHelm();check(helmHas('protected',3)&&helmHas('net_suspended')&&helmHas('boost_blocked'),'shield and guest net visible');
  Object.assign(mine,{protected_ticks:0,cooldown_ticks:0,suspended:false});sendHelm({phase:'paused'});check(helmHas('paused')&&!helmHas('boost_ready'),'pause suppresses boost readiness');
  sendHelm();root.inert=true;await next();await next();check(helmHas('transition')&&!helmHas('boost_ready'),'pending transition suppresses readiness without new snapshot');
  root.inert=false;await next();await next();check(helmHas('boost_ready')&&!helmHas('transition'),'transition clears without remount');
  const prevWidth=root.style.width;root.style.width='300px';await next();check(helmNode.scrollWidth<=helmNode.clientWidth,'helm wraps in narrow container');root.style.width=prevWidth;
  Object.assign(mine,{status:'respawning',position:null,remaining_lives:2,respawn_ticks:121});sendHelm();check(helmHas('lives',2)&&helmHas('respawn',5)&&!helmHas('boost_ready'),'respawn countdown');
  mine.respawn_ticks=0;sendHelm();check(helmHas('respawn_wait')&&!helmHas('boost_ready'),'zero timer waits for alive confirmation');
  helmChannel.receive({type:'activity.realtime.snapshot',activity_id:'activity',epoch:'epoch',tick:++live.tick,phase:'running',role:'spectator',projection:{tick:live.tick,remaining_ticks:live.remaining_ticks,areas:live.boats.map(b=>b.area),boats:live.boats.map(b=>({seat:b.seat,status:b.status,kills:b.kills}))}});
  check(helmNode.hidden&&helmNode.textContent==='','spectator summary clears own helm');
  helmChannel.setScope(null);check(helmNode.hidden&&helmNode.textContent==='','revocation retains no helm data');
  helmMount.dispose();check(root.children.length===0,'helm teardown');
  // Desktop height depends on the real header and the constrained room workspace.
  const room=document.createElement('section');room.dataset.activityWorkspace='true';room.style.cssText='box-sizing:border-box;height:680px;overflow:auto;padding:8px;border:1px solid transparent;';
  const toolbar=document.createElement('div');toolbar.style.height='280px';
  const layoutRoot=document.createElement('div');room.append(toolbar,layoutRoot);root.append(room);window.scrollTo(0,0);
  let layoutMount;const layoutChannel=new RealtimeChannel(()=>true,()=>layoutMount?.update());layoutChannel.setScope(scope);layoutChannel.attach();
  layoutMount=mountCaptainsBoard(layoutRoot,'activity',layoutChannel,()=>{},{externalHud:true});
  layoutChannel.receive(snapshot(frames[1]));await next();await next();
  const layoutCanvas=layoutRoot.querySelector('canvas[tabindex="0"]'),layoutHelp=layoutRoot.querySelector('[data-captains-help]');
  const roomBottom=()=>room.getBoundingClientRect().top+room.clientTop+room.clientHeight-8;
  check(layoutCanvas.getBoundingClientRect().height>=160&&layoutHelp.getBoundingClientRect().bottom<=roomBottom()+1,'desktop map and help fit constrained room');
  const tallHudHeight=layoutCanvas.getBoundingClientRect().height;toolbar.style.height='120px';await next();await next();
  check(layoutCanvas.getBoundingClientRect().height>tallHudHeight+100&&layoutHelp.getBoundingClientRect().bottom<=roomBottom()+1,'map grows when header gets shorter');
  const expandedHeight=layoutCanvas.getBoundingClientRect().height;toolbar.style.height='280px';await next();await next();
  check(layoutCanvas.getBoundingClientRect().height<expandedHeight-100&&layoutHelp.getBoundingClientRect().bottom<=roomBottom()+1,'map shrinks again without remount');
  layoutMount.dispose();room.remove();check(layoutRoot.children.length===0,'layout teardown');
  return {assertions,inputs:inputs().length,boardPixels:pixelCap};
};
window.runPixiChecks=async()=>{
  mounted.dispose();
  const {createPixiSurface}=load('pixiRenderer');
  const messages=[];let renderer;const gpuChannel=new RealtimeChannel(value=>{messages.push(value);return true;},()=>renderer?.update());
  gpuChannel.setScope(scope);gpuChannel.attach();
  let gpuPoses=[],effectPainted=false;renderer=mountCaptainsBoard(root,'activity',gpuChannel,value=>{gpuPoses=value;},{loadSurface:async canvas=>{const surface=await createPixiSurface(canvas);return {...surface,draw:frame=>{surface.draw(frame);if(frame.effects.length>=2)effectPainted=true;}};}});
  const input=root.querySelector('canvas');
  gpuChannel.receive(snapshot(frames[1]));
  const deadline=performance.now()+12000;
  while(root.dataset.captainsRenderer!=='pixi-webgl'){if(performance.now()>deadline)throw Error('Actual Pixi WebGL did not initialize');await next();}
  const gpu=root.querySelector('[data-captains-pixi]');
  check(!!gpu&&gpu!==input&&getComputedStyle(gpu).pointerEvents==='none','GPU surface leaves input ownership unchanged');
  check(gpu.width===input.width&&gpu.height===input.height&&gpu.width*gpu.height<=2400000,'GPU pixel budget and fit match input');
  check(!!(gpu.getContext('webgl2')||gpu.getContext('webgl')),'actual WebGL context');
  const fixture=frames[1],rect=input.getBoundingClientRect(),scale=Math.min(rect.width/fixture.width,rect.height/fixture.height);
  const sample=fixture.owners.findIndex((owner,i)=>owner===-1&&i%fixture.width>2&&i%fixture.width<fixture.width-3&&Math.floor(i/fixture.width)>2&&Math.floor(i/fixture.width)<fixture.height-3&&fixture.boats.every(b=>!b.path.includes(i)&&(!b.position||Math.hypot(b.position[0]/256-(i%fixture.width+.5),b.position[1]/256-(Math.floor(i/fixture.width)+.5))>3)));
  check(sample>=0,'fixture contains a clear water sample');
  const sx=Math.floor(rect.left+(rect.width-fixture.width*scale)/2+(sample%fixture.width+.5)*scale),sy=Math.floor(rect.top+(rect.height-fixture.height*scale)/2+(Math.floor(sample/fixture.width)+.5)*scale);
  check(await window.sampleCaptainsWater(sx,sy),'actual composited WebGL water pixels');
  check(gpuPoses.length===frames[1].boats.filter(b=>b.bot===null&&b.status==='alive').length,'GPU frame preserves avatar poses');
  // Synthetic counter delta exercises the real installed compositor, not a live capture.
  const feedbackFrame=structuredClone(fixture),feedbackBoat=feedbackFrame.boats.find(b=>b.status==='alive');
  check(!!feedbackBoat,'alive boat for feedback fixture');feedbackBoat.kills++;feedbackBoat.boost_ticks=10;
  feedbackFrame.tick++;feedbackFrame.remaining_ticks=Math.max(0,feedbackFrame.remaining_ticks-1);
  gpuChannel.receive(snapshot(feedbackFrame));
  await until(()=>effectPainted,'Pixi did not draw authorized feedback rings');
  check(root.dataset.captainsRenderer==='pixi-webgl','feedback retains actual Pixi surface');
  input.focus();input.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyW',bubbles:true,cancelable:true}));
  await until(()=>messages.some(x=>x.type==='activity.realtime.input'&&x.payload.heading===12),'GPU keyboard input missing');
  const inputCount=messages.filter(x=>x.type==='activity.realtime.input').length;
  root.inert=true;input.dispatchEvent(new KeyboardEvent('keydown',{code:'Space',bubbles:true,cancelable:true}));await sleep(80);
  check(messages.filter(x=>x.type==='activity.realtime.input').length===inputCount,'pending departure inert fence suppresses input');
  root.inert=false;input.focus();await sleep(80);
  check(messages.filter(x=>x.type==='activity.realtime.input').length===inputCount,'no steering replay after inert fence');
  gpuChannel.setScope({...scope,roomRevision:2});renderer.update();
  check(getComputedStyle(gpu).visibility==='hidden'&&!root.dataset.captainsRenderer&&gpuPoses.length===0,'GPU revocation hides prior frame synchronously');
  check(input.getContext('2d').getImageData(0,0,1,1).data[3]===0,'fallback buffer cleared on revocation');
  gpuChannel.receive(snapshot(frames[2],{generation:2}));
  await until(()=>root.dataset.captainsRenderer==='pixi-webgl','GPU did not resume after new authorization');
  // Exercise the actual loss handler. The browser context is not deliberately lost
  // in CI: the synthetic event deterministically tests application fallback.
  gpu.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));
  check(getComputedStyle(gpu).visibility==='hidden','loss hides GPU surface immediately');
  await until(()=>!root.querySelector('[data-captains-pixi]'),'GPU fallback did not dispose failed surface');
  check(input.getContext('2d').getImageData(Math.floor(input.width/2),Math.floor(input.height/2),1,1).data[3]===255,'Canvas2D paints after GPU loss');
  renderer.dispose();check(root.children.length===0,'GPU board teardown');
  let resolveLate,lateDisposed=0;
  const late=new Promise(resolve=>{resolveLate=resolve;});
  const closing=mountCaptainsBoard(root,'activity',gpuChannel,()=>{},{loadSurface:()=>late});
  await Promise.resolve();closing.dispose();resolveLate({draw(){throw Error('late renderer drawn');},clear(){},dispose(){lateDisposed++;}});
  await next();check(lateDisposed===1&&root.children.length===0,'late initialization disposed exactly once');
  return {assertions};
};

</script></body></html>`;
}finally{rmSync(out,{recursive:true,force:true});}
if(process.argv[2]==="--emit-html"){
  assert.ok(process.argv[3],"Expected output path");writeFileSync(process.argv[3],html,"utf8");
}else{
  const {chromium}=host("@playwright/test"),browser=await chromium.launch({headless:true,args:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900},deviceScaleFactor:1});
    const errors=[];page.on("pageerror",error=>errors.push(String(error)));
    await page.setContent(html);assert.deepEqual(errors,[],"Board script initialization failed");assert.equal(await page.evaluate(()=>typeof window.runChecks),"function","Board check did not initialize");const result=await page.evaluate(()=>window.runChecks());
    // The npm package's local browser build, never a runtime CDN or mock.
    const pixi=resolve(host.resolve("pixi.js"),"../../dist/pixi.min.js");
    await page.addScriptTag({path:pixi});
    assert.equal(await page.evaluate(()=>globalThis.PIXI.VERSION),"8.23.0");
    await page.exposeFunction("sampleCaptainsWater",async (x,y)=>{
      const pixel=await page.screenshot({clip:{x,y,width:1,height:1}});
      const rgba=await host("sharp")(pixel).raw().toBuffer();
      return rgba[1]>rgba[0]+25&&rgba[2]>rgba[0]+25;
    });
    const gpuResult=await page.evaluate(()=>window.runPixiChecks());
    console.log("Captains Pixi browser check passed",gpuResult);
    assert.equal(result.inputs,3);assert.deepEqual(errors,[]);console.log("Captains browser check passed",result);
  }finally{await browser.close();}
}
