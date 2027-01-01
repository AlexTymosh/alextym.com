import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const src=resolve(root,"portfolio/sameplace/frontend/src");
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const out=mkdtempSync(join(tmpdir(),"sameplace-realtime-"));
let model;
try {
  execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc"),"--strict","--target","ES2020","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"activities/realtime-channel.ts")]);
  model=createRequire(import.meta.url)(join(out,"activities/realtime-channel.js"));
} finally {rmSync(out,{recursive:true,force:true});}
const {RealtimeChannel,parseRealtimeFrame,scopeFromRoom}=model;
const scope={room:"room",meeting:"meeting",connection:"conn",space:"space",activity:"activity",roomRevision:1,activityRevision:1};
const frame=(changes={})=>({type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"running",role:"player",seat:0,generation:1,ack:-1,projection:{boats:[]},...changes});
const spectator=()=>({type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"running",role:"spectator",projection:{areas:[]}});
function setup(){
  const sent=[],states=[];
  let now=0,allowed=true;
  const client=new RealtimeChannel(value=>{if(!allowed)return false;sent.push(value);return true;},s=>states.push(s),()=>now);
  client.setScope(scope);
  return {client,sent,states,advance:ms=>{now+=ms;},block:()=>{allowed=false;},allow:()=>{allowed=true;}};
}
function live(){const s=setup();assert.equal(s.client.attach(),true);s.client.receive(frame());return s;}

test("scope only from current joined room",()=>{
  const room={type:"room.snapshot",room_id:"room",meeting_id:"meeting",room_revision:1,activity_runtime:{connection_id:"conn",revision:1,spaces:true,space:{id:"space",state:"joined",activity_id:"activity"}}};
  assert.deepEqual(scopeFromRoom(room),scope);
  assert.equal(scopeFromRoom({...room,activity_runtime:{...room.activity_runtime,space:{...room.activity_runtime.space,state:"invited"}}}),null);
  assert.equal(scopeFromRoom({...room,activity_runtime:{...room.activity_runtime,space:null}}),null);
});
for(const [name,changes] of Object.entries({
  invalidEpoch:{epoch:"../epoch"},invalidSeat:{seat:8},invalidAck:{ack:-2},invalidGeneration:{generation:0},
  invalidTick:{tick:2**53},unexpectedField:{uid:"private"},invalidProjection:{projection:[]},invalidPhase:{phase:"completed"},
  spectatorController:{role:"spectator"},oversized:{projection:{text:"x".repeat(95000)}}
})) test(`reject ${name}`,()=>assert.equal(parseRealtimeFrame(frame(changes)),null));

test("explicit start and attach only within joined scope",()=>{
  const {client,sent}=setup();
  assert.equal(client.input({heading:1}),false);
  client.receive(frame());assert.equal(client.state.snapshot,null);
  assert.equal(client.start(7,"request"),true);
  assert.deepEqual(sent[0],{type:"activity.realtime.start",activity_id:"activity",revision:7,request_id:"request"});
  client.receive(frame({activity_id:"different"}));assert.equal(client.state.snapshot,null);
  client.receive(frame());assert.equal(client.state.phase,"live");
});

test("input monotonic, rate limited and no queued command on backpressure",()=>{
  const {client,sent,advance,block,allow}=live();
  assert.equal(client.input({heading:1,boost:false}),true);assert.equal(sent.at(-1).seq,0);
  assert.equal(client.input({heading:2}),false);
  advance(40);block();assert.equal(client.input({heading:3}),false);
  allow();assert.equal(client.input({heading:4}),true);assert.equal(sent.at(-1).seq,1);
  advance(40);assert.equal(client.input({text:"x".repeat(600)}),false);
  assert.equal(client.input({heading:5}),true);assert.equal(sent.at(-1).seq,2);
});

test("reject older tick, epoch, ack and generation",()=>{
  const {client}=live();client.receive(frame({tick:10,generation:2,ack:4}));
  for(const changes of [{tick:9},{epoch:"old",tick:11},{tick:11,generation:1},{tick:11,generation:2,ack:3},{tick:11,generation:2,seat:1}]){
    client.receive(frame(changes));assert.equal(client.state.snapshot.tick,10);
  }
});

test("revision change clears view and never resets accepted input sequence",()=>{
  const {client,sent,advance}=live();assert.equal(client.input({heading:1}),true);
  client.setScope({...scope,activityRevision:2});assert.equal(client.state.snapshot,null);
  assert.equal(client.input({heading:1}),false);
  client.receive(frame({tick:4,ack:-1}));advance(40);
  assert.equal(client.input({heading:2}),true);assert.equal(sent.at(-1).seq,1);
});

