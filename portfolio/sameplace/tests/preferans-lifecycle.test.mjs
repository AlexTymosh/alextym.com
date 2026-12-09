import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
async function load(path){
  const source=readFileSync(new URL(path,import.meta.url),"utf8");
  const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ESNext},reportDiagnostics:true});
  assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
  return import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));
}
const {launchTarget,savedSetupReady,firstTableReady,fatalActivityCode,retainAuthorizedPresentation}=await load("../frontend/src/activities/entry-policy.ts");
const {publicPreferansProjection,recoveryFor,packetFor,recoveryScene}=await load("../frontend/src/activities/live-projection.ts");
const {ActivityReentry}=await load("../frontend/src/social/activity-reentry.ts");
function observe(controller,value){
  const locationId=value.child?.state==="joined"?value.child.id:"lounge",connectionId=value.connection;
  controller.observe({...value,source:{key:`${connectionId}:${locationId}`,meetingId:"fixture",connectionId,membershipId:`${connectionId}:${locationId}`,locationId}});
}

const module={module_id:"preferans"};
const space={id:"space",state:"joined",module,organizer_id:"a",activity_id:null,members:["a","b","c"],watching:false,isolate:true};
const active={...space,activity_id:"party1"};
const seat={seat_id:"s0",order:0,participant_id:"a",controller:"human",secret:"NEVER"};
const view={activity_id:"party1",module,revision:2,lifecycle:"running",role:"player",viewer_seat_id:"s0",controller_generation:8,seats:[seat],actions:[{action:"play"}],view:{hand:["SECRET"],notebook:{secret:true},command_choices:{play:[{}]}}};
const session={activity_id:"party1",module,revision:2,lifecycle:"running",organizer:"a",seats:[{...seat,ready:true}],can_organize:true,compatible:true,config:{private:"SECRET"}};
const packet={type:"activity.update",protocol_version:1,room_id:"room",meeting_id:"meeting",connection_id:"link",space_id:"space",activity_id:"party1",runtime_revision:7,room_revision:1,code:null,session,view,events:[{payload:{secret:"SECRET"}}],presentations:[{loader_key:"preferans_classic",presentation_id:"classic"}]};
const snapshot={room_id:"room",meeting_id:"meeting",room_revision:1,people:[{id:"a",nickname:"A",avatar:"initials",location:"table",role:"visit",self:true}],activity_runtime:{live_views:true,revision:7,connection_id:"link",space:active}};
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test("initial and saved entry hold the lounge until an authorized packet; rematch does not return to lounge",()=>{
  assert.equal(launchTarget(null,null,space,false),"space");
  assert.equal(launchTarget(null,null,{...active,state:"invited"},false),"space");
  assert.equal(launchTarget(null,null,active,false),"space");
  assert.equal(launchTarget("space","space",active,false),"space");
  assert.equal(launchTarget("space",null,{...space,organizer_id:undefined},false),null);
  assert.equal(launchTarget("space",null,{...active,activity_id:"party2"},false),null);
  assert.equal(launchTarget("space","space",{...space,module:{module_id:"domino"}},false),null);
});
test("reconnect preserves pending first entry, authoritative cancellation clears it",()=>{
  assert.equal(launchTarget("space","space",null,true),"space");
  assert.equal(launchTarget("space","space",null,false),null);
  assert.equal(launchTarget("space",null,active,true),null);
  assert.equal(launchTarget("space","space",{...active,id:"other",state:"invited"},true),"other");
});
test("saved configuring/ready session releases the entry gate without fabricating a running game",()=>{
  for(const lifecycle of ["configuring","ready"]){
    const p={...packet,session:{...session,lifecycle},view:{...view,lifecycle}};
    assert.ok(savedSetupReady(active,p,7));assert.ok(!firstTableReady(active,p,7));
    assert.ok(!savedSetupReady(active,{...p,runtime_revision:6},7));
    assert.ok(!savedSetupReady(active,{...p,code:"ACCESS_DENIED"},7));
    assert.ok(!savedSetupReady({...active,state:"invited"},p,7));
  }
  assert.ok(firstTableReady(active,packet,7));assert.ok(!savedSetupReady(active,packet,7));
});
test("ordinary revision lag within the same fence retains presentation, not authorization",()=>{
  assert.equal(packetFor(packet,{...snapshot,activity_runtime:{...snapshot.activity_runtime,revision:8}}),packet);
  assert.equal(retainAuthorizedPresentation(false,true,false),true);
  assert.equal(retainAuthorizedPresentation(false,true,true),false);
  assert.equal(retainAuthorizedPresentation(true,true,true),false);
  assert.equal(retainAuthorizedPresentation(false,false,false),false);
  assert.equal(packetFor(packet,{...snapshot,activity_runtime:{...snapshot.activity_runtime,connection_id:"new"}}),null);
});
test("recovery projection is whitelisted: no private cards, history, commands, generation or old events",()=>{
  const p=publicPreferansProjection(view,session);
  assert.deepEqual(p.view.view,{});assert.deepEqual(p.view.actions,[]);
  assert.equal(p.view.controller_generation,null);assert.equal(p.view.lifecycle,"paused");
  assert.equal(p.view.seats[0].participant_id,"a");assert.equal(p.view.seats[0].secret,undefined);
  assert.equal(p.session.config,undefined);assert.equal(p.session.can_organize,false);
  assert.equal(p.session.seats[0].ready,false);assert.equal(p.session.seats[0].secret,undefined);
  assert.ok(!JSON.stringify(p).includes("SECRET"));assert.ok(view.view.hand.length);
  const scene=recoveryScene(packet,snapshot);assert.ok(scene);assert.deepEqual(scene.packet.events,[]);
  assert.equal(scene.packet.connection_id,"");assert.equal(scene.snapshot.activity_runtime.connection_id,"");
});
test("old recovery scene cannot cross a room, meeting, new invitation or rematch identity",()=>{
  const scene=recoveryScene(packet,snapshot);assert.ok(scene);
  assert.equal(recoveryFor(scene,"space",null),scene);
  assert.equal(recoveryFor(scene,"space",snapshot),scene);
  assert.equal(recoveryFor(scene,"space",{...snapshot,meeting_id:"new"}),null);
  assert.equal(recoveryFor(scene,"space",{...snapshot,room_id:"other"}),null);
  assert.equal(recoveryFor(scene,"space",{...snapshot,activity_runtime:{...snapshot.activity_runtime,space:{...active,state:"invited"}}}),null);
  assert.equal(recoveryFor(scene,"space",{...snapshot,activity_runtime:{...snapshot.activity_runtime,space:{...active,activity_id:"party2"}}}),null);
  for(const code of ["ACCESS_DENIED","ROOM_NOT_FOUND","REALTIME_REVOKED","ACTIVITY_NOT_FOUND"])assert.ok(fatalActivityCode(code));
  assert.ok(!fatalActivityCode("RETRY_REALTIME"));
});
test("reentry distinguishes unbound preparation from durable session; explicit leave suppresses it",async()=>{
  const calls=[];let failed=0;
  const controller=new ActivityReentry((id,connection,signal,existingOnly)=>{calls.push({id,connection,signal,existingOnly});return Promise.reject({status:404});},()=>failed++);
  observe(controller,{connection:"one",child:space});controller.disconnected();observe(controller,{connection:"two",child:null});await flush();
  assert.equal(calls[0].existingOnly,true);assert.equal(failed,1);
  observe(controller,{connection:"two",child:active});controller.disconnected();observe(controller,{connection:"three",child:null});await flush();
  assert.equal(calls[1].existingOnly,false);assert.equal(failed,2);
  observe(controller,{connection:"three",child:active});controller.leaveIntent();controller.disconnected();observe(controller,{connection:"four",child:null});await flush();
  assert.equal(calls.length,2);controller.dispose();
});
