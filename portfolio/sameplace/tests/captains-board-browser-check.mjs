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
  execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES2020","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"activities/battle-of-captains-ui/board-view.ts"),join(src,"activities/realtime-channel.ts")]);
  const files={art:"activities/battle-of-captains-ui/maritime-art.js",projection:"activities/battle-of-captains-ui/projection.js",model:"activities/battle-of-captains-ui/board-model.js",view:"activities/battle-of-captains-ui/board-view.js",channel:"activities/realtime-channel.js"};
  const deps={art:{},projection:{},model:{"./projection":"projection","./maritime-art":"art"},view:{"./board-model":"model","./maritime-art":"art"},channel:{}};
  const definitions=Object.entries(files).map(([id,path])=>`${JSON.stringify(id)}:[function(module,exports,require){\n${readFileSync(join(out,path),"utf8")}\n},${JSON.stringify(deps[id])}]`).join(",\n");
  const fixture=JSON.parse(readFileSync(resolve(root,"portfolio/sameplace/tests/captains-board.fixture.json"),"utf8"));
  html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Captains board verification</title><style>body{margin:20px;background:#edf1ed;font:16px system-ui}#board{max-width:1100px;margin:auto}#outside{margin:10px}</style></head><body><button id="outside">Outside board</button><main id="board"></main><script>
const definitions={${definitions}},cache={};
function load(id){if(cache[id])return cache[id].exports;const [fn,deps]=definitions[id]??[];if(!fn)throw Error('Unknown module '+id);const m={exports:{}};cache[id]=m;fn(m,m.exports,key=>load(deps[key]));return m.exports;}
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
  channel.receive(snapshot(frames[1]));await next();await next();
  check(alpha()===255,'real board painted');check(root.children[2].children.length===8,'eight score rows');
  check(root.textContent.includes('1:58'),'authoritative timer');
  check(poses.length===frames[1].boats.filter(b=>b.bot===null&&b.status==='alive').length,'poses only for living human boats');
  check(poses.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.size>=26&&p.size<=48),'finite CSS avatar geometry');
  const {MOTIFS,MARITIME_COLORS,exposedEdges,paintTerrain,paintNet}=load("art");
  check(MOTIFS.length===8&&new Set(MOTIFS).size===8&&new Set(MARITIME_COLORS).size===8,"distinct maritime seat identities");
  const small={width:4,height:4,owners:[0,0,-1,-1,...Array(12).fill(-1)],protected:[]};
  check(exposedEdges(small,0).length===6,"only exposed territory edges");
  const artCanvas=document.createElement("canvas");artCanvas.width=artCanvas.height=64;const artCtx=artCanvas.getContext("2d");artCtx.scale(16,16);
  const before=JSON.stringify(small);paintTerrain(artCtx,small);const firstPixel=Array.from(artCtx.getImageData(8,8,1,1).data);
  check(JSON.stringify(small)===before,"art never mutates ownership");small.owners[0]=1;paintTerrain(artCtx,small);
  check(firstPixel.join(",")!==Array.from(artCtx.getImageData(8,8,1,1).data).join(","),"changed ownership repaints");
  artCtx.clearRect(0,0,4,4);paintNet(artCtx,{seat:1,heading:0,protected_ticks:0,anchor:0,path:[1],position:[896,128],suspended:true},4);
  check(artCtx.getImageData(56,8,1,1).data[3]===0&&artCtx.getImageData(24,8,1,1).data[3]>0,"suspended net stops at its endpoint");
  const pixelCap=board.width*board.height;check(pixelCap<=2400000,'bounded canvas backing store');
  board.focus();key('keydown','KeyW');await until(()=>inputs().length===1,'keyboard input missing');
  check(inputs()[0].payload.heading===12&&inputs()[0].seq===0,'keyboard heading and seq');
  key('keyup','KeyW');await sleep(55);key('keydown','Space');await until(()=>inputs().length===2,'boost missing');
  check(inputs()[1].payload.boost===true,'boost payload');key('keydown','Space',true);await sleep(60);check(inputs().length===2,'repeat boost suppressed');
  channel.receive(snapshot(frames[2],{phase:'paused'}));key('keydown','KeyA');await sleep(70);check(inputs().length===2,'pause input blocked');
  channel.receive(snapshot(frames[2],{generation:2}));await sleep(70);check(inputs().length===2,'no old steering after generation change');
  const rect=board.getBoundingClientRect(),p=frames[2].boats[0].position,scale=Math.min(rect.width/frames[2].width,rect.height/frames[2].height),x=(rect.width-frames[2].width*scale)/2+p[0]/256*scale,y=(rect.height-frames[2].height*scale)/2+p[1]/256*scale;
  const east=p[0]/256<frames[2].width-2;
  board.dispatchEvent(new PointerEvent('pointermove',{clientX:rect.left+x+(east?scale:-scale),clientY:rect.top+y,bubbles:true}));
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
  return {assertions,inputs:inputs().length,boardPixels:pixelCap};
};
</script></body></html>`;
}finally{rmSync(out,{recursive:true,force:true});}
if(process.argv[2]==="--emit-html"){
  assert.ok(process.argv[3],"Expected output path");writeFileSync(process.argv[3],html,"utf8");
}else{
  const {chromium}=host("@playwright/test"),browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900},deviceScaleFactor:1});
    const errors=[];page.on("pageerror",error=>errors.push(String(error)));
    await page.setContent(html);const result=await page.evaluate(()=>window.runChecks());
    assert.equal(result.inputs,3);assert.deepEqual(errors,[]);console.log("Captains browser check passed",result);
  }finally{await browser.close();}
}
