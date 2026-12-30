#!/usr/bin/env node
// Real React + production playback lifecycle and native browser audio.
// Synthetic HTTP, presentation and media-grant ports; no external radio or WAN.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {resolve} from "node:path";
import {buildMusicBrowserFixture} from "./music-browser-bundle.mjs";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const host=createRequire(resolve(root,"frontend/package.json"));
const {chromium,expect}=host("@playwright/test");
const bundle=await buildMusicBrowserFixture("session");
function wave(){const rate=8000,frames=rate*45,b=Buffer.alloc(44+frames*2);b.write("RIFF",0);b.writeUInt32LE(b.length-8,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(frames*2,40);for(let i=0;i<frames;i++)b.writeInt16LE(Math.round(Math.sin(i*2*Math.PI*330/rate)*4000),44+i*2);return b;}
const wav=wave(),browser=await chromium.launch({headless:true,args:["--autoplay-policy=no-user-gesture-required","--mute-audio"]});
try{
 const page=await browser.newPage({serviceWorkers:"block"}),errors=[],unexpected=[];page.on("pageerror",error=>errors.push(error.message));
 await page.route("**/*",async route=>{const url=new URL(route.request().url());if(url.href==="https://fixture.invalid/")return route.fulfill({status:200,contentType:"text/html",headers:{"content-security-policy":"script-src 'self'; object-src 'none'; base-uri 'none'"},body:'<!doctype html><link rel="icon" href="data:,"><div id="root"></div><script src="/bundle.js"></script>'});
   if(url.href==="https://fixture.invalid/bundle.js")return route.fulfill({status:200,contentType:"application/javascript; charset=utf-8",body:bundle});
  if(url.hostname==="radio.fixture.invalid"&&["/one.wav","/two.wav"].includes(url.pathname)){
   const range=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range??""),headers={"accept-ranges":"bytes","access-control-allow-origin":"*"};
   if(range){const start=Number(range[1]),end=Math.min(range[2]?Number(range[2]):wav.length-1,wav.length-1);if(start>=wav.length||end<start)return route.fulfill({status:416,headers:{...headers,"content-range":`bytes */${wav.length}`}});return route.fulfill({status:206,contentType:"audio/wav",headers:{...headers,"content-range":`bytes ${start}-${end}/${wav.length}`},body:wav.subarray(start,end+1)});}
   return route.fulfill({status:200,contentType:"audio/wav",headers,body:wav});
  }unexpected.push(url.hostname);return route.abort();});
 await page.goto("https://fixture.invalid/");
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
