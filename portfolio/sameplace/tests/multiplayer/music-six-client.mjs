// Opt-in local six-client integration gate. Uses the existing synthetic ASGI harness.
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {setTimeout as sleep} from "node:timers/promises";
import {readCounters,delta,steadyEvidence,assertQuality} from "./music-resource-evidence.mjs";

export async function runSix({client,scenario,key,id,view,command,stereo,quiet,stats,metrics,until}){
 let owner,ownerId,listeners,all,trackIds,cassette;
 const connected=async()=>until("all 30 directed media links connected",async()=>{
  const counts=await Promise.all(all.map(c=>c.page.evaluate(()=>{
   const links=[...window.harness.mesh.links.values()];return links.length===5&&links.every(l=>!l.closed&&l.layout===2&&l.pc.connectionState==="connected");
  })));return counts.every(Boolean);
 },45000);
 const remember=async()=>Promise.all(all.map(c=>c.page.evaluate(()=>{
  const h=window.harness;h.resourceSocket=h.socket;h.resourceLinks=[...h.mesh.links.values()];
 })));
 const sample=async()=>({at:performance.now(),store:await stats(),counters:readCounters(await metrics()),clients:await Promise.all(all.map(c=>c.page.evaluate(()=>{
  const h=window.harness,links=[...h.mesh.links.values()];return {requests:h.requests.length,captureCalls:h.captureCalls,sameSocket:h.socket===h.resourceSocket&&h.socket.readyState===WebSocket.OPEN,sameLinks:links.length===5&&h.resourceLinks.length===5&&links.every(l=>h.resourceLinks.includes(l)&&!l.closed&&l.pc.connectionState==="connected")};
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
 await scenario("six-client temporary loss restores one new generation and all listeners",async()=>{
  const old=await view(listeners[0]),generation=old.state.source.generation,before=readCounters(await metrics());const start=performance.now();
  await owner.closeSocket();await Promise.all(listeners.map(c=>view(c,p=>p.state.readiness==="recovering")));await Promise.all(listeners.map(quiet));
  await owner.connect();await connected();await Promise.all(all.map(c=>view(c,p=>p.state.readiness==="ready"&&p.state.source.kind==="personal"&&p.state.source.generation!==generation,30000)));
  // Reconnect may restore devices asynchronously; require actual music first, AV separately.
  const audio=await audible(start,false),q=await quality();const observed=delta(before,readCounters(await metrics()));assert.equal(observed.restored,1);assert.equal(observed.deadlineFallbacks,0);
  return {audio,quality:q,counters:observed};
 });
 await scenario("expiry fallback exactly once, no automatic old source resurrection",async()=>{
  const before=readCounters(await metrics()),start=performance.now();await owner.closeSocket();
  const waiting=await Promise.all(listeners.map(c=>view(c,p=>p.state.readiness==="recovering")));await Promise.all(listeners.map(quiet));
  const fallback=await Promise.all(listeners.map(c=>view(c,p=>p.state.source.kind==="radio"&&p.state.source.source_id==="melodia_disco",45000)));
  assert.ok(fallback.every((p,i)=>p.state.server_now_ms>=waiting[i].state.deadline_ms&&p.state.desired==="playing"));const observedMs=Math.round(performance.now()-start);
  const expired=delta(before,readCounters(await metrics()));assert.equal(expired.deadlineFallbacks,1);assert.equal(expired.recoveryFallbacks,1);assert.equal(expired.restored,0);
  await owner.connect();await connected();await Promise.all(all.map(c=>view(c,p=>p.state.source.kind==="radio"&&p.state.source.source_id==="melodia_disco"&&p.publishers.some(x=>x.publisher_id===ownerId))));await Promise.all(listeners.map(quiet));await sleep(2000);
  const end=delta(before,readCounters(await metrics()));assert.equal(end.deadlineFallbacks,1);assert.equal(end.recoveryFallbacks,1);assert.equal(end.restored,0);
  assert.equal(await owner.page.evaluate(()=>window.harness.graphs.every(g=>g.track.readyState==="ended")),true);
  assert.equal(await owner.page.evaluate(()=>window.harness.mesh.sampleMusicQuality()),null);
  return {observedMs,expired,afterReconnect:end};
 });
}
