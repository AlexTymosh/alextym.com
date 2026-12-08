#!/usr/bin/env node
// Local-only production-component benchmark. No site credentials or backend.
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {once} from "node:events";
import {appendFileSync,cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync,symlinkSync} from "node:fs";
import {createServer} from "node:net";
import {createRequire} from "node:module";
import {tmpdir,platform,cpus,totalmem} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {performance} from "node:perf_hooks";
import {setTimeout as delay} from "node:timers/promises";
import {mediaState,relayTarget,summarizeFrames,assertMedia,assertLayout,assertPresentedVideo} from "./policy.mjs";

const here=fileURLToPath(new URL(".",import.meta.url));
const root=resolve(here,"../../../../..");
const frontend=join(root,"frontend");
const args=process.argv.slice(2),opts={players:6,seconds:30,soakSeconds:0,headed:false,fpsDiagnostics:false};
for(let i=0;i<args.length;i++){
  if(args[i]==="--headed"){opts.headed=true;continue;}
  if(args[i]==="--fps-diagnostics"){opts.fpsDiagnostics=true;continue;}
  const key={"--players":"players","--seconds":"seconds","--soak-seconds":"soakSeconds"}[args[i]];
  if(!key||i+1>=args.length)throw Error(`Invalid argument: ${args[i]}`);
  opts[key]=Number(args[++i]);
}
assert.ok([2,6].includes(opts.players)&&Number.isInteger(opts.seconds)&&opts.seconds>=10&&opts.seconds<=120&&Number.isInteger(opts.soakSeconds)&&opts.soakSeconds>=0&&opts.soakSeconds<=1800,"invalid options");
assert.ok(!opts.soakSeconds||opts.soakSeconds>=10,"soak must be zero or at least ten seconds");
const requireHost=createRequire(join(frontend,"package.json"));
const {chromium}=requireHost("@playwright/test");
const next=requireHost.resolve("next/dist/bin/next");
const git=(...a)=>execFileSync("git",a,{cwd:root,encoding:"utf8"}).trim();
const out=join(root,".tmp","sameplace-multiplayer");mkdirSync(out,{recursive:true});
const reportPath=join(out,`oligarch-browser-${opts.players}-${new Date().toISOString().replace(/[:.]/g,"-")}.json`);
const report={version:3,kind:"isolated-production-component-benchmark",commit:git("rev-parse","HEAD"),dirty:!!git("status","--porcelain"),options:opts,host:{platform:platform(),logicalCpus:cpus().length,memoryBytes:totalmem()},stages:[],measurements:{},limitations:["Synthetic authorized projections from a real edition fixture; not authoritative gameplay or commands.","Real OligarchSurface, MeshProvider, VideoTile and RemoteAudio, built in a disposable Next production application; not full MeetingPanel or deployed site.","Virtual devices, local relay, same computer, no STUN/TURN or external signaling; not internet or physical device acceptance.","One foreground page measured; background peers share browser and CPU. FPS is hardware/display dependent.","JS heap/DOM counts are diagnostic, not total process/GPU memory or proof of no leaks.","Performance targets are advisory until reviewed on the Owner machine; passed denotes functional checks, not FPS acceptance.","Fixture build skips standalone TypeScript validation; run repository typecheck separately. No production route or source changes."]};
let temp,browser,server;let stage="setup",failed=false;
const save=()=>writeFileSync(reportPath,JSON.stringify(report,null,2)+"\n");
const check=async(name,fn)=>{stage=name;const t=performance.now();try{await fn();report.stages.push({name,passed:true,ms:Math.round(performance.now()-t)});}catch(e){report.stages.push({name,passed:false,ms:Math.round(performance.now()-t)});throw e;}finally{save();}};
function childEnv(){
  const allowed=new Set(["path","systemroot","windir","comspec","pathext","temp","tmp","tmpdir","home","userprofile","localappdata","appdata","number_of_processors","processor_architecture","lang","lc_all"]);
  return {...Object.fromEntries(Object.entries(process.env).filter(([k])=>allowed.has(k.toLowerCase()))),NEXT_TELEMETRY_DISABLED:"1",NODE_ENV:"production"};
}
async function port(){const s=createServer();s.listen(0,"127.0.0.1");await once(s,"listening");const p=s.address().port;await new Promise((ok,bad)=>s.close(e=>e?bad(e):ok()));return p;}
function launch(a,stdio="inherit"){return spawn(process.execPath,[next,...a],{cwd:temp,env:childEnv(),stdio,windowsHide:true});}
async function buildWithLog(){
  const logPath=reportPath.replace(/\.json$/, ".build.log");
  report.build={logPath,exitCode:null,signal:null,tail:""};
  writeFileSync(logPath,"");
  const child=launch(["build",".","--webpack"],["ignore","pipe","pipe"]);
  for(const [stream,output] of [[child.stdout,process.stdout],[child.stderr,process.stderr]])stream.on("data",chunk=>{
    output.write(chunk);appendFileSync(logPath,chunk);report.build.tail=(report.build.tail+chunk.toString()).slice(-12000);
  });
  const [code,signal]=await once(child,"close");report.build.exitCode=code;report.build.signal=signal;
  assert.equal(code,0,"isolated Next build failed; see .build.log and report.build.tail");
}
async function build(){
  temp=mkdtempSync(join(tmpdir(),"sameplace-oligarch-browser-"));
  cpSync(join(root,"portfolio/sameplace/frontend/src"),join(temp,"src"),{recursive:true});
  cpSync(join(root,"portfolio/sameplace/tests/oligarch-city.fixture.json"),join(temp,"city.json"));
  // A junction avoids an npm install on Windows, and no repository .env is copied.
  symlinkSync(join(frontend,"node_modules"),join(temp,"node_modules"),"junction");
  cpSync(join(frontend,"package.json"),join(temp,"package.json"));
  cpSync(join(frontend,"package-lock.json"),join(temp,"package-lock.json"));
  mkdirSync(join(temp,"app"));
  cpSync(join(here,"fixture.jsx"),join(temp,"app/page.jsx"));
  writeFileSync(join(temp,"app/layout.jsx"),'export default function Layout({children}){return <html lang="ru"><body style={{margin:0,background:"#23312e"}}>{children}</body></html>;}\n');
  writeFileSync(join(temp,"next.config.mjs"),'export default {typescript:{ignoreBuildErrors:true},devIndicators:false,reactStrictMode:false,poweredByHeader:false};\n');
  // The actual site's normal typecheck is a separate prerequisite; this temporary
  // project does not include other portfolio packages or app routes.
  await buildWithLog();
  const p=await port();server=launch(["start",".","--hostname","127.0.0.1","--port",String(p)]);
  const origin=`http://127.0.0.1:${p}`,end=performance.now()+60000;
  while(performance.now()<end){
    if(server.exitCode!==null)throw Error("isolated server exited");
    try{const response=await fetch(origin,{signal:AbortSignal.timeout(2000)});if(response.ok&&(await response.text()).includes("OLI04.2C isolated fixture"))return origin;}catch{/* startup */}
    await delay(300);
  }throw Error("isolated server not ready");
}
const clients=[],errors=[],unexpectedRequests=[];let relayOpen=false,closing=false;
const tracks=Array.from({length:opts.players},()=>({camera:false,microphone:false}));
const queues=Array.from({length:opts.players},()=>Promise.resolve());const pending=[];
function deliver(target,frame){
  // Ordered per receiving browser. Never store SDP or ICE in report.
  queues[target]=queues[target].then(()=>closing?undefined:clients[target].evaluate(f=>window.oliFixture.receive(f),frame)).catch(()=>{if(!closing)errors.push("local relay delivery failed");});
  return queues[target];
}
async function relay(index,frame){
  if(closing)return;
  if(frame.type==="media.signal"){
    const r=relayTarget(index,frame,opts.players);
    if(!relayOpen){pending.push(r);return;}
    await deliver(r.target,r.frame);return;
  }
  if(frame.type==="media.tracks"){
    tracks[index]={camera:frame.camera===true,microphone:frame.microphone===true};
    if(relayOpen)await Promise.all(clients.map((_,i)=>deliver(i,mediaState(i,tracks))));
    return;
  }
  throw Error("unexpected relay frame");
}
async function mediaSnapshot(page){return page.evaluate(()=>{
  const state=window.oliFixture.state();
  const video=Array.from(document.querySelectorAll("[data-oligarch-seat] video"),v=>({seat:v.closest("[data-oligarch-seat]").dataset.oligarchSeat,width:v.videoWidth,height:v.videoHeight,paused:v.paused,frames:v.getVideoPlaybackQuality().totalVideoFrames,dropped:v.getVideoPlaybackQuality().droppedVideoFrames}));
  const audio=Array.from(document.querySelectorAll("audio"),a=>({paused:a.paused,ready:a.readyState,time:a.currentTime}));
  return {state,video,audio};
});}
async function ready(page){
  await page.waitForFunction(count=>{
    const s=window.oliFixture.state(),healthy=t=>["audio","video"].every(k=>t.some(x=>x.kind===k&&x.ready==="live"&&!x.muted));
    const videos=Array.from(document.querySelectorAll("[data-oligarch-seat] video")),audio=Array.from(document.querySelectorAll("audio"));
    return s.camera&&s.microphone&&s.connections.length===count-1&&s.connections.every(x=>x==="connected")&&s.remote.length===count-1&&s.remote.every(healthy)&&videos.length===count&&videos.every(v=>v.videoWidth>0&&!v.paused&&v.getVideoPlaybackQuality().totalVideoFrames>0)&&audio.length===count-1&&audio.every(a=>!a.paused&&a.readyState>=2&&a.currentTime>0);
  },opts.players,{timeout:60000});
  const x=await mediaSnapshot(page);assertMedia(x.state,x.video,opts.players);return x;
}
async function layout(page){return page.evaluate(()=>{
  const node=document.querySelector("[data-camera-mode]"),scroll=node.parentElement,r=node.getBoundingClientRect();
  return {mode:node.dataset.cameraMode,cells:node.querySelectorAll("button").length,seats:document.querySelectorAll("[data-oligarch-seat]").length,documentWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth,viewportHeight:innerHeight,stageWidth:r.width,stageHeight:r.height,scrollClientWidth:scroll.clientWidth,scrollWidth:scroll.scrollWidth};
});}
async function revealAvatars(page){
  await page.evaluate(()=>{window.scrollTo(0,0);const board=document.querySelector("[data-camera-mode]");if(board)board.parentElement.scrollTo(0,0);});
  await page.waitForFunction(count=>{
    const videos=[...document.querySelectorAll("[data-oligarch-seat] video")];
    return videos.length===count&&videos.every(v=>{const r=v.getBoundingClientRect();return r.width>0&&r.height>0&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1;});
  },opts.players,{timeout:10000});
}
async function startSample(page,withMedia){await page.evaluate(withMedia=>{
  if(window.oliSample)throw Error("sample already running");
  const s={start:performance.now(),last:null,intervals:[],hiddenEvents:0,travelAdded:0,travelRemoved:0,longTasks:null,raf:0};
  const vis=()=>{if(document.visibilityState!=="visible")s.hiddenEvents++;};
  document.addEventListener("visibilitychange",vis);vis();
  const layer=document.querySelector('[data-scene-anchor="oligarch.motion"]');if(!layer)throw Error("missing motion layer");
  const mo=new MutationObserver(records=>{for(const r of records){for(const n of r.addedNodes)if(n.nodeType===1&&n.hasAttribute("data-oligarch-travel"))s.travelAdded++;for(const n of r.removedNodes)if(n.nodeType===1&&n.hasAttribute("data-oligarch-travel"))s.travelRemoved++;}});mo.observe(layer,{childList:true});
  let po=null;if(PerformanceObserver.supportedEntryTypes.includes("longtask")){s.longTasks={count:0,totalMs:0};const consume=entries=>{for(const x of entries){s.longTasks.count++;s.longTasks.totalMs+=x.duration;}};po=new PerformanceObserver(list=>consume(list.getEntries()));po.observe({type:"longtask"});s.consume=consume;}
  // rVFC measures frames submitted for composition, not decoder output. The
  // old total-minus-dropped counter alone cannot establish actual presentation.
  const watched=withMedia?Array.from(document.querySelectorAll("[data-oligarch-seat] video"),v=>{
    if(typeof v.requestVideoFrameCallback!=="function")throw Error("requestVideoFrameCallback unavailable");
    return {v,stream:v.srcObject,seat:v.closest("[data-oligarch-seat]").dataset.oligarchSeat,callbacks:0,first:null,last:null,mediaFirst:null,mediaLast:null,maxGapMs:0,handle:0,minRatio:1};
  }):[];
  const observer=watched.length?new IntersectionObserver(entries=>{for(const entry of entries){const w=watched.find(x=>x.v===entry.target);if(w)w.minRatio=Math.min(w.minRatio,entry.intersectionRatio);}}, {threshold:[0,.5,.99,1]}):null;
  for(const w of watched){observer.observe(w.v);const onFrame=(now,meta)=>{
    if(w.first===null){w.first=now;w.mediaFirst=meta.mediaTime;}
    if(w.last!==null)w.maxGapMs=Math.max(w.maxGapMs,now-w.last);
    w.last=now;w.mediaLast=meta.mediaTime;w.callbacks++;w.handle=w.v.requestVideoFrameCallback(onFrame);
  };w.handle=w.v.requestVideoFrameCallback(onFrame);}
  const tick=t=>{if(s.last!==null&&t>s.last)s.intervals.push(t-s.last);s.last=t;s.raf=requestAnimationFrame(tick);};s.raf=requestAnimationFrame(tick);
  window.oliSample=()=>{cancelAnimationFrame(s.raf);mo.disconnect();
    if(observer){for(const entry of observer.takeRecords()){const w=watched.find(x=>x.v===entry.target);if(w)w.minRatio=Math.min(w.minRatio,entry.intersectionRatio);}observer.disconnect();}
    const presented=watched.map(w=>{w.v.cancelVideoFrameCallback(w.handle);const r=w.v.getBoundingClientRect();return {seat:w.seat,callbacks:w.callbacks,firstMs:w.first,lastMs:w.last,mediaFirst:w.mediaFirst,mediaLast:w.mediaLast,maxGapMs:w.maxGapMs,minRatio:w.minRatio,sameElement:w.v.isConnected&&w.v.srcObject===w.stream&&w.v===document.querySelector(`[data-oligarch-seat="${w.seat}"] video`),visibleAtEnd:r.width>0&&r.height>0&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1};});if(po){s.consume(po.takeRecords());po.disconnect();}document.removeEventListener("visibilitychange",vis);delete window.oliSample;return {elapsedMs:performance.now()-s.start,visible:document.visibilityState==="visible",hiddenEvents:s.hiddenEvents,intervals:s.intervals,travelAdded:s.travelAdded,travelRemoved:s.travelRemoved,longTasks:s.longTasks,presented};};
},withMedia);}
async function memory(page,cdp){
  if(!cdp)return null;
  try{await cdp.send("HeapProfiler.collectGarbage");const heap=await cdp.send("Runtime.getHeapUsage"),dom=await cdp.send("Memory.getDOMCounters");return {usedBytes:heap.usedSize,totalBytes:heap.totalSize,nodes:dom.nodes,documents:dom.documents,listeners:dom.jsEventListeners,visibleElements:await page.locator("main *").count()};}catch{return null;}
}
async function animateWindow(name,page,seconds,cdp,withMedia,watchVideo=withMedia){
  await page.bringToFront();assert.equal(await page.evaluate(()=>document.visibilityState),"visible");
  if(withMedia)await revealAvatars(page);else await page.evaluate(()=>window.scrollTo(0,0));
  const before=await memory(page,cdp),mediaBefore=withMedia?await mediaSnapshot(page):null;
  const raw={before,mediaBefore,seconds,steps:0,videoObserverEnabled:watchVideo};report.measurements[name]=raw;
  await startSample(page,watchVideo);const begin=performance.now();let first=true;
  try{
    // Let each ordered dice -> travel sequence finish before the next revision.
    while(performance.now()-begin+1800<seconds*1000){
      const t=performance.now();const revisions=await Promise.all(clients.map(p=>p.evaluate(()=>window.oliFixture.step())));
      assert.ok(revisions.every(v=>v===revisions[0]),"fixture revision divergence");
      await page.waitForFunction(r=>Number(document.querySelector("main").dataset.fixtureRevision)===r,revisions[0]);raw.steps++;
      if(first){first=false;await page.waitForFunction(()=>document.querySelector('[data-scene-anchor="oligarch.dice"]')?.getAnimations().some(a=>a.playState==="running"),{},{timeout:1500});}
      await delay(Math.max(0,1650-(performance.now()-t)));
    }
    await delay(Math.max(0,seconds*1000-(performance.now()-begin)));
  }finally{const sample=await page.evaluate(()=>window.oliSample?.());if(sample){raw.frames=summarizeFrames(sample);if(watchVideo)raw.presentedVideo=sample.presented;}}
  raw.after=await memory(page,cdp);
  raw.targets={fpsNear60:raw.frames.fps>=59,practicalFps50:raw.frames.fps>=50,p95FrameMs25:raw.frames.p95Ms<=25};
  if(raw.before&&raw.after)raw.heapDeltaBytes=raw.after.usedBytes-raw.before.usedBytes;
  assert.ok(raw.steps>0,"no animation revisions");
  assert.equal(raw.frames.travelAdded,raw.steps,"missing real travel animation");assert.equal(raw.frames.travelRemoved,raw.steps,"travel marker leak");
  assert.equal(await page.locator("[data-oligarch-travel]").count(),0,"remaining travel marker");
  if(withMedia){raw.mediaAfter=await mediaSnapshot(page);assertMedia(raw.mediaAfter.state,raw.mediaAfter.video,opts.players);
    const prior=new Map(mediaBefore.video.map(v=>[v.seat,v]));
    raw.videoDeltas=raw.mediaAfter.video.map(v=>{const b=prior.get(v.seat);assert.ok(b,"video seat disappeared");return {seat:v.seat,frames:v.frames-b.frames,dropped:v.dropped-b.dropped};});
    raw.playbackCounterDisagreement=raw.videoDeltas.filter(v=>v.frames<=v.dropped).map(v=>v.seat);
    if(watchVideo)assertPresentedVideo(raw.presentedVideo,raw.videoDeltas,opts.players);
    else assert.ok(raw.videoDeltas.every(v=>v.frames>0&&v.dropped>=0&&v.dropped<=v.frames),"invalid diagnostic playback counters");
    assert.ok(raw.mediaAfter.audio.length===opts.players-1&&raw.mediaAfter.audio.every((a,i)=>!a.paused&&a.time>mediaBefore.audio[i]?.time),"audio playback stopped advancing");}
}
// Diagnostic controls: same foreground page, same media connections and viewport.
// Do not change production source, capture settings, or functional acceptance gates.
async function idleControl(name,page,withMedia,watchVideo=false,hideBoard=false){
  await page.bringToFront();
  if(withMedia)await revealAvatars(page);else await page.evaluate(()=>window.scrollTo(0,0));
  const board=page.locator("[data-camera-mode]");
  const previous=await board.evaluate(el=>el.style.visibility);
  const seconds=opts.seconds;
  const raw={seconds,videoObserverEnabled:watchVideo,boardHidden:hideBoard};report.measurements[name]=raw;
  if(hideBoard)await board.evaluate(el=>{el.style.visibility="hidden";});
  try{
    await delay(1000);
    if(withMedia)raw.mediaBefore=await mediaSnapshot(page);
    await startSample(page,watchVideo);
    let sample;
    try{await delay(seconds*1000);}finally{sample=await page.evaluate(()=>window.oliSample?.());}
    raw.frames=summarizeFrames(sample);
    assert.equal(raw.frames.travelAdded,0,"unexpected animation during idle control");
    assert.equal(raw.frames.travelRemoved,0,"unexpected motion cleanup during idle control");
    if(watchVideo)raw.presentedVideo=sample.presented;
    if(withMedia){
      raw.mediaAfter=await mediaSnapshot(page);assertMedia(raw.mediaAfter.state,raw.mediaAfter.video,opts.players);
      const prior=new Map(raw.mediaBefore.video.map(v=>[v.seat,v]));
      raw.videoDeltas=raw.mediaAfter.video.map(v=>{const b=prior.get(v.seat);assert.ok(b,"video seat disappeared");return {seat:v.seat,frames:v.frames-b.frames,dropped:v.dropped-b.dropped};});
      assert.ok(raw.videoDeltas.every(v=>v.frames>0&&v.dropped>=0&&v.dropped<=v.frames),"invalid diagnostic playback counters");
      if(watchVideo)assertPresentedVideo(raw.presentedVideo,raw.videoDeltas,opts.players);
      assert.ok(raw.mediaAfter.audio.length===opts.players-1&&raw.mediaAfter.audio.every((a,i)=>!a.paused&&a.time>raw.mediaBefore.audio[i]?.time),"audio stopped advancing in control");
    }
  }finally{if(hideBoard)await board.evaluate((el,value)=>{el.style.visibility=value;},previous);}
}
try{
  let origin;await check("isolated build",async()=>{origin=await build();});
  await check("browser boot",async()=>{
    browser=await chromium.launch({headless:!opts.headed,args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--mute-audio","--autoplay-policy=no-user-gesture-required"]});report.host.browser=browser.version();
    for(let i=0;i<opts.players;i++){
      const context=await browser.newContext({viewport:{width:1920,height:1080},permissions:["camera","microphone"],serviceWorkers:"block",reducedMotion:"no-preference"});
      await context.route("**/*",route=>{const u=new URL(route.request().url());if(u.origin===origin&&!u.pathname.startsWith("/portfolio/sameplace/api"))return route.continue();unexpectedRequests.push(u.origin===origin?"fixture API request":"external request");return route.abort();});
      const page=await context.newPage();clients.push(page);page.on("pageerror",e=>errors.push(`${e.name}: ${String(e.message).slice(0,220)}`));
      await page.exposeBinding("oliRelay",(_source,frame)=>relay(i,frame));
      await page.goto(origin);await page.waitForFunction(()=>typeof window.oliFixture?.boot==="function");await page.evaluate(({count,index})=>window.oliFixture.boot(count,index),{count:opts.players,index:i});
      await page.locator('[data-camera-mode="top"]').waitFor();
    }
  });
  const primary=clients[0];await primary.bringToFront();const cdp=await primary.context().newCDPSession(primary).catch(()=>null);
  await check("responsive board and camera controls",async()=>{
    const samples=[];report.measurements.layout=samples;
    const stageNode=primary.locator("[data-camera-mode]");const group=stageNode.locator("xpath=../..").locator('[role="group"]');
    for(const [width,height] of [[1920,1080],[1280,720],[390,844]]){
      await primary.setViewportSize({width,height});
      for(const [index,mode] of [[0,"top"],[1,"isometric"]]){
        await group.locator("button").nth(index).click();await primary.locator(`[data-camera-mode="${mode}"]`).waitFor();
        for(const zoom of [100,150]){await group.locator("select").selectOption(String(zoom));
          const item=await layout(primary);samples.push({...item,zoom});assertLayout(item,opts.players);
          const cell=stageNode.locator("button").nth(zoom===100?5:34);await cell.click();assert.equal(await cell.getAttribute("aria-pressed"),"true");assert.equal(await stageNode.locator('button[aria-pressed="true"]').count(),1);
        }
      }
    }
    await primary.setViewportSize({width:1920,height:1080});await group.locator("select").selectOption("100");await group.locator("button").nth(0).click();
  });
  await check("real animations without AV",()=>animateWindow("withoutAV",primary,opts.seconds,cdp,false));
  if(opts.fpsDiagnostics)await check("FPS control: idle without AV",()=>idleControl("idleWithoutAV",primary,false));
  await check("local mesh with virtual cameras and microphones",async()=>{
    await Promise.all(clients.map((_,i)=>deliver(i,mediaState(i,tracks))));relayOpen=true;
    for(const item of pending.splice(0))void deliver(item.target,item.frame);
    await Promise.all(clients.map(p=>p.evaluate(()=>window.oliFixture.enable())));
    const results=[];report.measurements.mediaReady=results;
    for(const p of clients){await p.bringToFront();await revealAvatars(p);results.push(await ready(p));}
    await primary.bringToFront();
  });
  if(opts.fpsDiagnostics){
    await check("FPS control: idle AV without video observer",()=>idleControl("idleAV",primary,true));
    await check("FPS control: idle AV with video observer",()=>idleControl("idleAVObserved",primary,true,true));
    await check("FPS control: idle AV with board hidden",()=>idleControl("idleAVBoardHidden",primary,true,false,true));
  }
  await check("real animations with AV (top)",()=>animateWindow("withAV",primary,opts.seconds,cdp,true));
  if(opts.fpsDiagnostics)await check("FPS control: animated AV without video observer",()=>animateWindow("withAVUnobserved",primary,opts.seconds,cdp,true,false));
  await check("real animations with AV (isometric)",async()=>{
    const group=primary.locator("[data-camera-mode]").locator("xpath=../..").locator('[role="group"]');
    await group.locator("button").nth(1).click();await primary.locator('[data-camera-mode="isometric"]').waitFor();
    await animateWindow("isometricAV",primary,opts.seconds,cdp,true);
  });
  if(opts.soakSeconds)await check("extended animated AV soak",()=>animateWindow("soak",primary,opts.soakSeconds,cdp,true));
  await check("authorization fence removes video tiles",async()=>{
    await primary.evaluate(()=>window.oliFixture.fresh(false));await primary.locator("[data-oligarch-avatars]").waitFor({state:"detached"});assert.equal(await primary.locator("video").count(),0);
    await primary.evaluate(()=>window.oliFixture.fresh(true));await primary.locator("[data-oligarch-avatars]").waitFor();report.measurements.recoveredMedia=await ready(primary);
  });
  await check("media disposal and detached tracks",async()=>{
    closing=true;report.measurements.disposal=await Promise.all(clients.map(p=>p.evaluate(()=>window.oliFixture.dispose())));
    assert.ok(report.measurements.disposal.every(x=>x.tracks===opts.players*2&&x.allEnded),"leaked media tracks");
    for(const p of clients){await p.waitForFunction(()=>!document.querySelector("video,audio"));}
    report.measurements.afterDisposal=await memory(primary,cdp);
    assert.deepEqual(errors,[],"browser or relay errors");assert.deepEqual(unexpectedRequests,[],"fixture attempted forbidden network requests");
  });
  report.performanceTargets=Object.fromEntries(Object.entries(report.measurements).filter(([,v])=>v?.targets).map(([k,v])=>[k,v.targets]));
  report.passed=true;
}catch(e){failed=true;report.passed=false;report.failure={stage,name:e.name,message:String(e.message).slice(0,500)};console.error(report.failure);}
finally{
  closing=true;report.errors=errors;report.unexpectedRequests=unexpectedRequests;
  try{if(browser)await browser.close();}catch{report.cleanupWarning="browser close failed";failed=true;}
  if(server&&server.exitCode===null&&server.signalCode===null){try{server.kill();await Promise.race([once(server,"exit"),delay(5000)]);}catch{report.cleanupWarning="server close failed";failed=true;}}
  if(temp){try{rmSync(temp,{recursive:true,force:true,maxRetries:3,retryDelay:250});}catch{report.cleanupWarning="temporary build cleanup failed";failed=true;}}
  if(failed)report.passed=false;save();console.log(`Report: ${reportPath}`);if(failed)process.exitCode=1;
}
