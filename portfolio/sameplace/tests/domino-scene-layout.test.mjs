import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities/domino-ui/scene-layout.ts");
const out=mkdtempSync(join(tmpdir(),"sameplace-domino-scene-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const host=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--outDir",out,source],{stdio:"inherit"});
const {opponentPositions,activityScale,insideRect,pickPayload}=createRequire(join(out,"entry.cjs"))("./scene-layout.js");
test("all opponent positions are unique, preserve left/right and opposing seat for four",()=>{
  for(let n=1;n<=6;n++){const positions=opponentPositions(n);assert.equal(positions.length,n);assert.equal(new Set(positions).size,n);}
  assert.deepEqual(opponentPositions(2),["leftTop","rightTop"]);
  assert.deepEqual(opponentPositions(3),["leftTop","opposite","rightTop"]);
});
test("workspace scale is bounded and defaults safely",()=>{
  assert.equal(activityScale(undefined),100);assert.equal(activityScale(NaN),100);assert.equal(activityScale(Infinity),100);
  for(const n of [70,85,100,125,160])assert.equal(activityScale(n),n);
  assert.equal(activityScale(0),70);assert.equal(activityScale(200),160);
});
test("stock drops only resolve inside the local hand",()=>{
  const rect={left:10,right:110,top:20,bottom:80};assert.ok(insideRect(50,50,rect));assert.ok(insideRect(10,20,rect));assert.ok(!insideRect(111,50,rect));assert.ok(!insideRect(50,19,rect));assert.ok(!insideRect(0,0,undefined));
});
test("one or multiple opaque slots may be picked only from current authorized slots",()=>{
  const slots=["opaque1","opaque2","opaque3"];
  assert.deepEqual(pickPayload("deal_pick",["opaque2"],slots,7),{slots:["opaque2"]});
  assert.deepEqual(pickPayload("deal_pick",slots,slots,3),{slots});
  assert.equal(pickPayload("deal_pick",slots,slots,2),null);
  assert.equal(pickPayload("deal_pick",["opaque1","opaque1"],slots,7),null);
  assert.equal(pickPayload("deal_pick",["0:6"],slots,7),null);
  assert.equal(pickPayload("deal_pick",["opaque1"],slots,0),null);
  assert.equal(pickPayload("deal_pick",[],slots,7),null);
});
test("opening and market draw retain their original single-slot contract",()=>{
  for(const action of ["draw","opening_draw"]){assert.deepEqual(pickPayload(action,["slot"],["slot"],0),{slot:"slot"});assert.equal(pickPayload(action,["slot","slot2"],["slot","slot2"],7),null);}
  assert.equal(pickPayload("place",["slot"],["slot"],7),null);
});
