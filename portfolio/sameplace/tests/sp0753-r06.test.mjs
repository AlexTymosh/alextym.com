import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
async function load(path){const source=readFileSync(new URL(`../frontend/src/${path}`,import.meta.url),"utf8");const out=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.ESNext},reportDiagnostics:true});assert.equal(out.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);return import("data:text/javascript;base64,"+Buffer.from(out.outputText).toString("base64"));}
const {heartbeatDecision}=await load("social/heartbeat-policy.ts");
const {recoveryScene,recoveryFor}=await load("activities/live-projection.ts");
test("normal missed pongs still close; a wakeup gets one bounded probe",()=>{
 assert.equal(heartbeatDecision(80000,1000,0,null,false),"close");
 assert.equal(heartbeatDecision(80000,1000,12000,null,false),"probe");
 assert.equal(heartbeatDecision(81000,1000,0,80000,true),"wait");
 assert.equal(heartbeatDecision(88000,1000,0,80000,true),"close");
 assert.equal(heartbeatDecision(89000,88000,0,null,false),"ping");
});
const id=c=>c.repeat(32),module={module_id:"preferans",module_version:"1",contract_version:1,state_schema_version:1,rules_schema_version:1};
const space={id:id("d"),activity_id:id("e"),state:"joined",module,members:[id("f")],sender:"x",watching:false,isolate:true};
const snapshot={room_id:id("a"),meeting_id:id("b"),room_revision:2,sequence:3,server_now_ms:1000,people:[{id:id("f"),nickname:"Player",avatar:"circle",location:"table",role:"visit",self:true}],proposals:[{private:"no"}],activity_runtime:{connection_id:id("c"),revision:4,live_views:true,space,hints:{private:"no"}}};
const packet={room_id:id("a"),meeting_id:id("b"),connection_id:id("c"),space_id:id("d"),activity_id:id("e"),room_revision:2,runtime_revision:4,view:{activity_id:id("e"),module,revision:3,lifecycle:"running",role:"player",seats:[],controller_generation:4,view:{hand:["PRIVATE_CARD"],notebook:{x:"SECRET"}},actions:[{action:"play"}]},session:{activity_id:id("e"),module,revision:3,lifecycle:"running",organizer:id("f"),seats:[],can_organize:true,config:{private:"SECRET"}},code:null,events:[{payload:{private:"SECRET"}}],presentations:[{loader_key:"preferans_classic"}]};
test("public recovery envelope scrubs private state, commands and connection",()=>{
 const r=recoveryScene(packet,snapshot);assert.ok(r);assert.equal(r.packet.connection_id,"");assert.equal(r.snapshot.activity_runtime.connection_id,"");assert.deepEqual(r.packet.view.view,{});assert.deepEqual(r.packet.view.actions,[]);assert.equal(r.packet.session.can_organize,false);assert.equal(r.packet.session.config,undefined);assert.equal(r.snapshot.activity_runtime.hints,undefined);assert.deepEqual(r.packet.events,[]);assert.ok(!JSON.stringify(r).includes("SECRET"));assert.ok(!JSON.stringify(r).includes("PRIVATE_CARD"));
});
test("recovery cannot cross room/activity fences or be built from an error",()=>{
 const r=recoveryScene(packet,snapshot);assert.equal(recoveryFor(r,id("a"),null),null);assert.equal(recoveryFor(r,space.id,{...snapshot,room_id:id("c")}),null);assert.equal(recoveryFor(r,space.id,{...snapshot,activity_runtime:{...snapshot.activity_runtime,space:{...space,activity_id:id("a")}}}),null);assert.equal(recoveryScene({...packet,code:"ACCESS_DENIED"},snapshot),null);assert.equal(recoveryFor(r,space.id,null),r);
});
