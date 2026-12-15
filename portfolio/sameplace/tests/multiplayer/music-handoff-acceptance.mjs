// Opt-in real browser/ASGI acceptance; production music and mesh controllers.
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {setTimeout as sleep} from "node:timers/promises";

export function freshLocation(snapshot, old, location) {
 const chat=snapshot?.local_chat;
 return !!chat&&snapshot.meeting_id===old.meeting_id&&chat.location_id===location&&snapshot.media_scope?.location_id===location&&chat.membership_id!==old.local_chat.membership_id&&chat.connection_id===old.local_chat.connection_id;
}
export function personalSelection(page, owner, track, desired, generation) {
 const s=page?.state,p=s?.source;
 return p?.kind==="personal"&&p.publisher_id===owner&&p.track_id===track&&s.desired===desired&&s.readiness===(desired==="paused"?"idle":"ready")&&(!generation||p.generation!==generation)&&page.publishers.some(v=>v.publisher_id===owner&&v.generation===p.generation);
}
export function radioSelection(page, station, desired) {
 return page?.state.source.kind==="radio"&&page.state.source.source_id===station&&page.state.desired===desired;
}
export async function runLocationHandoff({client,scenario,key,id,view:readView,command,stereo,quiet,move,until,rapid=false}) {
 const rapidStart=performance.now();
 const station="melodia_disco",path="/rooms/harness-room/decor/local_music_v2_page";
 let a,b,c,owner,track;
 let checkpoint="initialization";
 const mark=label=>{checkpoint=label;console.log(`  CHECK ${label}`);};
 const view=async(x,predicate,timeout)=>{
  try{return await readView(x,predicate,timeout);}
  catch(error){
   const evidence=await Promise.all([a,b,c].filter(Boolean).map(async actor=>{
    try{return await actor.page.evaluate(()=>{
     const h=window.harness,s=h.snapshot,p=h.sharedPage;
     return {location:s?.local_chat?.location_id,membership:s?.local_chat?.membership_id,revision:s?.local_radio_revision,version:s?.shared_music?.catalogue_version,sharedError:h.sharedError??null,publicationStatus:h.publicationStatus??null,page:p?{membership:p.membership_id,state:p.state,publishers:p.publishers,consent:p.consent,canPublish:p.can_publish,version:p.catalogue_version}:null,selected:!!h.meshView?.selectedMusic,liveGraphs:h.graphs.filter(g=>g.track.readyState==="live").length,requests:h.requestCount,trace:h.continuityTrace.filter(e=>["response","view:rejected","view:version-mismatch"].includes(e.event)).slice(-12)};
    });}catch{return {unavailable:true};}
   }));
   error.evidence={checkpoint,client:x.number,expected:String(predicate).slice(0,300),clients:evidence};
   error.message=`${checkpoint} (client ${x.number}): ${error.message}`;throw error;
  }
 };
 const snapshot=async x=>(await x.state()).snapshot;
 const proof=s=>({meeting_id:s.meeting_id,connection_id:s.local_chat.connection_id,membership_id:s.local_chat.membership_id});
 const place=async(x,location)=>{
  const old=await snapshot(x);
  assert.notEqual(old.local_chat.location_id,location,"Expected an actual location transition");
  await move(x,"move",{location});
  await until("fresh location membership and media scope",async()=>freshLocation(await snapshot(x),old,location),15000);
  const current=await snapshot(x);
  await view(x,p=>p.membership_id===current.local_chat.membership_id);
  return old;
 };
 const rejectOld=async(x,old)=>{
  const response=await x.request(path,{...proof(old),op:"view"},{retryRateLimit:false});
  assert.ok([403,409].includes(response.status),"Old music proof was accepted");return response.status;
 };
 const selected=async(x,desired,oldGeneration)=>view(x,p=>personalSelection(p,owner,track,desired,oldGeneration),30000);
 const reserve=async(x,desired="playing")=>view(x,p=>radioSelection(p,station,desired));
 const selectTrack=async()=>{
  const publication=await view(b,p=>p.publishers.some(v=>v.publisher_id===owner&&v.track_count===2));
  const pub=publication.publishers.find(v=>v.publisher_id===owner);
  const rev=await command(b,"select",{source:{kind:"personal",publisher_id:owner,generation:pub.generation,playlist_id:null,track_id:track}});
  const selectedPage=await view(b,p=>p.state.revision>=rev&&p.state.source.kind==="personal"&&p.state.source.track_id===track);
  if(selectedPage.state.desired!=="playing")await command(b,"play");
  return selected(b,"playing");
 };
 const oldLink=async x=>x.page.evaluate(peer=>{const h=window.harness;h.handoffOldLink=h.mesh.links.get(peer);return !!h.handoffOldLink&&!h.handoffOldLink.closed;},owner);
 const cut=async x=>{
  await quiet(x);
  await until("old peer transport closed and no selected stream",()=>x.page.evaluate(peer=>{const h=window.harness;return !!h.handoffOldLink&&h.handoffOldLink.closed&&!h.mesh.links.has(peer)&&!h.meshView.selectedMusic;},owner),15000);
  const sample=await x.page.evaluate(peer=>window.harness.sample(peer),owner);
  assert.deepEqual(sample.music.streams,[]);assert.equal(sample.output,null);
 };
 // Independent acceptance cases must not consume the previous case's fixed
 // 60-second write budget. Cool down BEFORE resetting membership, never
 // during a measured handoff or while waiting for a pending personal intent.
 const goLounge=async()=>{
  if(!rapid){mark("scenario reset: fresh rate-limit window (61 seconds)");await sleep(61000);}
  for(const x of [b,a])if((await snapshot(x)).local_chat.location_id!=="lounge")await place(x,"lounge");
 };
 await scenario("UX01-D1 three modern browsers, automatic publication and radio handoff",async()=>{
  mark("radio");
  [a,b,c]=await Promise.all([1,2,3].map(client));
  await a.ok("/rooms",key({slug:"harness-room",name:"Location music acceptance",capacity:3}));
  for(const guest of [b,c]){const room=await a.ok("/rooms/harness-room"),invite=await a.ok("/rooms/harness-room/invite",key({version:room.version,target_kind:"uid",target:guest.uid}));await guest.ok("/redeem",key({token:invite.invitation_token}));}
  for(const x of [a,b,c])await x.connect();
  owner=await id(a);track=await a.page.evaluate(()=>window.harness.trackIds[0]);
  await view(b,p=>p.publishers.some(v=>v.publisher_id===owner&&v.track_count===2));
  const rev=await command(a,"radio_play",{source_id:station});await view(a,p=>p.state.revision>=rev&&radioSelection(p,station,"playing"));
  const prior=await place(a,"table");await reserve(a);await reserve(b);
  const staleStatus=await rejectOld(a,prior);
  const stop=await command(a,"stop");await view(a,p=>p.state.revision>=stop&&p.state.desired==="stopped");await reserve(b);
  await place(b,"table");await view(b,p=>p.state.desired==="stopped");await reserve(c);
  await goLounge();await reserve(a);
  return {clients:3,radioSelectionOnly:true,independentStop:true,staleStatus};
 });
 await scenario("UX01-D1 owner-first personal handoff and scoped stereo cutover",async()=>{
  mark("owner-first");
  await selectTrack();const seek=await command(b,"seek",{position_ms:20000});
  const original=await view(b,p=>p.state.revision>seek&&personalSelection(p,owner,track,"playing")&&p.state.position_ms>=20000);
  await Promise.all([stereo(b,owner),stereo(c,owner)]);assert.ok(await oldLink(c));
  await a.page.evaluate(()=>{const h=window.harness;h.handoffOldGraphs=h.graphs.filter(g=>g.track.readyState==="live");});
  const start=performance.now(),old=await place(a,"table");
  const target=await selected(a,"playing",original.state.source.generation);
  assert.notEqual(target.state.playback_epoch,original.state.playback_epoch);
  assert.ok(target.state.position_ms>=original.state.position_ms&&target.state.position_ms<120000,"Position did not carry forward");
  assert.equal(await a.page.evaluate(()=>window.harness.handoffOldGraphs.length>0&&window.harness.handoffOldGraphs.every(g=>g.track.readyState==="ended")),true);
  const ownerReadyMs=Math.round(performance.now()-start);
  await cut(c);await reserve(c);const staleStatus=await rejectOld(a,old);
  const guestStart=performance.now();await place(b,"table");const listener=await selected(b,"playing",original.state.source.generation);
  assert.equal(listener.state.playback_epoch,target.state.playback_epoch);
  const audio=await stereo(b,owner);const listenerConfirmedMs=Math.round(performance.now()-guestStart);
  await cut(c);await reserve(c);
  // Local monitoring mute must not disable the outgoing audio grant.
  await a.page.evaluate(()=>window.harness.controller.gain(0,""));await stereo(b,owner);await a.page.evaluate(()=>window.harness.controller.gain(0.05,""));
  const result={ownerReadyMs,listenerConfirmedMs,oldGraphEnded:true,oldPeerClosed:true,staleStatus,positionBefore:original.state.position_ms,positionAfter:target.state.position_ms,newGeneration:true,localMuteIndependent:true,audio};
  await goLounge();await reserve(a);return result;
 });
 await scenario("UX01-D1 paused personal handoff stays silent at exact position",async()=>{
  mark("pause: select source in lounge");await selectTrack();
  mark("pause: seek and ready");const seek=await command(b,"seek",{position_ms:30000});await view(b,p=>p.state.revision>seek&&personalSelection(p,owner,track,"playing"));
  mark("pause: source frozen");const rev=await command(b,"pause"),before=await view(b,p=>p.state.revision>=rev&&personalSelection(p,owner,track,"paused"));
  console.log(`  Paused source position: ${before.state.position_ms} ms`);
  mark("pause: owner moves to fresh table");await place(a,"table");
  mark("pause: owner fresh publication and paused selection");const target=await selected(a,"paused",before.state.source.generation);
  assert.equal(target.state.position_ms,before.state.position_ms);mark("pause: guest joins and sees same paused selection");await place(b,"table");await selected(b,"paused",before.state.source.generation);await quiet(b);await quiet(c);
  assert.equal(await a.page.evaluate(()=>window.harness.graphs.every(g=>g.track.readyState==="ended")),true);
  if(!rapid)await goLounge();return {position:target.state.position_ms,paused:true,newGeneration:true,noLiveGraph:true};
 });
 if(rapid){
  await scenario("UX01-D3B rapid handoffs without quota cooldown",async()=>{
   const elapsedMs=Math.round(performance.now()-rapidStart);
   const clients=await Promise.all([a,b,c].map(actor=>actor.page.evaluate(()=>{
    const h=window.harness,ops=h.requests.map(r=>r.op);
    return {rateLimitHits:h.musicRateLimitHits,requests:h.requestCount,consent:ops.filter(x=>x==="consent").length,begin:ops.filter(x=>x==="begin").length,append:ops.filter(x=>x==="append").length,commit:ops.filter(x=>x==="commit").length,views:ops.filter(x=>x==="view").length};
   })));
   assert.ok(elapsedMs<60000,"Rapid run exceeded one minute (possible implicit rate-limit retry)");
   assert.ok(clients.every(c=>c.rateLimitHits===0),"429 during rapid publication or playback");
   assert.ok(clients[0].commit>=4,"Expected repeated fresh catalogue publications");
   return {elapsedMs,cooldown:false,clients};
  });
  return;
 }
 await scenario("UX01-D1 guest-first reserve and destination Stop beat later publisher",async()=>{
  mark("guest-first");
  await selectTrack();await stereo(b,owner);await stereo(c,owner);const old=await place(b,"table");await reserve(b);await quiet(b);await selected(c,"playing");
  const rev=await command(b,"stop");await view(b,p=>p.state.revision>=rev&&p.state.desired==="stopped");
  await place(a,"table");await view(a,p=>p.publishers.some(v=>v.publisher_id===owner)&&p.state.desired==="stopped"&&p.state.source.kind!=="personal",30000);
  await view(b,p=>p.publishers.some(v=>v.publisher_id===owner)&&p.state.desired==="stopped"&&p.state.source.kind!=="personal");await reserve(c);await quiet(b);await quiet(c);
  const staleStatus=await rejectOld(b,old);await goLounge();return {guestFirst:true,stopPreservedAfterPublication:true,staleStatus};
 });
 await scenario("UX01-D1 reconnect and explicit consent withdrawal remain fenced",async()=>{
  mark("reconnect");
  const before=await selectTrack();await stereo(b,owner);await a.closeSocket();await view(b,p=>p.state.readiness==="recovering");await quiet(b);await a.connect();
  const restored=await selected(b,"playing",before.state.source.generation);await stereo(b,owner);
  await a.page.evaluate(()=>window.harness.withdraw());await view(b,p=>radioSelection(p,station,"playing")&&!p.publishers.some(v=>v.publisher_id===owner));await quiet(b);await quiet(c);
  assert.equal(await a.page.evaluate(()=>window.harness.graphs.every(g=>g.track.readyState==="ended")),true);
  return {newGeneration:restored.state.source.generation!==before.state.source.generation,withdrawn:true,oldGraphEnded:true};
 });
}
