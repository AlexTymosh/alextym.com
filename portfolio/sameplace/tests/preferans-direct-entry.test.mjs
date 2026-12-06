import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
const source=readFileSync(new URL("../frontend/src/activities/entry-policy.ts",import.meta.url),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ESNext},reportDiagnostics:true});
assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
const {loungePreparation,firstTableReady,loungeScene,previewSeats}=await import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));
const module={module_id:"preferans"};
const space={id:"space",module,state:"joined",organizer_id:"a",activity_id:null,members:["a","b"],watching:false};
const active={...space,activity_id:"game"};
const packet={space_id:"space",activity_id:"game",runtime_revision:7,code:null,session:{revision:2,lifecycle:"running",compatible:true},view:{module,revision:2,role:"player",view:{}},presentations:[{loader_key:"preferans_classic"}]};
test("new addressed invitation and accepted users stay in lounge; rematch/resume/other module do not",()=>{
  assert.ok(loungePreparation(space));assert.ok(loungePreparation({...space,state:"invited"}));
  assert.ok(!loungePreparation(active));assert.ok(!loungePreparation({...space,organizer_id:undefined}));
  assert.ok(!loungePreparation({...space,module:{module_id:"domino"}}));assert.ok(!loungePreparation(null));
});
test("first transition requires a fresh authorized game projection and renderer descriptor",()=>{
  assert.ok(firstTableReady(active,packet,7));
  for(const bad of [null,{...packet,code:"RETRY_REALTIME"},{...packet,space_id:"other"},{...packet,activity_id:"other"},{...packet,runtime_revision:6},{...packet,view:null},{...packet,session:null},{...packet,presentations:[]},{...packet,session:{...packet.session,lifecycle:"ready"}},{...packet,session:{...packet.session,compatible:false}},{...packet,view:{...packet.view,revision:1}}])assert.ok(!firstTableReady(active,bad,7));
  assert.ok(!firstTableReady({...active,state:"invited"},packet,7));assert.ok(!firstTableReady(space,packet,7));
  assert.ok(!firstTableReady(active,{...packet,view:{...packet.view,role:"spectator"}},7));
  assert.ok(firstTableReady({...active,watching:true},{...packet,view:{...packet.view,role:"spectator"}},7));
});
test("visual lounge copy never changes original presence or unrelated users",()=>{
  const snapshot={people:[{id:"a",location:"table"},{id:"b",location:"table"},{id:"c",location:"gossip"},{id:"d",location:"lounge"}]};
  assert.equal(loungeScene(snapshot,space,true),snapshot);assert.equal(loungeScene(snapshot,active,false),snapshot);
  const copy=loungeScene(snapshot,active,true);
  assert.deepEqual(copy.people.map(p=>p.location),["lounge","lounge","gossip","lounge"]);
  assert.equal(snapshot.people[0].location,"table");assert.equal(copy.people[2],snapshot.people[2]);
});
test("empty authoritative seat array does not erase the preview of arrivals",()=>{
  const people=[{id:"b"},{id:"a"}];assert.deepEqual(previewSeats([],people),["a","b"]);
  assert.deepEqual(previewSeats(["b","a"],people),["b","a"]);assert.deepEqual(previewSeats(undefined,[]),[]);
});
