import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const host=createRequire(new URL("../../../frontend/package.json",import.meta.url));
const ts=host("typescript");
const source=readFileSync(new URL("../frontend/src/music/music-list-view.ts",import.meta.url),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ES2020},reportDiagnostics:true});
assert.equal(compiled.diagnostics.length,0);
const {trackRows,upcoming}=await import(`data:text/javascript;base64,${Buffer.from(compiled.outputText).toString("base64")}`);
const track=id=>({id,title:id,artist:"",duration_ms:1000});
const a=track("a"),b=track("b"),c=track("c");
const cassette={id:"cassette",title:"Fixture",track_ids:["c","a","b","a"]};
const list={tracks:[a,b,c],cassettes:[cassette],offset:0,total:3};
const state=(source={},extra={})=>({source:{kind:"personal",playlist_id:null,track_id:"a",entry_index:0,...source},readiness:"ready",desired:"playing",shuffle:false,repeat:"off",...extra});
test("cassette rows retain server entry ordering and duplicate positions",()=>{
 assert.deepEqual(trackRows(list,cassette).map(r=>[r.index,r.track.id,r.selectable]),[[0,"c",true],[1,"a",true],[2,"b",true],[3,"a",false]]);
});
test("partial pages preserve absolute index and cassette duplicates are not re-selectable",()=>{
 assert.deepEqual(trackRows({...list,tracks:[b],offset:50},undefined).map(r=>r.index),[50]);
 assert.deepEqual(trackRows({...list,tracks:[a]},cassette).map(r=>[r.index,r.selectable]),[[1,true],[3,false]]);
});
test("automatic next follows the active cassette, not the browsing order",()=>{
 assert.deepEqual(upcoming(state({playlist_id:"cassette",track_id:"a",entry_index:1}),list).rows.map(r=>[r.index,r.track.id]),[[2,"b"],[3,"a"]]);
});
test("unshuffled repeat off, all, and one follow the server advancement rules",()=>{
 assert.deepEqual(upcoming(state({track_id:"c",entry_index:2}),list).rows,[]);
 assert.deepEqual(upcoming(state({track_id:"c",entry_index:2},{repeat:"all"}),list).rows.map(r=>r.track.id),["a","b","c"]);
 assert.deepEqual(upcoming(state({}, {repeat:"one",shuffle:true}),list).rows.map(r=>r.track.id),["a"]);
});
test("shuffle does not fabricate order; unpaged track metadata remains unknown",()=>{
 assert.equal(upcoming(state({}, {shuffle:true}),list).kind,"shuffle");
 assert.deepEqual(upcoming(state({},{}),{...list,tracks:[a],total:3}).rows,[{index:1,track:null},{index:2,track:null}]);
});
test("stale or invalid active entry and recovering state fail closed",()=>{
 for(const s of [state({track_id:"b"}),state({entry_index:3}),state({playlist_id:"gone"}),state({},{readiness:"recovering"})])assert.equal(upcoming(s,list).kind,"unavailable");
});
