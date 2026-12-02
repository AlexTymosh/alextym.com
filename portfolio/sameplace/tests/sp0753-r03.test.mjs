import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
async function load(path){const source=readFileSync(new URL(path,import.meta.url),"utf8");const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.ESNext},reportDiagnostics:true});assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);return import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));}
const {validPredeal}=await load("../frontend/src/activities/predeal-model.ts");
const {validHints,canRaiseOwn}=await load("../frontend/src/activities/defense-hints.ts");
const {settlementMessage,passoutHelpLabel}=await load("../frontend/src/activities/preferans-status.ru.ts");
const members=["a".repeat(32),"b".repeat(32),"c".repeat(32)];
test("seat order and votes are constrained to admitted unique members",()=>{const value={revision:4,order:members,dealer:2,proposal:{actor:members[0],target:members[2],approved:[members[0]]}};assert.ok(validPredeal(value,members));assert.ok(!validPredeal({...value,order:[members[0],members[0],members[2]]},members));assert.ok(!validPredeal({...value,proposal:{...value.proposal,approved:members}},members));assert.ok(!validPredeal(value,members.slice(0,2)));});
test("hint snapshot is bounded and raised cards must be authorized",()=>{const mark={owner:1,card:{suit:"S",rank:7}},value={activity_id:members[0],runtime_revision:4,revision:8,cards:[mark],raised:[mark]};assert.ok(validHints(value));assert.ok(!validHints({...value,raised:[{...mark,owner:0}]}));assert.ok(!validHints({...value,cards:[mark,mark]}));assert.ok(!validHints({...value,revision:-1}));});
test("local raising never grants another hand or discard access",()=>{const card={suit:"S",rank:7},view={status:"playing",phase:"play",my_seat:1,hand:[card]};assert.ok(canRaiseOwn(view,1,card));assert.ok(!canRaiseOwn(view,0,card));assert.ok(!canRaiseOwn({...view,phase:"discard"},1,card));});
test("settlement uses authoritative pending choices",()=>{const name=i=>String(i),view={status:"awaiting_settlement",declarer:1,settlement_options:{passout_pending:[0,2]}};assert.ok(settlementMessage(view,name).includes("0, 2"));assert.equal(settlementMessage({...view,status:"playing"},name),null);assert.ok(passoutHelpLabel([1,2],name).includes("1"));});