test("retry notice clears board; same epoch may renew without replay",()=>{
  const {client,sent,advance}=live();client.input({heading:1});
  client.receive({type:"activity.realtime.unavailable",activity_id:"activity",code:"RETRY_REALTIME"});
  assert.equal(client.state.snapshot,null);assert.equal(client.pause(true),false);
  client.receive(frame({tick:4,ack:0}));advance(40);client.input({heading:2});
  assert.equal(sent.at(-1).seq,1);
});

test("an input crossing a grant renewal does not cancel the subscription",()=>{
  const {client,sent,advance}=live();
  assert.ok(client.input({heading:1}));
  client.receive({type:"activity.realtime.error",code:"RETRY_REALTIME"});
  assert.equal(client.state.snapshot,null);
  assert.equal(client.input({heading:2}),false);
  client.receive(frame({tick:4,ack:-1}));
  assert.equal(client.state.phase,"live");
  assert.equal(sent.length,2);
  advance(40);
  assert.ok(client.input({heading:3}));
  assert.equal(sent.at(-1).seq,1);
});

test("definitive denial or malformed frame blocks late snapshots",()=>{
  const {client}=live();client.receive({type:"activity.realtime.unavailable",activity_id:"activity",code:"REALTIME_REVOKED"});
  client.receive(frame({tick:4}));assert.equal(client.state.snapshot,null);
  assert.equal(client.attach(),true);client.receive(frame({tick:4}));assert.ok(client.state.snapshot);
  client.receive(frame({tick:5,role:"spectator"}));client.receive(frame({tick:6}));assert.equal(client.state.snapshot,null);
});

test("spectator cannot steer and retirement cannot revive seat",()=>{
  const {client}=live();client.receive(spectator());assert.equal(client.state.snapshot.role,"spectator");
  assert.equal(client.input({heading:1}),false);client.receive(frame({tick:4,generation:2}));assert.equal(client.state.snapshot.role,"spectator");
});

test("pause has no steering and does not change epoch",()=>{
  const {client,sent}=live();assert.equal(client.pause(true),true);assert.equal(sent.at(-1).type,"activity.realtime.pause");
  client.receive(frame({phase:"paused"}));assert.equal(client.input({heading:3}),false);
  assert.equal(client.pause(false),true);client.receive(frame({tick:4}));assert.equal(client.input({heading:4}),true);
});

test("new connection disposes previous authority; no stale packet from another activity",()=>{
  const {client}=live();client.setScope({...scope,activity:"new_activity"});client.receive(frame());
  assert.equal(client.state.snapshot,null);assert.equal(client.attach(),true);client.receive(frame());assert.equal(client.state.snapshot,null);
  client.receive(frame({activity_id:"new_activity",epoch:"new_epoch"}));assert.ok(client.state.snapshot);
  client.dispose();client.setScope(scope);assert.equal(client.attach(),false);client.receive(frame());assert.equal(client.state.snapshot,null);
});

test("input rate error leaves authorized scene, authorization error clears it",()=>{
  const {client}=live();client.receive({type:"activity.realtime.error",code:"INPUT_RATE_LIMIT"});assert.ok(client.state.snapshot);
  client.receive({type:"activity.realtime.error",code:"STALE_CONTROLLER"});assert.equal(client.state.snapshot,null);
});

test("location-chat revision updates leave a live game and its input sequence intact",()=>{
  const {client,sent,advance}=live();
  const room={type:"room.snapshot",room_id:scope.room,meeting_id:scope.meeting,room_revision:scope.roomRevision,sequence:12,chat_revision:4,activity_runtime:{connection_id:scope.connection,revision:scope.activityRevision,spaces:true,space:{id:scope.space,state:"joined",activity_id:scope.activity}},local_chat:{location_id:scope.space,membership_id:"c".repeat(32),connection_id:scope.connection,revision:0}};
  assert.deepEqual(scopeFromRoom(room),scope);
  const before=client.state;
  assert.equal(client.input({heading:1}),true);
  const chatUpdate={...room,sequence:13,local_chat:{...room.local_chat,revision:1}};
  client.setScope(scopeFromRoom(chatUpdate));
  assert.equal(client.state,before);
  advance(40);assert.equal(client.input({heading:2}),true);assert.equal(sent.at(-1).seq,1);
  client.setScope(scopeFromRoom({...chatUpdate,sequence:14,activity_runtime:{...room.activity_runtime,space:null}}));
  assert.equal(client.state.snapshot,null);assert.equal(client.input({heading:3}),false);
});
