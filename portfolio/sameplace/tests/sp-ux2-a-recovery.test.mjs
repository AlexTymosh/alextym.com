import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {test} from "node:test";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
const source=readFileSync(new URL("../frontend/src/activities/launch-defaults.ts",import.meta.url),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const exports={};new Function("exports",js)(exports);
const {ActivityRecoveryBudget,dominoTurnAuthorityMissing}=exports;
test("persistent outage is bounded across sockets and short healthy flashes",()=>{
  const b=new ActivityRecoveryBudget();b.observe("a",false,0);assert.equal(b.take("a",0),true);
  b.observe(null,false,1000);b.observe("a",false,2000);assert.equal(b.take("a",2000),false);
  b.observe("a",true,3000);b.observe("a",false,4000);assert.equal(b.take("a",20000),true);
  b.observe(null,false,22000);b.observe("a",false,50000);assert.equal(b.delay("a",50000),null);
  b.observe("a",true,51000);b.observe("a",true,71000);assert.equal(b.take("a",71000),true);
  b.observe("b",false,72000);assert.equal(b.take("b",72000),true);assert.equal(b.take("a",90000),false);
});
test("only an active own turn with no move authority requests recovery",()=>{
  const base={module:{module_id:"domino"},role:"player",lifecycle:"running",viewer_seat_id:"seat_1",view:{phase:"playing",turn:"seat_1"},actions:[]};
  assert.equal(dominoTurnAuthorityMissing(base),true);
  for(const action of ["place","draw","pass"])assert.equal(dominoTurnAuthorityMissing({...base,actions:[{action}]}),false);
  for(const view of [{...base,role:"spectator"},{...base,lifecycle:"paused"},{...base,view:{...base.view,turn:"seat_2"}},{...base,view:{...base.view,vote:{}}},{...base,view:{...base.view,phase:"dealing"}}])assert.equal(dominoTurnAuthorityMissing(view),false);
});
