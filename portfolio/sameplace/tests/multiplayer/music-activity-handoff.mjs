// Real guarded activity admission and private-scope acceptance, not gameplay simulation.
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {setTimeout as sleep} from "node:timers/promises";
import {freshLocation,personalSelection,radioSelection} from "./music-handoff-acceptance.mjs";
import {exactMediaGroup} from "./music-game-cycle.mjs";

export function activityTransition(snapshot, requestId){
 const chat=snapshot?.local_chat;
 assert.ok(snapshot?.meeting_id&&chat?.connection_id&&chat.membership_id&&chat.location_id,"Missing transition proof");
 assert.equal(snapshot.media_scope?.location_id,chat.location_id,"Media and chat scopes disagree");
 return {request_id:requestId,meeting_id:snapshot.meeting_id,connection_id:chat.connection_id,membership_id:chat.membership_id,location_id:chat.location_id};
}
export function publicationCounts(before,after){
 assert.ok(Number.isSafeInteger(before)&&before>=0&&Array.isArray(after)&&after.length>=before,"Invalid request evidence");
 const ops=after.slice(before).map(r=>r.op);
 return Object.fromEntries(["consent","begin","append","commit","view","event","restore"].map(op=>[op,ops.filter(x=>x===op).length]));
}
export async function runActivityHandoff({client,scenario,key,id,view,command,stereo,quiet,move,until}){
 const station="melodia_disco",path="/rooms/harness-room/decor/local_music_v2_page";
 let a,b,c,owner,guest,outsider,track,module,firstSpace;
 const snap=async actor=>(await actor.state()).snapshot;
 const proof=s=>({meeting_id:s.meeting_id,connection_id:s.local_chat.connection_id,membership_id:s.local_chat.membership_id});
 const mark=label=>console.log(`  CHECK ${label}`);
 const guarded=async(actor,fields)=>{
  const old=await snap(actor),transition=activityTransition(old,key({}).request_id);
  const response=await actor.activity("space",{...fields,transition},{retryRateLimit:false});
  assert.equal(response.status,200,`Guarded activity ${fields.action}: HTTP ${response.status} (${response.body?.detail??"unknown"})`);
  return {old,result:response.body};
 };
 const moved=async(actor,old,location)=>{
  await until("fresh guarded activity membership",async()=>freshLocation(await snap(actor),old,location),15000);
  const s=await snap(actor);
  return view(actor,p=>p.membership_id===s.local_chat.membership_id);
 };
 const enter=async(actor,space)=>{const {old}=await guarded(actor,{action:"answer",space_id:space,accept:true});await moved(actor,old,space);return old;};
 const leave=async(actor,space)=>{const {old}=await guarded(actor,{action:"leave",space_id:space});await moved(actor,old,"lounge");return old;};
 const rejectOld=async(actor,old)=>{const response=await actor.request(path,{...proof(old),op:"view"},{retryRateLimit:false});assert.ok([403,409].includes(response.status),"Old activity membership accepted");return response.status;};
 const reserve=(actor,desired="playing")=>view(actor,p=>radioSelection(p,station,desired));
 const personal=(actor,generation)=>view(actor,p=>personalSelection(p,owner,track,"playing",generation),30000);
 const reqs=actor=>actor.page.evaluate(()=>window.harness.requests);
 const oldGraph=actor=>actor.page.evaluate(()=>{const h=window.harness;h.activityOldGraphs=h.graphs.filter(g=>g.track.readyState==="live");return h.activityOldGraphs.length;});
 const graphsEnded=actor=>actor.page.evaluate(()=>window.harness.activityOldGraphs.every(g=>g.track.readyState==="ended"));
 const mediaState=actor=>actor.page.evaluate(()=>{const h=window.harness;return {socket:h.socket?.readyState,joined:h.meshView?.state?.joined===true,links:[...h.mesh.links.values()].map(l=>({peer:l.spec.id,closed:l.closed,layout:l.layout,connection:l.pc.connectionState}))};});
 const grouped=async(group,ids,other,otherIds)=>until("exact authorized media groups",async()=>exactMediaGroup(await Promise.all(group.map(mediaState)),ids)&&exactMediaGroup(await Promise.all(other.map(mediaState)),otherIds),25000);
 const select=async()=>{
  const pub=(await view(b,p=>p.publishers.some(v=>v.publisher_id===owner&&v.track_count===2))).publishers.find(v=>v.publisher_id===owner);
  const rev=await command(b,"radio_play",{source_id:station});await view(b,p=>p.state.revision>=rev&&radioSelection(p,station,"playing"));
  const next=await command(b,"select",{source:{kind:"personal",publisher_id:owner,generation:pub.generation,playlist_id:null,track_id:track}});
  return view(b,p=>p.state.revision>=next&&personalSelection(p,owner,track,"playing"));
 };
 const invite=async()=>{
  const before=await Promise.all([a,b,c].map(snap));
  const {result}=await guarded(a,{action:"invite",module,recipients:[guest],isolate:true});
  const space=result.space?.id;assert.match(space??"",/^[a-f0-9]{32}$/,"Expected stable child room ID");
  await until("invitation visible without membership change",async()=>{
   const states=await Promise.all([a,b,c].map(snap));
   return states[0]?.activity_runtime?.space?.id===space&&states[1]?.activity_runtime?.space?.id===space&&states.every((s,i)=>s?.local_chat?.membership_id===before[i].local_chat.membership_id&&s.local_chat.location_id==="lounge");
  },15000);
  return space;
 };
 const no429=async(actor,start)=>{
  const failures=await actor.page.evaluate(start=>window.harness.continuityTrace.filter(e=>e.event==="response"&&e.status===429&&e.ms>=start),start);
  assert.deepEqual(failures,[],"Rate limit hit during measured activity cutover");
 };
 const browserClock=actor=>actor.page.evaluate(()=>performance.now());
 const cooldown=async()=>{mark("fresh write budget before independent scenario (61 seconds)");await sleep(61000);};
 await scenario("UX01-D2A guarded activity owner-first entry and independent lounge return",async()=>{
  [a,b,c]=await Promise.all([1,2,3].map(client));
  await a.ok("/rooms",key({slug:"harness-room",name:"Guarded activity music acceptance",capacity:3}));
  for(const actor of [b,c]){const room=await a.ok("/rooms/harness-room"),invite=await a.ok("/rooms/harness-room/invite",key({version:room.version,target_kind:"uid",target:actor.uid}));await actor.ok("/redeem",key({token:invite.invitation_token}));}
  for(const actor of [a,b,c])await actor.connect();
  [owner,guest,outsider]=await Promise.all([a,b,c].map(id));track=await a.page.evaluate(()=>window.harness.trackIds[0]);
  const status=await a.activityOk("status",{}),manifest=status.modules.find(m=>m.module_id==="preferans");assert.ok(manifest,"Preferans unavailable");
  module=Object.fromEntries(["module_id","module_version","contract_version","state_schema_version","rules_schema_version"].map(k=>[k,manifest[k]]));
  await grouped([a,b,c],[owner,guest,outsider],[],[]);
  await select();const seek=await command(b,"seek",{position_ms:25000});
  const original=await view(b,p=>p.state.revision>seek&&personalSelection(p,owner,track,"playing")&&p.state.position_ms>=25000);
  await Promise.all([stereo(b,owner),stereo(c,owner)]);firstSpace=await invite();
  assert.ok(await oldGraph(a));const requestStart=(await reqs(a)).length,browserStart=await browserClock(a),start=performance.now();
  mark("owner accepts guarded invitation into stable child");const old=await enter(a,firstSpace);const target=await personal(a,original.state.source.generation);
  const ownerReadyMs=Math.round(performance.now()-start);
  assert.notEqual(target.state.playback_epoch,original.state.playback_epoch);assert.ok(target.state.position_ms>=original.state.position_ms&&target.state.position_ms<120000);
  assert.equal(await graphsEnded(a),true);await reserve(b);await reserve(c);await quiet(c);
  const staleOwner=await rejectOld(a,old),guestStart=performance.now(),oldGuest=await enter(b,firstSpace);
  const joined=await personal(b,original.state.source.generation);assert.equal(joined.state.playback_epoch,target.state.playback_epoch);
  await grouped([a,b],[owner,guest],[c],[outsider]);const audio=await stereo(b,owner);const listenerConfirmedMs=Math.round(performance.now()-guestStart);
  const staleGuest=await rejectOld(b,oldGuest);await quiet(c);await reserve(c);
  const counts=publicationCounts(requestStart,await reqs(a));await no429(a,browserStart);
  assert.equal(counts.consent,1,"Expected one fresh consent for the owner membership");assert.equal(counts.commit,1,"Expected one fresh catalogue commit");
  // The return is a distinct operation. Keep the real limit enabled and avoid
  // testing it by accident after the preceding admission/creation writes.
  await cooldown();mark("return to existing lounge Stop");
  const stop=await command(c,"stop");await view(c,p=>p.state.revision>=stop&&p.state.desired==="stopped");
  assert.ok(await oldGraph(a));const returnProof=await leave(a,firstSpace);
  await view(a,p=>p.state.desired==="stopped"&&p.state.source.kind!=="personal");await reserve(b);await quiet(b);
  assert.equal(await graphsEnded(a),true);const staleReturn=await rejectOld(a,returnProof);
  await leave(b,firstSpace);await view(b,p=>p.state.desired==="stopped");await grouped([a,b,c],[owner,guest,outsider],[],[]);
  return {stableActivity:true,ownerReadyMs,listenerConfirmedMs,positionBefore:original.state.position_ms,positionAfter:target.state.position_ms,oldGraphEnded:true,staleOwner,staleGuest,staleReturn,independentStop:true,publicationRequests:counts,audio};
 });
 await scenario("UX01-D2A guarded guest-first reserve and explicit Stop win in new child",async()=>{
  await cooldown();await select();await stereo(b,owner);await stereo(c,owner);
  const space=await invite();assert.notEqual(space,firstSpace,"Expected an independent activity room");
  const old=await enter(b,space);await reserve(b);await quiet(b);await personal(c);await stereo(c,owner);
  const stop=await command(b,"stop");await view(b,p=>p.state.revision>=stop&&p.state.desired==="stopped");
  const start=(await reqs(a)).length,browserStart=await browserClock(a);await enter(a,space);
  const retained=await view(a,p=>p.publishers.some(v=>v.publisher_id===owner)&&p.state.desired==="stopped"&&p.state.source.kind!=="personal",30000);
  await view(b,p=>p.state.playback_epoch===retained.state.playback_epoch&&p.state.desired==="stopped");await grouped([a,b],[owner,guest],[c],[outsider]);await quiet(b);await quiet(c);await reserve(c);
  const counts=publicationCounts(start,await reqs(a));await no429(a,browserStart);assert.equal(counts.consent,1);assert.equal(counts.commit,1);
  const staleStatus=await rejectOld(b,old);await cooldown();await leave(b,space);await leave(a,space);await reserve(a);
  return {guestFirst:true,stopPreserved:true,staleStatus,publicationRequests:counts};
 });
 await scenario("UX01-D2A Gossip does not import public playback or export private playback",async()=>{
  await cooldown();const original=await select();await stereo(b,owner);await stereo(c,owner);
  const old=await snap(a),proposal=await move(a,"propose",{location:"gossip",role:"visit",recipients:[guest]});
  await move(a,"answer",{proposal_id:proposal.id,accept:true});await moved(a,old,"gossip");
  const initial=await view(a,p=>p.state.source.kind!=="personal"&&p.state.desired==="stopped");assert.notEqual(initial.state.playback_epoch,original.state.playback_epoch);
  await reserve(b);await reserve(c);await quiet(c);const staleStatus=await rejectOld(a,old);
  const oldGuest=await snap(b);await move(b,"answer",{proposal_id:proposal.id,accept:true});await moved(b,oldGuest,"gossip");
  await grouped([a,b],[owner,guest],[c],[outsider]);await quiet(b);await quiet(c);
  const pub=(await view(a,p=>p.publishers.some(v=>v.publisher_id===owner))).publishers.find(v=>v.publisher_id===owner);
  const next=await command(b,"select",{source:{kind:"personal",publisher_id:owner,generation:pub.generation,playlist_id:null,track_id:track}});
  await view(b,p=>p.state.revision>=next&&p.state.source.kind==="personal");await command(b,"play");await personal(b);await stereo(b,owner);await quiet(c);
  await cooldown();const before=await snap(a);await move(a,"move",{location:"lounge"});await moved(a,before,"lounge");await reserve(a);await reserve(c);await quiet(b);await quiet(c);
  const oldPrivate=await rejectOld(a,before);const beforeGuest=await snap(b);await move(b,"move",{location:"lounge"});await moved(b,beforeGuest,"lounge");await reserve(b);await grouped([a,b,c],[owner,guest,outsider],[],[]);
  return {privateSelectionExplicit:true,noPublicImport:true,noPrivateExport:true,staleStatus,oldPrivate};
 });
}
