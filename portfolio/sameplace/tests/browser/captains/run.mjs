#!/usr/bin/env node
// Local-only actual React/Three.js and WebRTC test, no credentials, site or provider.
import assert from "node:assert/strict";
import {installPeerProbe,measureBrowserWindow,measureIdleCadence} from "./browser-profile.mjs";
import {spawn,execFileSync} from "node:child_process";
import {once} from "node:events";
import {createServer} from "node:net";
import {cpSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,appendFileSync,rmSync,symlinkSync} from "node:fs";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
const here=fileURLToPath(new URL(".",import.meta.url)),root=resolve(here,"../../../../.."),frontend=join(root,"frontend");
const profileRaw=process.env.CAPTAINS_BROWSER_PROFILE_SECONDS;
const profileSeconds=profileRaw===undefined?0:Number(profileRaw);
assert.ok(profileRaw===undefined||Number.isInteger(profileSeconds)&&profileSeconds>=5&&profileSeconds<=30,"CAPTAINS_BROWSER_PROFILE_SECONDS must be 5-30");
const controlled=process.env.CAPTAINS_BROWSER_PROFILE_CONTROL==="1";
const soakRounds=Number(process.env.CAPTAINS_SOAK_ROUNDS??0);
const soakSeconds=Number(process.env.CAPTAINS_SOAK_SECONDS??60);
assert.ok(Number.isInteger(soakRounds)&&soakRounds>=0&&soakRounds<=20,"CAPTAINS_SOAK_ROUNDS must be 0-20");
assert.ok(Number.isInteger(soakSeconds)&&soakSeconds>=10&&soakSeconds<=90,"CAPTAINS_SOAK_SECONDS must be 10-90");
const hardware=process.env.CAPTAINS_BROWSER_GPU==="hardware";
assert.ok(!controlled||profileSeconds,"Control profiling requires CAPTAINS_BROWSER_PROFILE_SECONDS");
assert.ok(!soakRounds||hardware,"Soak requires headed default GPU selection");
const args=process.argv.slice(2);assert.ok(args.length===0||args.length===2&&args[0]==="--players","Usage: run.mjs [--players 2,6,8]");
const counts=(args[1]??"2,6,8").split(",").map(Number);assert.ok(counts.length&&counts.every(n=>[2,6,8].includes(n))&&new Set(counts).size===counts.length,"Invalid player counts");
const host=createRequire(join(frontend,"package.json")),{chromium}=host("@playwright/test"),next=host.resolve("next/dist/bin/next");
const git=(...a)=>execFileSync("git",a,{cwd:root,encoding:"utf8"}).trim();
const out=join(root,".tmp","sameplace-captains-acceptance");mkdirSync(out,{recursive:true});
const path=join(out,`report-${new Date().toISOString().replace(/[:.]/g,"-")}.json`),report={version:1,kind:"isolated-production-component-loopback",head:git("rev-parse","HEAD"),tree:git("write-tree"),dirty:!!git("status","--porcelain"),counts,passed:false,stages:[],limitations:["Synthetic board frames and authorization; not real backend gameplay or full MeetingPanel.","Real React, Three.js, shared MeshProvider and RTP using Chromium virtual devices; loopback relay, no TURN, external Internet or physical device claim.","Radio uses local demo WAV via real RadioOutput; no external station or live chat UI.","Optional foreground frame cadence and WebRTC statistics; no FPS or soak certification. No production activation."]};
const foregroundOnly=process.env.CAPTAINS_BROWSER_FOREGROUND_ONLY==="1";
if(foregroundOnly)report.limitations.push("Only the foreground player renders the board during video checks. Other clients provide real AV, and the observer mounts its own board during role checks.");
const save=()=>writeFileSync(path,JSON.stringify(report,null,2)+"\n");save();
async function check(name,fn){const t=performance.now();try{const detail=await fn();report.stages.push({name,passed:true,ms:Math.round(performance.now()-t),detail:detail??null});}catch(e){report.stages.push({name,passed:false,ms:Math.round(performance.now()-t),error:String(e).slice(0,3000)});throw e;}finally{save();}}
let temp,server,browser;
function env(){const allowed=new Set(["path","systemroot","windir","comspec","pathext","temp","tmp","tmpdir","home","userprofile","localappdata","appdata","number_of_processors","processor_architecture","lang","lc_all"]);return {...Object.fromEntries(Object.entries(process.env).filter(([k])=>allowed.has(k.toLowerCase()))),NEXT_TELEMETRY_DISABLED:"1",NODE_ENV:"production"};}
function launch(a,stdio="inherit"){return spawn(process.execPath,[next,...a],{cwd:temp,env:env(),stdio,windowsHide:true});}
async function port(){const s=createServer();s.listen(0,"127.0.0.1");await once(s,"listening");const p=s.address().port;await new Promise((ok,bad)=>s.close(e=>e?bad(e):ok()));return p;}
async function build(){
  temp=mkdtempSync(join(tmpdir(),"sameplace-captains-browser-"));
  cpSync(join(root,"portfolio/sameplace/frontend/src"),join(temp,"src"),{recursive:true});
  cpSync(join(root,"portfolio/sameplace/tests/captains-board.fixture.json"),join(temp,"board.json"));
  cpSync(join(root,"portfolio/sameplace/tests/captains-coasts.fixture.json"),join(temp,"coasts.json"));
  mkdirSync(join(temp,"public"));cpSync(join(frontend,"public/sameplace-mark.svg"),join(temp,"public/sameplace-mark.svg"));
  symlinkSync(join(frontend,"node_modules"),join(temp,"node_modules"),"junction");
  for(const f of ["package.json","package-lock.json"])cpSync(join(frontend,f),join(temp,f));
  mkdirSync(join(temp,"app"));cpSync(join(here,"fixture.jsx"),join(temp,"app/page.jsx"));
  writeFileSync(join(temp,"app/layout.jsx"),'export default function Layout({children}){return <html lang="ru"><body style={{margin:0,background:"#e7d7bd",font:"16px system-ui"}}>{children}</body></html>;}\n');
  writeFileSync(join(temp,"next.config.mjs"),'export default {typescript:{ignoreBuildErrors:true},devIndicators:false,reactStrictMode:false,poweredByHeader:false};\n');
  const log=path.replace(/\.json$/, ".build.log");writeFileSync(log,"");
  const b=launch(["build",".","--webpack"],["ignore","pipe","pipe"]);
  for(const [stream,output] of [[b.stdout,process.stdout],[b.stderr,process.stderr]])stream.on("data",chunk=>{output.write(chunk);appendFileSync(log,chunk);});
  const [code]=await once(b,"close");assert.equal(code,0,"Isolated Next build failed; see build log");
  const p=await port();server=launch(["start",".","--hostname","127.0.0.1","--port",String(p)]);
  const origin=`http://127.0.0.1:${p}`,end=performance.now()+60000;
  while(performance.now()<end){if(server.exitCode!==null)throw Error("Isolated server exited");try{const r=await fetch(origin,{signal:AbortSignal.timeout(2000)});if(r.ok&&(await r.text()).includes("Captains local acceptance fixture"))return origin;}catch{}await delay(300);}
  throw Error("Isolated server not ready");
}
const id=i=>(i+1).toString(16).padStart(32,"0"),meeting="b".repeat(32),child="c".repeat(32);
async function scenario(origin,count){
  const context=await browser.newContext({viewport:{width:1366,height:768},permissions:["camera","microphone"]});
  if(profileSeconds||soakRounds)await context.addInitScript(installPeerProbe);
  const pages=[],queues=Array.from({length:count},()=>Promise.resolve()),errors=[],unexpected=[];
  const tracks=Array.from({length:count},()=>({camera:false,microphone:false})),locations=Array(count).fill(child);let revision=1,open=false,closing=false,serial=0;
  const pairs=new Map();const key=(i,j)=>`${Math.min(i,j)}:${Math.max(i,j)}`;
  function updatePairs(){for(let i=0;i<count;i++)for(let j=i+1;j<count;j++){const k=key(i,j);if(locations[i]!==locations[j])pairs.delete(k);else if(!pairs.has(k))pairs.set(k,(++serial).toString(16).padStart(32,"0"));}}
  const peers=i=>Array.from({length:count},(_,j)=>j).filter(j=>i!==j&&locations[i]===locations[j]);
  const state=i=>({type:"media.state",meeting_id:meeting,scope_revision:revision,mode:"location",joined:true,occupied:false,muted:false,ice_servers:[],peers:peers(i).map(j=>({id:id(j),pair:pairs.get(key(i,j)),offerer:i<j,muted:false,...tracks[j]}))});
  function deliver(i,frame){queues[i]=queues[i].then(()=>closing?undefined:pages[i].evaluate(f=>window.captainsFixture.receive(f),frame)).catch(()=>{if(!closing)errors.push("relay delivery failed");});return queues[i];}
  async function relay(i,frame){if(closing)return;if(frame.type==="media.tracks"){tracks[i]={camera:frame.camera===true,microphone:frame.microphone===true};if(open)await Promise.all(pages.map((_,j)=>deliver(j,state(j))));return;}
    if(frame.type==="media.signal"){const j=Array.from({length:count},(_,x)=>x).find(x=>id(x)===frame.target);if(j===undefined||i===j||!frame.signal||!["offer","answer","ice"].includes(frame.signal.kind))throw Error("Invalid signal");if(!open||locations[i]!==locations[j]||frame.pair!==pairs.get(key(i,j)))return;await deliver(j,{type:"media.signal",from:id(i),pair:frame.pair,signal:frame.signal});return;}
    throw Error("Unexpected relay frame");}
  async function scope(){open=false;await Promise.all(queues);updatePairs();await Promise.all(pages.map((p,i)=>p.evaluate(v=>window.captainsFixture.scope(...v),[locations[i],revision,peers(i).map(id)])));open=true;await Promise.all(pages.map((_,i)=>deliver(i,state(i))));}
  const stateOf=p=>p.evaluate(()=>window.captainsFixture.state());
  async function ready(p,n){await p.waitForFunction(n=>{const s=window.captainsFixture.state(),healthy=ts=>["audio","video"].every(k=>ts.some(t=>t.kind===k&&t.ready==="live"&&!t.muted));return s.camera&&s.microphone&&s.connections.length===n&&s.connections.every(x=>x==="connected")&&Object.values(s.remote).length===n&&Object.values(s.remote).every(healthy)&&healthy(s.local);},n,{timeout:90000});}
  const page=()=>pages[0];const panel='[data-captains-score-seat] video',boat='[data-captains-boat-seat] video';
  async function mode(top,floating,expected=count){const p=page();
    const settings=p.locator("[data-captains-board] details summary");
    await settings.click();
    await p.getByLabel("\u0410\u0432\u0430\u0442\u0430\u0440\u044b \u0432 \u043f\u0430\u043d\u0435\u043b\u0438",{exact:true}).setChecked(top);await p.getByLabel("\u0410\u0432\u0430\u0442\u0430\u0440\u044b \u043d\u0430\u0434 \u043b\u043e\u0434\u043a\u0430\u043c\u0438",{exact:true}).setChecked(floating);
    await settings.click();
    await p.waitForFunction(({top,floating,expected,panel,boat})=>{const good=(sel,n)=>{const a=[...document.querySelectorAll(sel)];return a.length===n&&a.every(v=>v.videoWidth>0&&!v.paused&&v.getBoundingClientRect().width>0&&v.getVideoPlaybackQuality().totalVideoFrames>0);};return good(panel,top?expected:0)&&good(boat,floating?expected:0)&&document.querySelectorAll("[data-captains-score-seat]").length===8;},{top,floating,expected,panel,boat},{timeout:30000});
    // The SDK voice sinks are independent of both video layouts. Radio is one node.
    await p.waitForFunction(n=>{const a=[...document.querySelectorAll('[data-test-voices] audio')];return a.length===n&&a.every(v=>!v.paused&&v.readyState>=2&&v.currentTime>0);},count-1,{timeout:30000});
    assert.equal(await p.locator("[data-test-radio]").count(),1);const v=await stateOf(p);assert.equal(v.relayFailures,0);assert.equal(v.status,"");
    return {top,floating,expected,voices:count-1};}
  async function presented(selector,expected){
    const p=page();
    return p.evaluate(async ({selector,expected})=>{
      const videos=[...document.querySelectorAll(selector)];
      const describe=v=>{
        const r=v.getBoundingClientRect(),track=v.srcObject?.getVideoTracks?.()[0];
        return {seat:v.closest('[data-captains-score-seat]')?.dataset.captainsScoreSeat??v.closest('[data-captains-boat-seat]')?.dataset.captainsBoatSeat??null,
          layout:v.closest('[data-captains-score-seat]')?'panel':'boat',connected:v.isConnected,paused:v.paused,readyState:v.readyState,videoWidth:v.videoWidth,videoHeight:v.videoHeight,currentTime:v.currentTime,totalFrames:v.getVideoPlaybackQuality().totalVideoFrames,
          rect:{width:r.width,height:r.height},track:track?{id:track.id,ready:track.readyState,muted:track.muted,enabled:track.enabled}:null};
      };
      const start=performance.now();
      const states=videos.map(v=>({v,frames:0,first:null,last:null,lastAdvance:null,handle:null,before:describe(v)}));
      if(videos.length!==expected)return {ok:false,reason:'unexpected-video-count',expected,actual:videos.length,elapsedMs:0,samples:states.map(s=>({before:s.before,after:s.before,frames:0,advanced:false}))};
      // A functional liveness gate, not an FPS benchmark. Observe every tile
      // concurrently; require at least two presented frames and advancing
      // media time on every tile, with recent progress at the same instant.
      for(const s of states){
        const frame=(_,metadata)=>{
          s.frames++;
          if(s.first===null)s.first=metadata.mediaTime;
          if(s.last!==null&&metadata.mediaTime>s.last)s.lastAdvance=performance.now();
          s.last=metadata.mediaTime;
          s.handle=s.v.requestVideoFrameCallback(frame);
        };
        s.handle=s.v.requestVideoFrameCallback(frame);
      }
      const healthy=s=>{
        const v=s.v,r=v.getBoundingClientRect(),track=v.srcObject?.getVideoTracks?.()[0];
        return v.isConnected&&!v.paused&&v.readyState>=2&&v.videoWidth>0&&r.width>0&&r.height>0&&track?.readyState==='live'&&!track.muted&&s.frames>=2&&s.last>s.first&&s.lastAdvance!==null&&performance.now()-s.lastAdvance<=2500;
      };
      let ok=false,reason='video-progress-deadline';
      try{
        // Allow decoder/renderer start-up under virtual-device load, without
        // retrying the mode, replacing tracks or accepting a static frame.
        while(performance.now()-start<12000){
          const current=[...document.querySelectorAll(selector)];
          if(current.length!==expected||states.some(s=>!current.includes(s.v))){reason='video-element-replaced-or-removed';break;}
          if(states.every(healthy)){ok=true;reason=null;break;}
          await new Promise(resolve=>setTimeout(resolve,100));
        }
      }finally{for(const s of states)if(s.handle!==null)s.v.cancelVideoFrameCallback(s.handle);}
      return {ok,reason,expected,actual:videos.length,elapsedMs:Math.round(performance.now()-start),visibility:document.visibilityState,
        samples:states.map(s=>({frames:s.frames,advanced:s.first!==null&&s.last>s.first,firstMediaTime:s.first,lastMediaTime:s.last,lastAdvanceAgeMs:s.lastAdvance===null?null:Math.round(performance.now()-s.lastAdvance),before:s.before,after:describe(s.v)}))};
    },{selector,expected});
  }
  function trackIds(s){return JSON.stringify({local:s.local.map(t=>t.id).sort(),remote:Object.entries(s.remote).sort().map(([k,v])=>[k,v.map(t=>t.id).sort()])});}
  try{
    await context.route("**/*",route=>{const u=new URL(route.request().url());if(u.origin===origin||["data:","blob:"].includes(u.protocol))return route.continue();unexpected.push(u.origin);return route.abort();});
    await check(`${count}:boot`,async()=>{
      for(let i=0;i<count;i++){
        const p=await context.newPage();pages.push(p);
        p.on("pageerror",e=>errors.push(String(e).slice(0,300)));
        await p.exposeFunction("captainsRelay",f=>relay(i,f));
        await p.goto(origin);await p.waitForFunction(()=>!!window.captainsFixture);
        await p.evaluate(a=>window.captainsFixture.boot(...a),[count,i,foregroundOnly&&i>0]);
      }
      await scope();await Promise.all(pages.map(p=>p.evaluate(()=>window.captainsFixture.enable())));
      await Promise.all(pages.map(p=>ready(p,count-1)));await page().bringToFront();
      // Connected tracks can precede the React commit and first decoded frame.
      await page().waitForFunction(({count,panel,boat})=>{
        const live=sel=>{
          const videos=[...document.querySelectorAll(sel)];
          return videos.length===count&&videos.every(v=>!v.paused&&v.videoWidth>0&&v.getVideoPlaybackQuality().totalVideoFrames>0);
        };
        return document.querySelector('[data-captains-renderer="three-webgl"]')&&live(panel)&&live(boat);
      },{count,panel,boat},{timeout:30000});
      return {peers:count-1};
    });
    await check(`${count}:shared-header-and-terminal-board`,async()=>{
      const p=page(),before=await stateOf(p);
      assert.equal(await p.locator("[data-room-home]").count(),1);
      assert.equal(await p.locator("[data-game-menu]").count(),1);
      assert.ok(await p.locator("[data-game-label]").first().evaluate(el=>el.scrollWidth<=el.clientWidth+1),"truncated game menu");
      const menu=p.locator("[data-game-menu] button[aria-expanded]").first();
      await menu.click();await p.locator("[data-game-drawer]").waitFor();
      await p.keyboard.press("Escape");await p.locator("[data-game-drawer]").waitFor({state:"hidden"});
      assert.ok(await p.locator("[data-captains-score-seat]").last().evaluate(el=>el.getBoundingClientRect().right<=el.parentElement.getBoundingClientRect().right+1),"last score card cropped");
      const surface=await p.locator("[data-captains-three]").elementHandle();
      const avatar=await p.locator(panel).first().elementHandle();
      await p.screenshot({path:path.replace(/\.json$/,`-${count}-default.png`)});
      await p.evaluate(()=>window.captainsFixture.finishing());
      await p.waitForFunction(()=>document.querySelector('[data-captains-board]')?.closest('[inert]')&&!document.querySelector('[data-captains-renderer="three-webgl"]'));
      assert.ok(await avatar.evaluate(el=>el.isConnected&&!el.paused),"status refresh replaced the player video");
      assert.equal(await p.locator('[data-captains-result]').count(),0);
      assert.equal(trackIds(await stateOf(p)),trackIds(before));
      await p.evaluate(()=>window.captainsFixture.finish());
      await p.locator('[role="dialog"] [data-captains-result]').waitFor();
      await p.waitForFunction(n=>document.querySelectorAll("[data-captains-boat-seat] video").length===n&&document.querySelector('[data-captains-renderer="three-webgl"]'),count);
      assert.ok(await surface.evaluate(el=>el.isConnected),"terminal review remounted the renderer");
      assert.ok(await avatar.evaluate(el=>el.isConnected&&!el.paused),"terminal review replaced the player video");
      assert.equal(trackIds(await stateOf(p)),trackIds(before));
      assert.ok(await p.locator('[role="dialog"]').evaluate(el=>el.scrollHeight<=el.clientHeight+1),"desktop result actions require scrolling");
      await p.screenshot({path:path.replace(/\.json$/,`-${count}-review.png`)});
      await p.locator("[data-test-close]").click();
      await p.locator('[role="dialog"]').waitFor({state:"hidden"});
      await p.locator('[data-captains-board] canvas[tabindex="0"]').focus();
      await p.keyboard.press("KeyA");await p.keyboard.press("Space");
      assert.equal((await stateOf(p)).inputs,before.inputs);
      await p.locator('[data-realtime-party] > div > button').click();
      await p.locator('[data-realtime-rematch] button').click();
      await p.waitForFunction(()=>!document.querySelector("[data-captains-result]")&&document.querySelector('[data-captains-renderer="three-webgl"]'));
      assert.equal(trackIds(await stateOf(p)),trackIds(before));
    });
    if(count===2)await check("polygon-boards",async()=>{
      const p=page();
      for(const n of [3,5,6,"contested"]){
        const previous=await p.locator("[data-captains-three]").elementHandle();
        await p.evaluate(n=>window.captainsFixture.coast(n),n);
        await p.waitForFunction(el=>!el.isConnected,previous);
        await p.waitForFunction(n=>document.querySelectorAll("[data-captains-score-seat]").length===n&&document.querySelector('[data-captains-renderer="three-webgl"]')&&[...document.querySelectorAll("[data-captains-score-seat] video")].every(v=>v.videoWidth>0&&v.getVideoPlaybackQuality().totalVideoFrames>0),n==="contested"?6:n);
        await p.screenshot({path:path.replace(/\.json$/,`-coast-${n}.png`)});
      }
      await p.evaluate(()=>window.captainsFixture.rematch());
      await p.waitForFunction(()=>document.querySelectorAll("[data-captains-score-seat]").length===8);
    });
    await check(`${count}:four-video-modes-and-RTP`,async()=>{
      const p=page(),before=trackIds(await stateOf(p)),details=[];
      for(const [top,floating] of [[true,false],[true,true],[false,true],[false,false],[true,false]]){
        const evidence={count,top,floating,expected:count*(Number(top)+Number(floating))};
        report.videoDiagnostics??=[];
        report.videoDiagnostics.push(evidence);save();
        try{
          const detail=await mode(top,floating);
          const observation=top||floating?await presented([...(top?[panel]:[]),...(floating?[boat]:[])].join(','),evidence.expected):{ok:true,expected:0,actual:0,samples:[]};
          evidence.observation=observation;
          evidence.state=await stateOf(p);save();
          assert.equal(observation.actual,evidence.expected,'unexpected presented video count');
          assert.ok(observation.ok,`video not presented with advancing media time: ${count} participants; panel=${top}; boats=${floating}; ${observation.reason??''}`);
          assert.equal(trackIds(evidence.state),before,'mode change replaced actual tracks');
          details.push({...detail,samples:observation.samples});
        }catch(e){
          evidence.error=String(e);
          try{evidence.state=await stateOf(p);}catch{}
          try{const shot=path.replace(/\.json$/,`-video-${count}-${Number(top)}${Number(floating)}.png`);await p.screenshot({path:shot,timeout:5000});evidence.screenshot=shot;}catch{}
          save();throw e;
        }
      }
      assert.equal(trackIds(await stateOf(p)),before,'mode change replaced actual tracks');return {details};
    });
    await check(`${count}:desktop-layout`,async()=>{
      const p=page(),details=[];
      // Require the input canvas, actual Three.js surface and help to remain visible.
      // Capture measured geometry on failures, not just a generic assertion.
      const measure=()=>{
        const root=document.querySelector('[data-captains-board]');
        const space=root?.closest('[data-activity-workspace]');
        const input=root?.querySelector('canvas[tabindex="0"]'),gpu=root?.querySelector('[data-captains-three]'),help=root?.querySelector('[data-captains-help]');
        const box=el=>{if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
        const canvas=box(input),surface=box(gpu),hint=box(help);
        const visible=r=>!!r&&r.width>0&&r.height>0&&r.x>=0&&r.y>=0&&r.right<=innerWidth+2&&r.bottom<=innerHeight+2;
        const aligned=!!canvas&&!!surface&&['x','y','width','height'].every(k=>Math.abs(canvas[k]-surface[k])<=1);
        return {width:innerWidth,height:innerHeight,canvas,surface,hint,scrollWidth:document.documentElement.scrollWidth,
          ok:visible(canvas)&&visible(surface)&&visible(hint)&&aligned&&canvas.height>=160&&hint.bottom>=innerHeight-2&&getComputedStyle(gpu).visibility==='visible'&&document.documentElement.scrollWidth<=innerWidth+2&&document.documentElement.scrollHeight<=innerHeight+2&&!!space&&space.scrollHeight<=space.clientHeight+2};
      };
      for(const [width,height] of [[1920,1080],[1366,768]]){
        await p.setViewportSize({width,height});
        // These two cases exercise both distinct HUD heights; the other two
        // combinations have the same layout and already passed RTP checks.
        for(const [top,floating] of [[true,false],[false,true]]){
          await mode(top,floating);await p.evaluate(()=>window.scrollTo(0,0));
          try{await p.waitForFunction(`(${measure.toString()})().ok`,null,{timeout:5000});}catch(error){
            if(error.name!=="TimeoutError")throw error;
          }
          const measured=await p.evaluate(measure),suffix=`-${count}-${width}x${height}-${top?'panel':'boats'}`;
          const screenshot=path.replace(/\.json$/,`${suffix}${measured.ok?'':'-FAILED'}.png`);
          await p.screenshot({path:screenshot});
          assert.ok(measured.ok,`map not fully visible at desktop viewport: ${JSON.stringify(measured)}`);
          details.push({top,floating,...measured});
        }
      }
      await mode(true,false);
      return {desktop:true,details};
    });
    if(count===2)await check("summary-viewer-terminal-privacy",async()=>{
      const watcher=pages[1];
      await watcher.evaluate(()=>window.captainsFixture.summary());
      await watcher.waitForFunction(()=>document.querySelectorAll("[data-captains-score-seat]").length===8&&!document.querySelector("[data-captains-board] video"));
      await watcher.evaluate(()=>window.captainsFixture.finishing());
      await watcher.waitForFunction(()=>document.querySelector("[data-captains-board]")?.closest("[inert]"));
      const privateViews="[data-captains-board] video,[data-captains-board] img,[data-captains-renderer]";
      assert.equal(await watcher.locator(privateViews).count(),0);
      await watcher.evaluate(()=>window.captainsFixture.finish());
      await watcher.locator("[data-captains-result]").waitFor();
      assert.equal(await watcher.locator(privateViews).count(),0);
      await watcher.evaluate(()=>window.captainsFixture.rematch());
    });
    if(profileSeconds)await check(`${count}:browser-performance`,async()=>{
      const p=page(),details=[];report.browserProfiles??=[];
      const evidence={count,seconds:profileSeconds,controlled,gpuMode:hardware?"headed-default":"headless-swiftshader",windows:details};report.browserProfiles.push(evidence);save();
      const prior=await Promise.all(pages.map(stateOf));
      if(controlled){
        await Promise.all(pages.map(q=>q.evaluate(()=>window.captainsFixture.show("none"))));
        await Promise.all(pages.map(q=>q.waitForFunction(()=>!document.querySelector('[data-captains-board]'))));
        await p.bringToFront();await delay(1500);
        evidence.idle=await p.evaluate(measureIdleCadence,profileSeconds);save();
        assert.ok(evidence.idle.ok,"Idle control evidence invalid");
        await p.evaluate(()=>window.captainsFixture.show("board"));
        await p.waitForFunction(()=>document.querySelector('[data-captains-renderer="three-webgl"]'),null,{timeout:30000});
      }
      const active=controlled?[p]:pages;
      await Promise.all(active.map(q=>q.evaluate(()=>window.captainsFixture.profileStart())));
      try{
        for(const [top,floating] of [[true,false],[true,true],[false,true],[false,false]]){
          await mode(top,floating);await p.bringToFront();await delay(1000);
          const result=await p.evaluate(measureBrowserWindow,{seconds:profileSeconds,expectedPeers:count-1,expectedVideos:count*(Number(top)+Number(floating))});
          details.push({top,floating,...result});save();
          assert.ok(result.ok,`Browser profile evidence invalid: ${count} participants; panel=${top}; boats=${floating}`);
        }
        if(controlled){
          await p.evaluate(()=>window.captainsFixture.profileStop());
          // Fresh synthetic epoch avoids decreasing tick/map revision at feed restart.
          await p.evaluate(()=>window.captainsFixture.rematch());
          await p.waitForFunction(()=>document.querySelector('[data-captains-renderer="three-webgl"]'),null,{timeout:30000});
          await mode(true,false);
          await p.evaluate(()=>window.captainsFixture.profileStart(true));await delay(1000);
          evidence.stableTerrain=await p.evaluate(measureBrowserWindow,{seconds:profileSeconds,expectedPeers:count-1,expectedVideos:count});save();
          assert.ok(evidence.stableTerrain.ok,"Stable-terrain control evidence invalid");
        }
      }finally{
        evidence.pageFeeds=await Promise.all(active.map(q=>q.evaluate(()=>window.captainsFixture.profileStop())));save();
      }
      // Reset only the synthetic game epoch; the real room AV/radio stays mounted.
      const before=trackIds(await stateOf(p));await Promise.all(pages.map(q=>q.evaluate(()=>window.captainsFixture.rematch())));
      await mode(true,false);assert.equal(trackIds(await stateOf(p)),before,"profile reset replaced media tracks");
      const after=await Promise.all(pages.map(stateOf));
      assert.ok(after.every((s,i)=>trackIds(s)===trackIds(prior[i])),"control changed room AV tracks");
      return {windows:details.length};
    });
    if(soakRounds)await check(`${count}:repeated-round-soak`,async()=>{
      const p=page(),prior=await Promise.all(pages.map(stateOf));
      const evidence={count,rounds:soakRounds,seconds:soakSeconds,controlled:true,gpuMode:"headed-default",windows:[],complete:false};
      report.soaks??=[];report.soaks.push(evidence);save();
      const assertRoomRetained=async()=>{
        const current=await Promise.all(pages.map(stateOf));
        for(let i=0;i<current.length;i++){
          const s=current[i];assert.equal(trackIds(s),trackIds(prior[i]),`room tracks replaced on client ${i}`);
          assert.equal(s.connections.length,count-1);assert.ok(s.connections.every(x=>x==="connected"));
          assert.equal(s.radio.source,prior[i].radio.source,`radio source replaced on client ${i}`);
          assert.ok(s.radio.source&&!s.radio.paused&&s.radio.ready>=2&&s.radioBlocked===0,"radio unhealthy");
          assert.equal(s.relayFailures,0);assert.equal(s.status,"");
        }
      };
      // Same co-located AV peers, one foreground renderer. No claim that this
      // is a distributed room or that synthetic rounds are actual game results.
      await Promise.all(pages.slice(1).map(q=>q.evaluate(()=>window.captainsFixture.show("none"))));
      await Promise.all(pages.slice(1).map(q=>q.waitForFunction(()=>!document.querySelector('[data-captains-board]'))));
      await p.bringToFront();
      await p.waitForFunction(()=>{const r=window.captainsFixture.state().radio;return !r.paused&&r.ready>=2&&r.time>0;});
      const layouts=[[true,false],[true,true],[false,true],[false,false]];
      for(let i=0;i<soakRounds;i++){
        const [top,floating]=layouts[i%layouts.length];
        const row={round:i+1,top,floating,passed:false};evidence.windows.push(row);save();
        try{
          await p.evaluate(()=>window.captainsFixture.rematch());
          await p.waitForFunction(()=>document.querySelector('[data-captains-renderer="three-webgl"]'),null,{timeout:30000});
          await mode(top,floating);await p.bringToFront();
          await p.evaluate(()=>window.captainsFixture.profileStart());await delay(1000);
          try{row.measurement=await p.evaluate(measureBrowserWindow,{seconds:soakSeconds,expectedPeers:count-1,expectedVideos:count*(Number(top)+Number(floating))});}
          finally{row.feed=await p.evaluate(()=>window.captainsFixture.profileStop());save();}
          const m=row.measurement;assert.ok(m.ok,"invalid soak measurement");
          assert.ok(m.gpu?.renderer&&!/swiftshader|llvmpipe|software rasterizer|basic render/i.test(m.gpu.renderer),"actual hardware renderer not established");
          assert.ok(m.snapshots.hz>=8,"synthetic feed below 8 Hz");
          // Frame cadence and video drop figures are evidence, not an automatic
          // release verdict. Record excursions for review rather than hide them.
          row.performanceWarning=m.frameCadence.fps<27||m.frameCadence.p95Ms>50;
          await assertRoomRetained();
          await p.evaluate(()=>window.captainsFixture.show("result"));
          await p.waitForFunction(()=>document.querySelectorAll('[data-captains-result-seat]').length===8&&!document.querySelector('[data-captains-board]')&&!document.querySelector('[data-captains-three]')&&!document.querySelector('[data-captains-score-seat] video,[data-captains-boat-seat] video'));
          await p.waitForFunction(n=>document.querySelectorAll('[data-test-voices] audio').length===n,count-1);
          await assertRoomRetained();assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
          row.passed=true;console.log(`Captains soak ${count}: round ${i+1}/${soakRounds} — ${m.frameCadence.fps} FPS, ${m.snapshots.hz} Hz`);
        }catch(error){row.error=String(error).slice(0,2000);throw error;}finally{save();}
      }
      await Promise.all(pages.map(q=>q.evaluate(()=>window.captainsFixture.rematch())));
      await mode(true,false);await assertRoomRetained();evidence.complete=true;save();
      return {rounds:soakRounds,secondsPerRound:soakSeconds,warnings:evidence.windows.filter(w=>w.performanceWarning).length};
    });
    await check(`${count}:camera-fallback`,async()=>{const p=page(),other=pages[1];await other.evaluate(()=>window.captainsFixture.camera());await p.waitForFunction(()=>document.querySelector('[data-captains-score-seat="1"] img')&&!document.querySelector('[data-captains-score-seat="1"] video'),null,{timeout:15000});await other.evaluate(()=>window.captainsFixture.camera());await ready(p,count-1);await mode(true,false);});
    await check(`${count}:steering-pause-rematch-and-radio`,async()=>{const p=page();const before=await stateOf(p);await p.waitForFunction(()=>{const r=window.captainsFixture.state().radio;return !r.paused&&r.ready>=2&&r.time>0;},null,{timeout:15000});const old=await stateOf(p),canvas=p.locator('[data-captains-board] canvas[tabindex="0"]');await canvas.focus();await p.keyboard.down("ArrowUp");try{await p.waitForFunction(n=>window.captainsFixture.state().inputs>n,before.inputs);}finally{await p.keyboard.up("ArrowUp");}await p.evaluate(()=>window.captainsFixture.block(true));await p.waitForFunction(()=>document.querySelector('[data-captains-board]')?.closest('[inert]'));const blocked=await stateOf(p);await p.keyboard.down("Space");await delay(150);await p.keyboard.up("Space");assert.equal((await stateOf(p)).inputs,blocked.inputs,"pending transition accepted input");await p.evaluate(()=>window.captainsFixture.block(false));await p.waitForFunction(()=>!document.querySelector('[data-captains-board]')?.closest('[inert]'));await p.evaluate(()=>window.captainsFixture.step(2,true));const paused=await stateOf(p);await canvas.focus();await p.keyboard.down("Space");await delay(150);await p.keyboard.up("Space");assert.equal((await stateOf(p)).inputs,paused.inputs);await Promise.all(pages.map(q=>q.evaluate(()=>window.captainsFixture.rematch())));await mode(true,false);await p.waitForFunction(()=>document.querySelector('[data-captains-renderer="three-webgl"]'),null,{timeout:30000});const now=await stateOf(p);assert.equal(trackIds(now),trackIds(old),"rematch replaced media tracks");assert.equal(now.radio.source,old.radio.source,"rematch replaced radio source");assert.equal(now.radioBlocked,0);return {inputs:now.inputs,radioRetained:true};});
    await check(`${count}:observer-cannot-steer`,async()=>{const p=pages[count-1];await p.bringToFront();const old=await stateOf(p);await p.evaluate(()=>window.captainsFixture.observe());await p.waitForFunction(()=>document.querySelectorAll('[data-captains-score-seat]').length===8&&document.querySelector('[data-captains-helm]')?.hidden===true);const canvas=p.locator('[data-captains-board] canvas[tabindex="0"]');await canvas.focus();await p.keyboard.down("ArrowUp");await delay(180);await p.keyboard.up("ArrowUp");assert.equal((await stateOf(p)).inputs,old.inputs);assert.equal(trackIds(await stateOf(p)),trackIds(old));await page().bringToFront();});
    await check(`${count}:scope-exit-and-revocation`,async()=>{const p=page(),leaving=pages[count-1],old=await stateOf(leaving),remaining=await stateOf(p),oldLocal=old.local.map(t=>t.id).sort();await leaving.evaluate(()=>window.captainsFixture.revoke());await leaving.waitForFunction(()=>document.querySelectorAll('[data-captains-score-seat]').length===0&&document.querySelectorAll('[data-captains-board] video').length===0);locations[count-1]="lounge";revision++;await scope();await leaving.waitForFunction(()=>Object.keys(window.captainsFixture.state().remote).length===0);await p.waitForFunction(n=>Object.keys(window.captainsFixture.state().remote).length===n,count-2);const current=await stateOf(leaving);assert.deepEqual(current.local.map(t=>t.id).sort(),oldLocal,"scope exit stopped local capture");assert.notEqual(current.radio.source,old.radio.source);assert.equal((await stateOf(p)).radio.source,remaining.radio.source);await leaving.evaluate(()=>window.captainsFixture.show("none"));await leaving.waitForFunction(()=>!document.querySelector('[data-captains-board]'));await leaving.waitForFunction(()=>{const r=window.captainsFixture.state().radio;return !r.paused&&r.ready>=2&&r.time>0;});locations[count-1]=child;revision++;await scope();await Promise.all(pages.map(q=>ready(q,count-1)));await leaving.evaluate(()=>window.captainsFixture.observe());await leaving.waitForFunction(()=>document.querySelectorAll('[data-captains-score-seat]').length===8);assert.deepEqual((await stateOf(leaving)).local.map(t=>t.id).sort(),oldLocal);return {removedPeers:count-1,localCapturePreserved:true,rejoined:true};});
    await check(`${count}:result-tutorial-layout-and-cleanup`,async()=>{const p=page();await p.evaluate(()=>window.captainsFixture.show("result"));await p.waitForFunction(()=>document.querySelectorAll('[data-captains-result-seat]').length===8&&document.querySelector('[data-captains-result-seat="0"][data-winner="true"]'));for(const [width,height] of [[1920,1080],[1366,768],[600,800],[320,640]]){await p.setViewportSize({width,height});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),`result overflow at ${width}`);}await p.setViewportSize({width:1366,height:768});await p.evaluate(()=>window.captainsFixture.show("tutorial"));await p.locator('[data-captains-tutorial] > button').click();await p.locator('[data-captains-tutorial] svg').waitFor();const inputBefore=(await stateOf(p)).inputs;await p.locator('[data-captains-tutorial] [tabindex="0"]').focus();for(const key of ["ArrowRight","ArrowRight","ArrowRight","ArrowUp","ArrowUp","ArrowLeft","ArrowLeft","ArrowLeft","ArrowDown"])await p.keyboard.press(key);await p.getByRole("button",{name:"\u0421\u043e\u043f\u0435\u0440\u043d\u0438\u043a \u0442\u0435\u0440\u044f\u0435\u0442 \u043b\u043e\u0434\u043a\u0443",exact:true}).click();await p.getByRole("button",{name:"\u0412\u0435\u0440\u043d\u0443\u0442\u044c\u0441\u044f \u043a \u0441\u043e\u0445\u0440\u0430\u043d\u0451\u043d\u043d\u043e\u043c\u0443 \u043a\u043e\u043d\u0446\u0443 \u0441\u0435\u0442\u0438",exact:true}).click();await p.getByRole("button",{name:"\u0417\u0430\u043a\u0440\u044b\u0442\u044c \u043e\u0431\u0443\u0447\u0435\u043d\u0438\u0435",exact:true}).waitFor();assert.equal((await stateOf(p)).inputs,inputBefore,"tutorial sent game commands");const done=await Promise.all(pages.map(q=>q.evaluate(()=>window.captainsFixture.dispose())));assert.ok(done.every(x=>x.tracks>0&&x.allEnded),"media tracks not ended");await Promise.all(pages.map(q=>q.waitForFunction(()=>!document.querySelector('[data-captains-board]')&&!document.querySelector('[data-test-voices] audio')&&!document.querySelector('[data-test-radio]').getAttribute('src'))));assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);return {disposed:done.map(x=>x.tracks)};});
  }finally{closing=true;await context.close();}
}
try{let origin;await check("isolated-build",async()=>{origin=await build();});browser=await chromium.launch({headless:!hardware,args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--autoplay-policy=no-user-gesture-required",...(hardware?[]:["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]),"--disable-background-timer-throttling","--disable-renderer-backgrounding","--disable-backgrounding-occluded-windows"]});for(const count of counts)await scenario(origin,count);report.passed=true;}finally{save();console.log("Captains acceptance report:",path);if(browser)await browser.close();if(server){server.kill();await Promise.race([once(server,"close"),delay(3000)]);}if(temp)rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
