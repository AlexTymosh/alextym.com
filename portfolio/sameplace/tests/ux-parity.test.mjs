import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {test} from "node:test";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
async function load(path){const source=readFileSync(new URL(path,import.meta.url),"utf8");const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.ESNext},reportDiagnostics:true});assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);return import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));}
const {nextChannels,initialChannels,dismissChannel}=await load("../frontend/src/experience/quality.ts");
const {parseSettings,suitBreaks}=await load("../frontend/src/activities/preferans-settings.ts");
const {claimVoteCopy,validSeat}=await load("../frontend/src/activities/preferans-copy.ru.ts");
const good={ui:60,rtt:100,tx:15,rx:15,lossDelta:0,connected:true};
const repeat=(state,sample,n)=>{for(let i=0;i<n;i++)state=nextChannels(state,sample);return state;};
test("network and CPU degrade independently",()=>{
  const cpu=repeat(initialChannels,{...good,ui:15},3);assert.equal(cpu.performance.mode,"degraded");assert.equal(cpu.network.mode,"normal");
  const network=repeat(initialChannels,{...good,rtt:600},3);assert.equal(network.network.mode,"degraded");assert.equal(network.performance.mode,"normal");
});
test("dismissal is scoped to one episode and recovery resets it",()=>{
  const bad={...good,ui:10};let s=repeat(initialChannels,bad,3);s=dismissChannel(s,"performance");s=repeat(s,bad,5);assert.equal(s.performanceDismissed,true);
  s=repeat(s,good,5);assert.equal(s.performance.mode,"normal");assert.equal(s.performanceDismissed,false);
  s=repeat(s,bad,3);assert.equal(s.performance.mode,"degraded");assert.equal(s.performanceDismissed,false);
});
test("low receive frame rate is not proof of local network degradation",()=>{const s=repeat(initialChannels,{...good,rx:3,tx:3},4);assert.equal(s.network.mode,"normal");assert.equal(s.performance.mode,"normal");});
test("unmeasured or disconnected network is not reported as bad",()=>{const s=repeat(initialChannels,{...good,rtt:null,connected:false,lossDelta:60},3);assert.equal(s.network.mode,"normal");});
test("background tabs cannot produce bad CPU samples",()=>{assert.equal(repeat(initialChannels,{...good,ui:null},6).performance.mode,"normal");});
test("pine is the default and settings are bounded",()=>{assert.equal(parseSettings(null).material,"pine");assert.equal(parseSettings({material:"invalid",transparency:200}).material,"pine");assert.equal(parseSettings({transparency:200,tableTransparency:-10}).transparency,90);assert.equal(parseSettings({tableTransparency:-10}).tableTransparency,0);});
test("actual visible hand controls group separation",()=>{assert.equal(suitBreaks([]),0);assert.equal(suitBreaks([{suit:"S"},{suit:"S"},{suit:"C"},{suit:"D"}]),2);});
test("misere declarer and defender claims have distinct original voting text",()=>{const defender=claimVoteCopy(false,"misere",0,1),declarer=claimVoteCopy(false,"misere",0,0);assert.notEqual(defender.approve,declarer.approve);assert.deepEqual(defender,claimVoteCopy(false,"regular",0,1));assert.equal(validSeat(3),false);assert.equal(validSeat(2),true);});

test("room default and optional circular table survive preferences",()=>{assert.equal(parseSettings(null).theme,"room");assert.equal(parseSettings(null).roundTable,true);assert.equal(parseSettings({theme:"room",roundTable:false}).roundTable,false);assert.equal(parseSettings({theme:"bad",roundTable:0}).theme,"room");assert.equal(parseSettings({roundTable:0}).roundTable,true);});
