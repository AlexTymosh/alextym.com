#!/usr/bin/env node
// Real React + production playback lifecycle and native browser audio.
// Synthetic HTTP, presentation and media-grant ports; no external radio or WAN.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {join,resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const host=createRequire(resolve(root,"frontend/package.json"));
const {chromium,expect}=host("@playwright/test"),ts=host("typescript"),source=resolve(root,"portfolio/sameplace/frontend/src");
const modules={};
for(const [key,pkg,file] of [["react","react","react.production.js"],["react/jsx-runtime","react","react-jsx-runtime.production.js"],["react-dom","react-dom","react-dom.production.js"],["react-dom/client","react-dom","react-dom-client.production.js"]])modules[key]=readFileSync(join(dirname(host.resolve(`${pkg}/package.json`)),"cjs",file),"utf8");
const domRequire=createRequire(host.resolve("react-dom/client"));
modules.scheduler=readFileSync(join(dirname(domRequire.resolve("scheduler/package.json")),"cjs","scheduler.production.js"),"utf8");
for(const file of ["music/SharedPlayback.ru.tsx","music/shared-playback.ts","music/local-audio.ts","music/library-files.ts","music/library-model.ts","decor/location-radio.ts","decor/audio.ts","social/local-chat.ts","media/scope-fence.ts","media/preferences.ts"]){
 const result=ts.transpileModule(readFileSync(join(source,file),"utf8"),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});
 assert.equal(result.diagnostics.length,0,file);modules[file.replace(/\.tsx?$/,"")]=result.outputText;
}
// Only the network and leaf controls are substituted. The actual SharedPlayback
// component still owns its effects, scope remounts, native audio, enable and grants.
modules["rooms/client"]=`exports.RoomRequestError=class extends Error{};exports.roomRequest=(path,body,signal)=>window.sessionFixture.request(path,body,signal);`;
modules["music/MusicControls.ru"]=`const React=require("react");exports.MusicControls=p=>React.createElement("div",{"data-session-page":p.page?.membership_id??"","data-session-desired":p.page?.state.desired??"","data-session-unlocked":String(!!p.unlocked),"data-session-source":p.page?.state.source.kind??""},React.createElement("button",{type:"button","data-testid":"session-enable",onClick:p.unlock},"Enable"));`;
const factories=Object.entries(modules).map(([id,code])=>`${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n");
const bundle=`(()=>{const process={env:{NODE_ENV:"production"}},factories={${factories}},cache={};function load(id,from=""){if(id.startsWith(".")){const parts=from.split("/").slice(0,-1);for(const p of id.split("/")){if(p==="..")parts.pop();else if(p!==".")parts.push(p);}id=parts.join("/");}if(cache[id])return cache[id].exports;if(!Object.hasOwn(factories,id))throw Error("Unexpected module: "+id);const module={exports:{}};cache[id]=module;factories[id](module,module.exports,dep=>load(dep,id));return module.exports;}
 const React=load("react"),root=load("react-dom/client").createRoot(document.getElementById("root")),Playback=load("music/SharedPlayback.ru").SharedPlayback,{sharedTarget}=load("music/shared-playback"),{DEFAULT_AUDIO}=load("media/preferences"),id=n=>n.toString(16).padStart(32,"0"),version="a".repeat(64),owner=id(1),trackId=id(9),contexts=[],requests=[],published=[],stops=[],loads=new WeakMap(),sinks=new WeakMap(),audios=[];
 const NativeContext=window.AudioContext;window.AudioContext=class extends NativeContext{constructor(...args){super(...args);contexts.push(this);}};
 const originalLoad=HTMLMediaElement.prototype.load;HTMLMediaElement.prototype.load=function(){loads.set(this,(loads.get(this)??0)+1);return originalLoad.call(this);};
 // The browser has no physical output device in CI; verify routing requests,
 // not a real speaker change. Native decoding/play/pause/close are untouched.
 Object.defineProperty(HTMLMediaElement.prototype,"setSinkId",{configurable:true,writable:true,value:function(value){sinks.set(this,value);return Promise.resolve();}});
 const create=document.createElement.bind(document);document.createElement=function(name,...args){const el=create(name,...args);if(name.toLowerCase()==="audio")audios.push(el);return el;};
 function wav(){const rate=8000,frames=rate*45,bytes=new Uint8Array(44+frames*2),v=new DataView(bytes.buffer),str=(at,s)=>{for(let i=0;i<s.length;i++)bytes[at+i]=s.charCodeAt(i);};str(0,"RIFF");v.setUint32(4,bytes.length-8,true);str(8,"WAVEfmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,"data");v.setUint32(40,frames*2,true);for(let i=0;i<frames;i++)v.setInt16(44+i*2,Math.round(Math.sin(i*2*Math.PI*440/rate)*4000),true);return new File([bytes],"fixture.wav",{type:"audio/wav"});}
 const file=wav();let deferFile=false,pendingFile=null,token=null,grant=null,target=null,settings={music:37,output:"fixture-output",musicMute:false},account="fixture-account",meeting=3,connection=4,revision=1,open=true,invalidator=null;
 const provider={current:{musicScope:()=>token,selectMusic:(scope,publisher)=>{if(scope!==token||publisher!=="self"||grant)return null;return grant={scope,publisher};},publishMusic:(candidate,track)=>{if(candidate!==grant||candidate.scope!==token)return false;if(!published.some(x=>x.grant===candidate&&x.track===track))published.push({grant:candidate,track});return true;},stopMusic:candidate=>{stops.push(candidate);if(grant===candidate)grant=null;}}};
 const access={current:(_track,signal)=>{if(!deferFile)return Promise.resolve(file);return new Promise(resolve=>{pendingFile={signal,resolve};});}};
 const registerInvalidate=fn=>{invalidator=fn;return()=>{if(invalidator===fn)invalidator=null;};};
 const onPlayingState=()=>{},updateAudio=change=>{settings={...settings,...change};render();},people=[{id:owner,nickname:"Fixture",self:true}];
 function render(){root.render(React.createElement(Playback,{target,revision,version,queueEnabled:true,skinProfile:{account,template:"fixture"},open,people,provider,fileAccess:access,registerInvalidate,preferences:{...DEFAULT_AUDIO,...settings},speaking:false,updateAudio,onPlayingState}));}
 function enter(n,location,options={}){meeting=options.meeting??meeting;connection=options.connection??connection;account=options.account??account;revision=1;target=sharedTarget("fixture-room",{meetingId:id(meeting),connectionId:id(connection),membershipId:id(n),locationId:location},{protocol:1,catalogue_version:version},owner);if(!target)throw Error("Invalid fixture scope");token={meetingId:target.proof.meeting_id,locationId:location};render();}
 function request(path,body,signal){if(body.op!=="view")throw Error("Unexpected command: "+body.op);return new Promise(resolve=>requests.push({path,body,signal,resolve,done:false}));}
 function reply(n,desired="playing",kind="radio",station="radio_roks",epoch=50,generation=60){const membership=id(n),p={membership_id:membership,state:{revision:1,playback_epoch:id(epoch),source:kind==="personal"?{kind,publisher_id:owner,generation:id(generation),playlist_id:null,track_id:trackId,entry_index:0}:{kind:"radio",source_id:station},desired,readiness:desired==="playing"?"ready":"idle",position_ms:kind==="personal"?500:0,server_now_ms:Date.now(),deadline_ms:null,recovering:false,shuffle:false,repeat:"off",can_control:true},sources:{radio_roks:{id:"radio_roks",mode:"live_radio",available:true,duration_ms:null,url:"https://radio.fixture.invalid/one.wav"},retro_radio:{id:"retro_radio",mode:"live_radio",available:true,duration_ms:null,url:"https://radio.fixture.invalid/two.wav"}},publishers:kind==="personal"?[{publisher_id:owner,generation:id(generation),track_count:1,playlist_count:0}]:[],catalogue_version:version,can_moderate:true,can_publish:true,consent:kind==="personal"?{generation:id(generation+100),allowed:true}:null};const selected=requests.filter(x=>!x.done&&x.body.membership_id===membership);if(!selected.length)throw Error("No pending view for "+n);for(const r of selected){r.done=true;r.resolve(p);}}
 const node=()=>document.querySelector("#root > audio");
 const saved=[];
 function snapshot(){const el=node(),last=contexts.at(-1),monitor=audios.filter(x=>x.srcObject instanceof MediaStream).at(-1),live=published.filter(x=>x.track.readyState==="live");return {node:!!el,src:el?.getAttribute("src")??null,paused:el?.paused??true,time:el?.currentTime??0,volume:el?.volume??null,muted:el?.muted??null,loadCalls:el?loads.get(el)??0:0,sink:el?sinks.get(el)??null:null,contexts:contexts.map(c=>c.state),contextCount:contexts.length,contextState:last?.state??null,published:published.length,liveTracks:live.length,grant:!!grant,stops:stops.length,monitor:monitor?{volume:monitor.volume,muted:monitor.muted,paused:monitor.paused,sink:sinks.get(monitor)??null}:null,hasInvalidator:!!invalidator};}
 window.sessionFixture={request,enter,reply,snapshot,pending:n=>requests.some(r=>!r.done&&r.body.membership_id===id(n)),aborted:n=>requests.some(r=>r.body.membership_id===id(n)&&r.signal.aborted),save:()=>{saved.push({node:node(),context:contexts.at(-1),track:published.at(-1)?.track});return saved.length-1;},compare:i=>({sameNode:node()===saved[i].node,sameContext:contexts.at(-1)===saved[i].context,oldContext:saved[i].context?.state??null,oldTrack:saved[i].track?.readyState??null,oldNodePaused:saved[i].node?.paused??true,oldNodeSrc:saved[i].node?.getAttribute("src")??null}),preferences:change=>updateAudio(change),visibility:value=>{open=value;render();},defer:value=>{deferFile=value;},filePending:()=>!!pendingFile,finishFile:()=>{const p=pendingFile;if(!p)throw Error("No delayed file");pendingFile=null;p.resolve(file);return p.signal.aborted;},unmount:()=>root.unmount()};})();`;
function wave(){const rate=8000,frames=rate*45,b=Buffer.alloc(44+frames*2);b.write("RIFF",0);b.writeUInt32LE(b.length-8,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(frames*2,40);for(let i=0;i<frames;i++)b.writeInt16LE(Math.round(Math.sin(i*2*Math.PI*330/rate)*4000),44+i*2);return b;}
const wav=wave(),browser=await chromium.launch({headless:true,args:["--autoplay-policy=no-user-gesture-required","--mute-audio"]});
try{
 const page=await browser.newPage(),errors=[],unexpected=[];page.on("pageerror",error=>errors.push(error.message));
 await page.route("**/*",async route=>{const url=new URL(route.request().url());if(url.href==="https://fixture.invalid/")return route.fulfill({status:200,contentType:"text/html",body:'<!doctype html><link rel="icon" href="data:,"><div id="root"></div>'});
  if(url.hostname==="radio.fixture.invalid"&&["/one.wav","/two.wav"].includes(url.pathname)){
   const range=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range??""),headers={"accept-ranges":"bytes","access-control-allow-origin":"*"};
   if(range){const start=Number(range[1]),end=Math.min(range[2]?Number(range[2]):wav.length-1,wav.length-1);if(start>=wav.length||end<start)return route.fulfill({status:416,headers:{...headers,"content-range":`bytes */${wav.length}`}});return route.fulfill({status:206,contentType:"audio/wav",headers:{...headers,"content-range":`bytes ${start}-${end}/${wav.length}`},body:wav.subarray(start,end+1)});}
   return route.fulfill({status:200,contentType:"audio/wav",headers,body:wav});
  }unexpected.push(url.hostname);return route.abort();});
 await page.goto("https://fixture.invalid/");await page.addScriptTag({content:bundle});
 const invoke=(method,...args)=>page.evaluate(({method,args})=>window.sessionFixture[method](...args),{method,args});
 const state=()=>invoke("snapshot"),poll=(fn,message)=>expect.poll(fn,{message,timeout:12000}).toBe(true);
 const enter=async(n,loc,options={})=>{await invoke("enter",n,loc,options);await poll(()=>invoke("pending",n),`view ${n}`);};
 const reply=async(n,...args)=>{await invoke("reply",n,...args);await expect(page.locator("[data-session-page]")).toHaveAttribute("data-session-page",n.toString(16).padStart(32,"0"));};
 const enable=async()=>{await page.getByTestId("session-enable").click();await poll(async()=>{const s=await state();return s.contextState==="running";},"real AudioContext running");};
 const playing=()=>poll(async()=>{const s=await state();return !s.paused&&s.time>0;},"native radio playing");
 await enter(10,"lounge");await reply(10);await enable();await playing();
 const saved=await invoke("save"),before=await state();assert.equal(before.contextCount,1);assert.ok(Math.abs(before.volume-.37)<.0001);assert.equal(before.sink,"fixture-output");
 await invoke("preferences",{musicMute:true});await poll(async()=>{const s=await state();return s.muted&&s.volume===0;},"mute applied");
 await enter(11,"table");await poll(async()=>{const s=await state(),c=await invoke("compare",saved);return c.sameNode&&c.sameContext&&s.paused&&s.src===before.src&&s.loadCalls===before.loadCalls;},"park same decoder silently pending fresh view");
 await reply(11);await playing();let current=await state();assert.equal(current.loadCalls,before.loadCalls);assert.equal(current.contextCount,1);assert.ok(current.muted);assert.equal(current.sink,"fixture-output");
 await invoke("preferences",{musicMute:false});await poll(async()=>{const s=await state();return !s.muted&&Math.abs(s.volume-.37)<.0001;},"restore local gain");
 await invoke("visibility",false);await invoke("visibility",true);assert.equal((await invoke("compare",saved)).sameNode,true);assert.equal((await state()).contextCount,1);
 console.log("PASS UX01-D2B public handoff retains native decoder, unlock, gain, mute and output request");
 await enter(12,"lounge");await enter(13,"table");assert.equal(await invoke("aborted",12),true);await invoke("reply",12);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await expect(page.locator("[data-session-page]")).toHaveAttribute("data-session-page","");assert.equal((await state()).paused,true);
 await reply(13,"stopped","radio","retro_radio");assert.equal((await state()).paused,true);assert.notEqual((await state()).src,before.src);
 console.log("PASS UX01-D2B stale view cannot resume old radio; destination Stop wins");
 await enter(14,"lounge");await reply(14,"playing","personal","radio_roks",51,61);
 await poll(async()=>{const s=await state();return s.liveTracks===1&&s.grant&&!!s.monitor&&!s.monitor.paused;},"real local audio graph playing");
 const oldGraph=await invoke("save");current=await state();assert.equal(current.contextCount,1);assert.equal(current.paused,true);assert.equal(current.src,null);assert.ok(Math.abs(current.monitor.volume-.37)<.0001);assert.equal(current.monitor.sink,"fixture-output");
 await invoke("preferences",{musicMute:true});await poll(async()=>{const s=await state();return s.monitor?.muted===true&&s.liveTracks===1;},"personal monitor mute does not stop outgoing track");
 await enter(15,"table");await poll(async()=>{const s=await state(),c=await invoke("compare",oldGraph);return c.oldTrack==="ended"&&c.sameContext&&s.liveTracks===0&&!s.grant;},"previous personal grant and graph closed before new view");
 await reply(15,"playing","personal","radio_roks",52,62);await poll(async()=>{const s=await state();return s.liveTracks===1&&s.grant&&s.published===2&&s.monitor?.muted===true;},"fresh personal graph and retained mute");assert.equal((await state()).contextCount,1);
 await invoke("defer",true);await enter(16,"lounge");await reply(16,"playing","personal","radio_roks",53,63);await poll(()=>invoke("filePending"),"delayed file read");
 await enter(17,"table");await reply(17,"stopped");assert.equal(await invoke("finishFile"),true);await invoke("defer",false);await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));current=await state();assert.equal(current.published,2);assert.equal(current.liveTracks,0);assert.equal(current.grant,false);assert.equal(current.paused,true);
 console.log("PASS UX01-D2B old personal graph and grant revoked; stale file access fenced");
 await invoke("preferences",{musicMute:false});
 // Each private/account/meeting/connection boundary must dispose the old native
 // node and context. A fresh public session may not inherit audio unlock.
 const boundaries=[[18,"gossip",{}],[19,"lounge",{}],[20,"lounge",{connection:5}],[21,"lounge",{meeting:6}],[22,"lounge",{account:"other-fixture"}]];
 for(const [n,location,options] of boundaries){const old=await invoke("save");await enter(n,location,options);await poll(async()=>{const c=await invoke("compare",old);return !c.sameNode&&c.oldContext==="closed"&&c.oldNodePaused&&c.oldNodeSrc===null;},`boundary ${n} disposal`);await reply(n);assert.equal((await state()).paused,true);await expect(page.locator("[data-session-page]")).toHaveAttribute("data-session-unlocked","false");await enable();await playing();}
 const last=await invoke("save");await invoke("unmount");await poll(async()=>{const s=await state(),c=await invoke("compare",last);return !s.node&&s.contexts.every(x=>x==="closed")&&s.liveTracks===0&&!s.grant&&!s.hasInvalidator&&c.oldNodePaused&&c.oldNodeSrc===null;},"unmount releases every session resource");
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);console.log("PASS UX01-D2B private, account, meeting, connection and unmount dispose native audio resources");
 console.log("UX01-D2B React session acceptance: PASS (4 scenarios; native audio, synthetic HTTP/control/grant ports)");
}finally{await browser.close();}
