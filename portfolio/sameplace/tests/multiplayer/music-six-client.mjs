// Opt-in local six-client integration gate. Uses the existing synthetic ASGI harness.
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {setTimeout as sleep} from "node:timers/promises";
import {readCounters,delta,steadyEvidence,assertQuality} from "./music-resource-evidence.mjs";
import {runSoakClock,verifySoakResources} from "./music-soak.mjs";
import {runGameCycle} from "./music-game-cycle.mjs";

export async function runSix({client,scenario,key,id,view,command,stereo,quiet,stats,metrics,until,soak=null,games=false}){
 let owner,ownerId,listeners,all,trackIds,cassette;
 // Use only synthetic roster ordinals in reports, never SDP, credentials or RTP identifiers.
 const connected=async()=>{
  const roster=await Promise.all(all.map(id));let last=[],history=[],lastRecorded=-10000;const started=performance.now();
  try{await until("all 30 directed media links connected",async()=>{
   last=await Promise.all(all.map(c=>c.page.evaluate(roster=>{
    const h=window.harness,state=h.meshView?.state,links=[...h.mesh.links.values()];
    return {socket:h.socket?.readyState??3,joined:state?.joined===true,restoring:h.meshView?.restoring===true,expectedPeers:state?.peers.length??0,
     errorCount:h.errors.length,closeEvents:h.socketCloses.slice(),mediaStatus:/^MEDIA_[A-Z_]+$/.test(h.meshView?.status??"")?h.meshView.status:null,
     links:links.map(l=>({peer:roster.indexOf(l.spec.id)+1,offerer:l.spec.offerer,layout:l.layout,closed:l.closed,connection:l.pc.connectionState,ice:l.pc.iceConnectionState,signaling:l.pc.signalingState,negotiated:l.negotiated,remoteReady:l.remoteReady,queuedCandidates:l.candidates.length,roles:l.roles.size}))};
   },roster)));
   const elapsedMs=Math.round(performance.now()-started);
   if(elapsedMs-lastRecorded>=5000){history.push({elapsedMs,clients:last});lastRecorded=elapsedMs;if(history.length>12)history.shift();}
   if(last.some(c=>c.socket===3))throw Error("WebSocket closed during six-client media connection gate");
   return last.every(c=>c.socket===1&&c.joined&&c.expectedPeers===5&&c.links.length===5&&c.links.every(l=>!l.closed&&l.layout===2&&l.connection==="connected"));
  },45000);}catch(error){error.evidence={last,history};throw error;}
 };
 // BrowserClient.connect normally issues an explicit join. On reconnect the
 // production provider already has a resume plan; an explicit join clears it.
 // Exercise that real automatic path, not a second manual join or a retry.
 const resumeOwner=async()=>{await owner.connect({joinMedia:false});await connected();};
 const remember=async()=>Promise.all(all.map(c=>c.page.evaluate(()=>{
  const h=window.harness;h.resourceSocket=h.socket;h.resourceLinks=[...h.mesh.links.values()];
 })));
 const sample=async()=>({at:performance.now(),store:await stats(),counters:readCounters(await metrics()),clients:await Promise.all(all.map(c=>c.page.evaluate(()=>{
  const h=window.harness,links=[...h.mesh.links.values()];return {requests:h.requestCount,captureCalls:h.captureCalls,liveAudio:!!h.meshView.local?.getAudioTracks().some(t=>t.readyState==="live"),liveVideo:!!h.meshView.local?.getVideoTracks().some(t=>t.readyState==="live"),liveGraphs:h.graphs.filter(g=>g.track.readyState==="live").length,graphCount:h.graphCount,sameSocket:h.socket===h.resourceSocket&&h.socket.readyState===WebSocket.OPEN,sameLinks:links.length===5&&h.resourceLinks.length===5&&links.every(l=>h.resourceLinks.includes(l)&&!l.closed&&l.pc.connectionState==="connected")};
 })))});
 const windowSample=async()=>{await remember();const before=await sample();await sleep(12000);return steadyEvidence(before,await sample());};
 const quality=async()=>{
  let values;await until("five measured music streams",async()=>{await sleep(500);values=await Promise.all(all.map(c=>c.page.evaluate(()=>window.harness.mesh.sampleMusicQuality())));return values[0]?.outbound.measured===5&&values[0].outbound.bitrateKbps>0&&values.slice(1).every(q=>q?.inbound.measured===1&&q.inbound.bitrateKbps>0);},20000);
  return assertQuality(values[0],values.slice(1));
 };
 const audible=async(start,withAV=true)=>Promise.all(listeners.map(async c=>({...await stereo(c,ownerId,withAV),observedMs:Math.round(performance.now()-start)})));
 await scenario("six modern clients, fifteen P2P pairs, AV and idle resource baseline",async()=>{
  all=await Promise.all([1,2,3,4,5,6].map(client));[owner,...listeners]=all;
  await owner.ok("/rooms",key({slug:"harness-room",name:"Six client acceptance",capacity:6}));
  for(const guest of listeners){const room=await owner.ok("/rooms/harness-room"),invite=await owner.ok("/rooms/harness-room/invite",key({version:room.version,target_kind:"uid",target:guest.uid}));await guest.ok("/redeem",key({token:invite.invitation_token}));}
  for(const c of all)await c.connect();await connected();ownerId=await id(owner);
  ({trackIds,cassette}=await owner.page.evaluate(()=>({trackIds:window.harness.trackIds,cassette:window.harness.cassette})));
  await Promise.all(all.map(c=>c.page.evaluate(async()=>{await window.harness.mesh.toggle("audio");await window.harness.mesh.toggle("video");})));
  await Promise.all(all.map(c=>view(c,p=>p.publishers.some(x=>x.publisher_id===ownerId&&x.track_count===2))));
  await command(listeners[0],"stop");await Promise.all(all.map(c=>view(c,p=>p.state.desired==="stopped")));
  await sleep(2500);return {directedLinks:30,pairs:15,baseline:await windowSample()};
 });
 await scenario("one publisher, five listeners, real stereo and AV; steady resource budget",async()=>{
  const guest=listeners[0],pub=(await view(guest)).publishers.find(x=>x.publisher_id===ownerId);assert.ok(pub);
  const repeat=await command(guest,"repeat",{mode:"all"});await view(guest,p=>p.state.revision>=repeat);
  const select=await command(guest,"select",{source:{kind:"personal",publisher_id:ownerId,generation:pub.generation,playlist_id:cassette,track_id:trackIds[0]}});await view(guest,p=>p.state.revision>=select&&p.state.source.kind==="personal");
  const start=performance.now();await command(guest,"play");await Promise.all(all.map(c=>view(c,p=>p.state.readiness==="ready")));
  const audio=await audible(start);const before=await quality();await sleep(2000);const steady=await windowSample();const after=await quality();
  return {audio,before,after,steady};
 });
 if(soak)await scenario("bounded six-client music and AV soak with periodic evidence",async()=>{
  await remember();const baseline=await sample(),guest=listeners[0],sessions=[];
  const intervalMs=soak.seconds===90?20000:60000,durationMs=soak.seconds*1000;
  let switches=0,lastSwitch=-300000;
  try{
   for(const c of all)sessions.push(await c.context.newCDPSession(c.page));
   const result=await runSoakClock({durationMs,intervalMs,cancelled:soak.cancelled,checkpoint:soak.checkpoint,sample:async({index,elapsedMs})=>{
    const page=await view(guest,p=>p.state.source.kind==="personal"&&p.state.readiness==="ready"&&p.state.desired==="playing");
    // Do not race a natural end with an explicit command near the fixture boundary.
    if(elapsedMs-lastSwitch>=300000&&page.state.position_ms<95000){
     const previous=page.state.source.track_id,start=performance.now();
     const rev=await command(guest,"next");
     await Promise.all(all.map(c=>view(c,p=>p.state.revision>=rev&&p.state.readiness==="ready"&&p.state.source.kind==="personal"&&p.state.source.track_id!==previous)));
     switches++;lastSwitch=elapsedMs;
     await audible(start);
    }
    await Promise.all(all.map(c=>view(c,p=>p.state.source.kind==="personal"&&p.state.readiness==="ready"&&p.state.desired==="playing")));
    const audio=await audible(performance.now()),q=await quality(),current=await sample(),resources=verifySoakResources(baseline,current);
    const heap=await Promise.all(sessions.map(async session=>{
     const v=await session.send("Runtime.getHeapUsage");assert.ok(Number.isFinite(v.usedSize)&&v.usedSize>=0);return v.usedSize;
    }));
    const rss=soak.backendRss();if(process.platform==="win32"||process.platform==="linux")assert.ok(Number.isSafeInteger(rss)&&rss>0,"Backend RSS unavailable");
    const graphCount=current.clients[0].graphCount;
    if(switches>0)assert.ok(graphCount>baseline.clients[0].graphCount,"Switch did not create a fresh audio graph");
    console.log(`SOAK sample ${index+1}: ${Math.round(elapsedMs/1000)}/${soak.seconds}s; graphs=${graphCount}; tx=${q.publisher.bitrateKbps} kbps; reads=${resources.reads}; writes=${resources.writes}`);
    return {switches,audio,quality:q,resources,graphCount,liveGraphs:current.clients.map(c=>c.liveGraphs),backendRssBytes:rss,browserJsHeapBytes:heap,runnerRssBytes:process.memoryUsage().rss};
   }});
   assert.ok(switches>=1,"No explicit track switch observed");
   const final=await sample();verifySoakResources(baseline,final);
   if(soak.seconds===18000)assert.ok(final.clients[0].graphCount-baseline.clients[0].graphCount>=60,"Too few actual graph rotations during long soak");
   return {...result,requestedMs:durationMs,switches,graphRotations:final.clients[0].graphCount-baseline.clients[0].graphCount};
  }finally{await Promise.allSettled(sessions.map(s=>s.detach()));}
 });
 await scenario("six-client temporary loss restores one new generation and all listeners",async()=>{
  const old=await view(listeners[0]),generation=old.state.source.generation,before=readCounters(await metrics());const start=performance.now();
  await owner.closeSocket();await Promise.all(listeners.map(c=>view(c,p=>p.state.readiness==="recovering")));await Promise.all(listeners.map(quiet));
  await resumeOwner();await Promise.all(all.map(c=>view(c,p=>p.state.readiness==="ready"&&p.state.source.kind==="personal"&&p.state.source.generation!==generation,30000)));
  // Automatic resume must restore actual AV as well as music.
  const audio=await audible(start,true),q=await quality();const observed=delta(before,readCounters(await metrics()));assert.equal(observed.restored,1);assert.equal(observed.deadlineFallbacks,0);
  return {audio,quality:q,counters:observed};
 });
 await scenario("expiry fallback exactly once, no automatic old source resurrection",async()=>{
  const before=readCounters(await metrics()),start=performance.now();await owner.closeSocket();
  const waiting=await Promise.all(listeners.map(c=>view(c,p=>p.state.readiness==="recovering")));await Promise.all(listeners.map(quiet));
  const fallback=await Promise.all(listeners.map(c=>view(c,p=>p.state.source.kind==="radio"&&p.state.source.source_id==="melodia_disco",45000)));
  assert.ok(fallback.every((p,i)=>p.state.server_now_ms>=waiting[i].state.deadline_ms&&p.state.desired==="playing"));const observedMs=Math.round(performance.now()-start);
  const expired=delta(before,readCounters(await metrics()));assert.equal(expired.deadlineFallbacks,1);assert.equal(expired.recoveryFallbacks,1);assert.equal(expired.restored,0);
  await resumeOwner();await Promise.all(all.map(c=>view(c,p=>p.state.source.kind==="radio"&&p.state.source.source_id==="melodia_disco"&&p.publishers.some(x=>x.publisher_id===ownerId))));await Promise.all(listeners.map(quiet));await sleep(2000);
  const end=delta(before,readCounters(await metrics()));assert.equal(end.deadlineFallbacks,1);assert.equal(end.recoveryFallbacks,1);assert.equal(end.restored,0);
  assert.equal(await owner.page.evaluate(()=>window.harness.graphs.every(g=>g.track.readyState==="ended")),true);
  assert.equal(await owner.page.evaluate(()=>window.harness.mesh.sampleMusicQuality()),null);
  return {observedMs,expired,afterReconnect:end};
 });
 if(games)await scenario("Preferans game scope, actual music and AV, legal actions and rematch",()=>runGameCycle({all,ownerId,trackIds,cassette,key,id,view,command,stereo,quiet,until}));
}
