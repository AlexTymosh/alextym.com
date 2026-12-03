import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
async function load(path){const source=readFileSync(new URL(path,import.meta.url),"utf8");const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ESNext},reportDiagnostics:true});assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);return import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));}
const {seatSwapPreview,validPool}=await load("../frontend/src/activities/predeal-preview.ts");
const {orderHand}=await load("../frontend/src/activities/preferans-ui/interaction-model.ts");
const {parseSettings}=await load("../frontend/src/activities/preferans-settings.ts");
const {illegalCardMessage,auctionStatus}=await load("../frontend/src/activities/preferans-status.ru.ts");
const {validActivityUpdate}=await load("../frontend/src/activities/live-projection.ts");
test("single proposal previews a real two-seat transposition",()=>{assert.deepEqual(seatSwapPreview(["a","b","c"],"a"),{target:"b",order:["b","a","c"]});assert.deepEqual(seatSwapPreview(["a","b","c"],"a","c")?.order,["c","b","a"]);assert.equal(seatSwapPreview(["a","b","c"],"a","a"),null);assert.equal(seatSwapPreview(["a","b","b"],"a"),null);});
test("pool editor validates manual values against existing rules",()=>{for(const n of ["2","20","40"])assert.equal(validPool(n),Number(n));for(const n of ["","3","41","-2","2.5","2e1","0"])assert.equal(validPool(n),null);});
test("ascending ranks retain the same suit grouping and manual overrides",()=>{const cards=[{suit:"H",rank:8},{suit:"S",rank:7},{suit:"H",rank:14},{suit:"H",rank:10}];const ranks=mode=>orderHand(cards,[],mode).map(c=>c.rank);assert.deepEqual(ranks("grouped"),[14,10,8,7]);assert.deepEqual(ranks("grouped_asc"),[8,10,14,7]);assert.deepEqual(ranks("suit"),[7,14,10,8]);assert.deepEqual(ranks("suit_asc"),[7,8,10,14]);assert.equal(orderHand(cards,["7S"],"grouped_asc")[0].rank,7);});
test("new defaults preserve explicit existing opacity and retire ornament",()=>{assert.equal(parseSettings(null).transparency,10);assert.equal(parseSettings({transparency:0}).transparency,0);assert.equal(parseSettings({sort:"suit_asc"}).sort,"suit_asc");assert.equal(parseSettings({back:"ornament"}).back,"classic");});
test("illegal move copy uses only authoritative legal suits",()=>{assert.match(illegalCardMessage([{suit:"C",rank:7}]),/трефы/);assert.equal(illegalCardMessage([{suit:"C",rank:7},{suit:"H",rank:8}]),"Этой картой сейчас ходить нельзя.");});
test("passout level changes only auction status",()=>{const v={phase:"auction",turn:0,score:{passout_level:7}};assert.match(auctionStatus(v,()=>"Player"),/семерная/);assert.match(auctionStatus({...v,score:{passout_level:8}},()=>"Player"),/восьмерная/);assert.equal(auctionStatus({...v,score:{passout_level:6}},()=>"Player"),null);assert.equal(auctionStatus({...v,phase:"play"},()=>"Player"),null);});
test("error envelopes must never include presentation metadata",()=>{const id="a".repeat(32),packet={type:"activity.update",protocol_version:1,room_id:id,meeting_id:id,connection_id:id,space_id:id,activity_id:id,runtime_revision:1,room_revision:1,session:null,view:null,events:[],code:"ACTIVITY_UNAVAILABLE"};assert.ok(validActivityUpdate(packet));assert.ok(!validActivityUpdate({...packet,presentations:[]}));});
