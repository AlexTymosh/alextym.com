import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
async function load(path){const source=readFileSync(new URL(`../frontend/src/activities/${path}`,import.meta.url),"utf8");const out=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.ESNext},reportDiagnostics:true});assert.equal(out.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);return import("data:text/javascript;base64,"+Buffer.from(out.outputText).toString("base64"));}
const {orderHand,scopedManualOrder}=await load("preferans-ui/interaction-model.ts");
const {illegalCardMessage,playStatus}=await load("preferans-status.ru.ts");
const cards=[13,10,9,8].map(rank=>({suit:"C",rank})).concat([13,12,10,9].map(rank=>({suit:"H",rank})));
const key=c=>`${c.rank}${c.suit}`;
test("equal length and top rank compare the complete suit, not just its first card",()=>{
 assert.deepEqual(orderHand(cards).map(key),["13H","12H","10H","9H","13C","10C","9C","8C"]);
 assert.deepEqual(orderHand(cards,[],"grouped_asc").map(key),["9H","10H","12H","13H","8C","9C","10C","13C"]);
});
test("manual order is scoped to the current deal, sort and known hand",()=>{
 const manual={round:"a",sort:"grouped",keys:cards.map(key)};
 assert.equal(scopedManualOrder(cards.slice(1),manual,"a","grouped"),manual.keys);
 assert.deepEqual(scopedManualOrder(cards,manual,"b","grouped"),[]);
 assert.deepEqual(scopedManualOrder([...cards,{rank:14,suit:"H"}],manual,"a","grouped"),[]);
 assert.deepEqual(scopedManualOrder(cards,manual,"a","suit"),[]);
});
test("passout and declared contract display the acting player and actual level",()=>{
 const name=i=>["A","B","C"][i];
 for(const n of [6,7,8])assert.equal(playStatus({status:"playing",phase:"play",is_passout:true,turn:1,score:{passout_level:n}},name,()=>"6♥"),`ходит B · Распасы, ${n}-ная`);
 assert.equal(playStatus({status:"playing",phase:"play",turn:1,declarer:0,contract:{kind:"regular",level:6,suit:"H"}},name,()=>"6♥"),"B · A играет 6♥");
});
test("mandatory trump warning depends on the authoritative legal suit",()=>{
 assert.equal(illegalCardMessage([{suit:"H",rank:8}],"H"),"Ты че слепой? Козырь выкладывай давай!");
 assert.match(illegalCardMessage([{suit:"C",rank:8}],"H"),/трефы/);
});
