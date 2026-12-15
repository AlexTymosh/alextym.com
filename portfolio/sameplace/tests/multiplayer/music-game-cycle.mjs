// Test-only real Preferans activity + location-scoped music/AV acceptance.
import assert from "node:assert/strict";
import {assertProjectionSet,chooseAction} from "./policy.mjs";

export function commonPackets(packets,activityId,min=0,lifecycle){
 if(packets.length!==5||packets.some(p=>!p||p.activity_id!==activityId||!p.view||p.view.revision<min||(lifecycle&&p.view.lifecycle!==lifecycle)))return false;
 return packets.every(p=>p.view.revision===packets[0].view.revision&&p.view.lifecycle===packets[0].view.lifecycle)?packets:false;
}
export function exactMediaGroup(states,ids){
 return states.length===ids.length&&states.every((s,i)=>s.socket===1&&s.joined&&s.links.length===ids.length-1&&s.links.every(l=>!l.closed&&l.layout===2&&l.connection==="connected")&&JSON.stringify(s.links.map(l=>l.peer).sort())===JSON.stringify(ids.filter((_,j)=>j!==i).sort()));
}
export async function runGameCycle({all,ownerId,trackIds,cassette,key,id,view,command,stereo,quiet,until}){
 assert.equal(all.length,6);const group=all.slice(0,5),[owner,guest]=group,outsider=all[5];
 const snapshot=async c=>(await c.state()).snapshot,space=async c=>(await snapshot(c))?.activity_runtime?.space;
 const proof=s=>({meeting_id:s.meeting_id,connection_id:s.local_chat.connection_id,membership_id:s.local_chat.membership_id});
 const roster=await Promise.all(group.slice(0,3).map(id)),groupIds=await Promise.all(group.map(id));
 const waitSpace=(c,p)=>until("current game space",async()=>{const s=await space(c);return p(s)?s:false;});
 const packets=(aid,min=0,lifecycle)=>until("common fenced game revision",async()=>commonPackets(await Promise.all(group.map(c=>c.fresh())),aid,min,lifecycle));
 const gameCommand=(p,action,payload)=>key({activity_id:p.activity_id,module:p.view.module,expected_revision:p.view.revision,controller_generation:p.view.controller_generation,action,payload});
 const mediaState=c=>c.page.evaluate(()=>{const h=window.harness;return {socket:h.socket?.readyState,joined:h.meshView?.state?.joined===true,links:[...h.mesh.links.values()].map(l=>({peer:l.spec.id,closed:l.closed,layout:l.layout,connection:l.pc.connectionState}))};});
 const grouped=()=>until("game media group and outsider isolated",async()=>exactMediaGroup(await Promise.all(group.map(mediaState)),groupIds)&&exactMediaGroup([await mediaState(outsider)],[await id(outsider)]));
 const selectMusic=async c=>{const p=await view(c,v=>v.publishers.some(x=>x.publisher_id===ownerId&&x.track_count===2)),pub=p.publishers.find(x=>x.publisher_id===ownerId);const repeat=await command(c,"repeat",{mode:"all"});await view(c,v=>v.state.revision>=repeat);const rev=await command(c,"select",{source:{kind:"personal",publisher_id:ownerId,generation:pub.generation,playlist_id:cassette,track_id:trackIds[0]}});await view(c,v=>v.state.revision>=rev&&v.state.source.kind==="personal");if((await view(c)).state.desired!=="playing")await command(c,"play");await view(c,v=>v.state.source.kind==="personal"&&v.state.readiness==="ready"&&v.state.desired==="playing");};
 const audio=async()=>{await Promise.all(group.map(c=>view(c,p=>p.state.source.kind==="personal"&&p.state.source.publisher_id===ownerId&&p.state.readiness==="ready")));const v=await Promise.all(group.slice(1).map(c=>stereo(c,ownerId,true)));await quiet(outsider);return v;};
 // The activity ID may change, but its stable room and authorized music do not.
 // Compare real browser graph identity, not merely the visible playing flag.
 const musicIdentity=async()=>{
  const pages=await Promise.all(group.map(c=>view(c,p=>p.state.source.kind==="personal"&&p.state.source.publisher_id===ownerId&&p.state.readiness==="ready"&&p.state.desired==="playing")));
  const scopes=await Promise.all(group.map(snapshot));
  const members=pages.map((p,i)=>{
   const s=scopes[i];assert.equal(s.local_chat.location_id,s.media_scope.location_id);assert.equal(s.local_chat.location_id,spaceId);
   assert.equal(p.membership_id,s.local_chat.membership_id);
   return {membership:p.membership_id,epoch:p.state.playback_epoch,generation:p.state.source.generation,track:p.state.source.track_id};
  });
  assert.ok(members.every(m=>m.epoch===members[0].epoch&&m.generation===members[0].generation&&m.track===members[0].track));
  const graph=await owner.page.evaluate(()=>{const h=window.harness;const live=h.graphs.filter(g=>g.track.readyState==="live");return {count:h.graphCount,tracks:live.map(g=>g.track.id)};});
  assert.equal(graph.tracks.length,1,"Expected exactly one live publisher graph");
  return {members,graph};
 };
 const outsiderCheck=async aid=>{const r=await outsider.activity("view",{activity_id:aid},{retryRateLimit:false});assert.ok([403,404].includes(r.status),"Outsider accessed game");assert.equal((await outsider.state()).updates,0);const p=await view(outsider,v=>!v.publishers.some(x=>x.publisher_id===ownerId));assert.notEqual(p.state.source.kind,"personal");await quiet(outsider);};
 // Establish actual music in the lounge before cutting over to the table.
 await selectMusic(guest);await Promise.all(all.slice(1).map(c=>stereo(c,ownerId,true)));
 const old=proof(await snapshot(guest));
 const status=await owner.activityOk("status",{}),m=status.modules.find(x=>x.module_id==="preferans");assert.ok(m,"Preferans manifest unavailable");
 const module=Object.fromEntries(["module_id","module_version","contract_version","state_schema_version","rules_schema_version"].map(k=>[k,m[k]]));
 const r=await owner.activityOk("space",{action:"invite",module,recipients:await Promise.all(all.slice(1).map(id)),isolate:true}),spaceId=r.space.id;
 await Promise.all(all.map(c=>waitSpace(c,s=>s?.id===spaceId&&s.state==="invited")));
 await outsider.activityOk("space",{action:"answer",space_id:spaceId,accept:false});
 for(const c of group.slice(1)){await c.activityOk("space",{action:"answer",space_id:spaceId,accept:true});await waitSpace(c,s=>s?.state==="joined");}
 await owner.activityOk("space",{action:"answer",space_id:spaceId,accept:true});
 await waitSpace(owner,s=>s?.members.length===5);await grouped();await quiet(outsider);
 const stale=await guest.request("/rooms/harness-room/decor/local_music_v2_page",{...old,op:"view"},{retryRateLimit:false});assert.ok([403,409].includes(stale.status),"Stale lounge proof accepted");
 const seats=async()=>{const s=await space(owner);if(JSON.stringify([...(s.predeal.order??[])].sort())!==JSON.stringify([...roster].sort()))await owner.activityOk("space",{action:"seat_roster",space_id:spaceId,seat_revision:s.predeal.revision,seat_roster:roster});return waitSpace(owner,v=>v?.predeal?.order?.length===3&&JSON.stringify([...v.predeal.order].sort())===JSON.stringify([...roster].sort()));};
 const start=async()=>{const s=await seats(),result=await owner.activityOk("create",{command:key({module,config:{dealer:s.predeal.dealer,parameters:{pool_target:20}},participants:s.predeal.order,spectator_mode:"public_board",game_master:null})});assert.ok(result.activity_id);return result.activity_id;};
 // Location-specific publication and actual decoding, not just a radio state.
 await selectMusic(guest);const preparation=await audio();const identity=await musicIdentity();
 const continuityStart=performance.now();const sameMusic=async()=>{
  assert.ok(performance.now()-continuityStart<90000,"Game continuity observation exceeded bounded fixture window");
  assert.deepEqual(await musicIdentity(),identity,"Game lifecycle changed music scope, epoch, publication or live graph");
 };
 let aid=await start();let p=await packets(aid,0,"running");assertProjectionSet(p);await grouped();await outsiderCheck(aid);const started=await audio();await sameMusic();
 let moves=0;
 for(let i=0;i<6;i++){const index=p.findIndex(v=>chooseAction(v));assert.ok(index>=0,"No legal game move");const a=chooseAction(p[index]),receipt=await group[index].activityOk("command",{command:gameCommand(p[index],a.action,a.payload)});assert.ok(receipt.revision>p[index].view.revision);p=await packets(aid,receipt.revision,"running");assertProjectionSet(p);moves++;}
 const during=await audio();await sameMusic();const prior=aid;assert.ok(p[0].view.actions.some(a=>a.action==="sheet_discard"),"No permitted sheet discard");await owner.activityOk("command",{command:gameCommand(p[0],"sheet_discard",{confirm:true})});let done=await packets(aid,p[0].view.revision+1);
 if(done[0].view.lifecycle==="final_review"){await owner.activityOk("intent",{command:key({activity_id:aid,expected_revision:done[0].view.revision,action:"review_confirm"})});done=await packets(aid,done[0].view.revision+1,"completed");}
 assert.equal(done[0].view.lifecycle,"completed");const oldResult=await owner.activityOk("result",{activity_id:prior});
 for(const c of group.slice(1))await c.activityOk("space",{action:"again",space_id:spaceId,expected_activity_id:prior});await owner.activityOk("space",{action:"restart",space_id:spaceId,expected_activity_id:prior});await waitSpace(owner,s=>s?.activity_id===null);await grouped();aid=await start();assert.notEqual(aid,prior);assertProjectionSet(await packets(aid,0,"running"));assert.deepEqual(await owner.activityOk("result",{activity_id:prior}),oldResult);await outsiderCheck(aid);const rematch=await audio();await sameMusic();
 return {players:3,spectators:2,outsiders:1,moves,newActivity:true,oldResultPreserved:true,staleStatus:stale.status,preparation,started,during,rematch,musicEpochAndGraphPreserved:true};
}
