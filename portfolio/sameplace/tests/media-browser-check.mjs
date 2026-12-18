#!/usr/bin/env node
// Real MeshProvider + virtual devices + local peer signaling. No Firebase,
// accounts, STUN/TURN or paid services. Does not exercise the deployed server.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const {chromium}=requireHost("@playwright/test");
const temp=mkdtempSync(join(tmpdir(),"sameplace-media-"));
const origin="http://localhost:8765";
let browser;
try{
  const media=resolve(root,"portfolio/sameplace/frontend/src/media");
  execFileSync(process.execPath,[requireHost.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","ES2020","--lib","ES2020,DOM,DOM.Iterable","--skipLibCheck","--outDir",temp,resolve(media,"types.ts"),resolve(media,"mesh.ts")],{stdio:"inherit"});
  browser=await chromium.launch({headless:true,args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"]});
  const context=await browser.newContext({permissions:["camera","microphone"]});
  const page=await context.newPage();
  await page.route("**/*",async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    if(u.pathname==="/")return route.fulfill({contentType:"text/html",body:'<!doctype html><html><body><script type="module" src="/bootstrap.js"></script></body></html>'});
    if(u.pathname==="/bootstrap.js")return route.fulfill({contentType:"text/javascript",body:'import { MeshProvider } from "/mesh.js"; window.MeshProvider = MeshProvider;'});
    const name=u.pathname.slice(1).replace(/\.js$/,"");
    if(["mesh","types","effects","video-policy","scope-fence","music-quality"].includes(name))return route.fulfill({contentType:"text/javascript",path:join(temp,name+".js")});
    return route.abort();
  });
  await page.goto(origin+"/");
  await page.waitForFunction(()=>typeof window.MeshProvider==="function",{},{timeout:10000});
  await page.evaluate(()=>{
    const ids=["a","b","c"].map(x=>x.repeat(32)),meeting="d".repeat(32),child="e".repeat(32);
    const views=[],providers=ids.map((_,i)=>new window.MeshProvider(v=>{views[i]=v;}));
    const pair=(i,j,generation)=>`${Math.min(i,j)}${Math.max(i,j)}${generation}`.padStart(32,"0");
    const spec=(i,j,generation)=>({id:ids[j],pair:pair(i,j,generation),offerer:i<j,muted:false,microphone:true,camera:true});
    const state=(i,revision,peers)=>({type:"media.state",meeting_id:meeting,scope_revision:revision,mode:"location",joined:true,occupied:false,muted:false,peers:peers.map(([j,g])=>spec(i,j,g)),ice_servers:[]});
    const scope=(i,revision,location,peers)=>providers[i].applyRoomScope({protocol:2,location_id:location,revision,peers:peers.map(j=>ids[j])},meeting,revision);
    // transport() resets the scope. Install transport first, then authorization.
    for(const [i,provider] of providers.entries())provider.transport(frame=>{
      if(frame.type==="media.signal"){
        const target=ids.indexOf(frame.target);
        if(target<0||target===i)throw Error("Unexpected relay target");
        queueMicrotask(()=>providers[target].receive({type:"media.signal",from:ids[i],pair:frame.pair,signal:frame.signal}));
      }
      return true;
    });
    scope(0,1,"lounge",[1]);scope(1,1,"lounge",[0]);scope(2,1,child,[]);
    const old=state(0,1,[[1,1]]);
    providers[0].receive(old);providers[1].receive(state(1,1,[[0,1]]));providers[2].receive(state(2,1,[]));
    // The test intentionally observes the actual RTC objects owned by the mesh;
    // not production hooks, synthetic counters or advertised peer flags.
    const link=(i,j)=>providers[i].links.get(ids[j]);
    async function inbound(i,j){
      const l=link(i,j);if(!l||l.closed)return {audio:0,video:0};
      const counts={audio:0,video:0};
      const reports=await l.pc.getStats();
      reports.forEach(r=>{const k=r.kind??r.mediaType;if(r.type==="inbound-rtp"&&(k==="audio"||k==="video"))counts[k]+=r.bytesReceived??0;});
      return counts;
    }
    window.testMedia={ids,meeting,child,views,providers,state,scope,link,inbound,old};
  });
  const connected=async pairs=>page.waitForFunction(pairs=>pairs.every(([i,j])=>window.testMedia.views[i].connections[window.testMedia.ids[j]]==="connected"),pairs,{timeout:20000});
  async function verifyRtp(pairs){
    const base=await page.evaluate(async pairs=>Promise.all(pairs.map(([i,j])=>window.testMedia.inbound(i,j))),pairs);
    await page.waitForFunction(async({pairs,base})=>{
      const values=await Promise.all(pairs.map(([i,j])=>window.testMedia.inbound(i,j)));
      return values.every((v,i)=>v.audio>base[i].audio&&v.video>base[i].video);
    },{pairs,base},{timeout:20000,polling:250});
  }
  await connected([[0,1],[1,0]]);
  assert.equal(await page.evaluate(()=>window.testMedia.views[0].local),null);
  await page.evaluate(async()=>{const h=window.testMedia;await h.providers[1].toggle("audio");await h.providers[1].toggle("video");});
  await verifyRtp([[0,1]]);
  assert.equal(await page.evaluate(()=>window.testMedia.views[0].local),null);
  console.log("PASS: inbound audio/video RTP with both local capture tracks disabled");
  await page.evaluate(async()=>{
    const h=window.testMedia;
    for(const [i,provider] of h.providers.entries()){if(!h.views[i].microphone)await provider.toggle("audio");if(!h.views[i].camera)await provider.toggle("video");}
    h.localTracks=h.views.map(v=>v.local.getTracks());
  });
  await verifyRtp([[0,1],[1,0]]);
  console.log("PASS: audio/video RTP grows in both directions in the lounge");
  const moved=await page.evaluate(()=>{
    const h=window.testMedia,{providers,views,scope,state,ids,child}=h;
    h.oldLinks=[h.link(0,1),h.link(1,0)];
    const remote=views[1].remote[ids[0]].getTracks();
    scope(0,2,child,[2]);scope(1,2,"lounge",[]);scope(2,2,child,[0]);
    providers[0].receive(h.old); // revision 1 must not resurrect the old pair
    const result={oldClosed:h.oldLinks.every(l=>l.closed&&l.pc.signalingState==="closed"),oldRemote:remote.map(t=>t.readyState),oldVisible:!!views[1].remote[ids[0]],staleReopened:!!h.link(0,1),sameTracks:h.localTracks.every((ts,i)=>ts.every(t=>t.readyState==="live"&&views[i].local.getTracks().includes(t)))};
    providers[0].receive(state(0,2,[[2,2]]));providers[1].receive(state(1,2,[]));providers[2].receive(state(2,2,[[0,2]]));
    return result;
  });
  assert.deepEqual(moved,{oldClosed:true,oldRemote:["ended","ended"],oldVisible:false,staleReopened:false,sameTracks:true});
  await connected([[0,2],[2,0]]);await verifyRtp([[0,2],[2,0]]);
  assert.deepEqual(await page.evaluate(()=>Object.keys(window.testMedia.views[1].connections)),[]);
  console.log("PASS: A moves to C, old A/B pair is closed, new bidirectional RTP flows, local tracks retained");
  const returned=await page.evaluate(()=>{
    const h=window.testMedia,{providers,views,scope,state,ids}=h;
    const retained=h.link(0,2),retainedBack=h.link(2,0);
    // A and C are now authorized together in the lounge. The allowed pair can
    // survive this synthetic atomic membership update; new pairs use new IDs.
    scope(0,3,"lounge",[1,2]);scope(1,3,"lounge",[0,2]);scope(2,3,"lounge",[0,1]);
    providers[0].receive(h.old);
    const oldResurrected=!!h.link(0,1);
    providers[0].receive(state(0,3,[[1,3],[2,2]]));providers[1].receive(state(1,3,[[0,3],[2,3]]));providers[2].receive(state(2,3,[[0,2],[1,3]]));
    return {retained:h.link(0,2)===retained&&h.link(2,0)===retainedBack,oldResurrected,newPair:h.link(0,1)?.spec.pair!==h.old.peers[0].pair,sameTracks:h.localTracks.every((ts,i)=>ts.every(t=>t.readyState==="live"&&views[i].local.getTracks().includes(t)))};
  });
  assert.deepEqual(returned,{retained:true,oldResurrected:false,newPair:true,sameTracks:true});
  await connected([[0,1],[1,0],[0,2],[2,0],[1,2],[2,1]]);
  await verifyRtp([[0,1],[1,0],[0,2],[2,0],[1,2],[2,1]]);
  console.log("PASS: A-B-A stale revision rejected, allowed A/C connection retained, all authorized pairs receive RTP");
  const ended=await page.evaluate(()=>{const h=window.testMedia;h.providers.forEach(p=>p.transport(null));return h.localTracks.every(ts=>ts.every(t=>t.readyState==="ended"))&&h.views.every(v=>!v.camera&&!v.microphone&&Object.keys(v.remote).length===0);});
  assert.equal(ended,true);
  console.log("PASS: explicit transport teardown stops tracks and clears peers");
  console.log("SamePlace browser media transition smoke: PASS (local virtual devices; not server/hosted acceptance)");
}finally{if(browser)await browser.close();rmSync(temp,{recursive:true,force:true});}
