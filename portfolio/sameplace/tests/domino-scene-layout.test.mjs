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
const {opponentPositions,activityScale,activityTableScale,activityBoardHeightLimit,activityBoardReferenceWidth,insideRect,pickPayload,stockPosition,stockRows,orderHand,displayHalves,mergeHandOrder,moveHandTile,remainingDoubleMoves,enlargeFrame,randomStock,uniqueMove,fixedBoardMetrics,dealSeconds,resolveMatchingMove,canDisplayHand}=createRequire(join(out,"entry.cjs"))("./scene-layout.js");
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

test("stock slots keep their own coordinates across deletion and permission changes",()=>{
  const all=Array.from({length:28},(_,i)=>String(i));
  const survivors=all.filter(i=>i!=="3"&&i!=="17");
  assert.deepEqual(stockRows(survivors,[],26),survivors);
  assert.deepEqual(stockRows(survivors,survivors,26),survivors);
  assert.equal(stockRows([],[],26).length,26);
  for(let round=1;round<=50;round++){
    const before=Object.fromEntries(all.map(slot=>[slot,stockPosition(slot,round)]));
    assert.equal(new Set(Object.values(before).map(p=>p["--stock-x"]+":"+p["--stock-y"])).size,28);
    for(const slot of survivors)assert.deepEqual(stockPosition(slot,round),before[slot]);
    for(const pos of Object.values(before)){
      assert.ok(parseFloat(pos["--stock-x"])>0&&parseFloat(pos["--stock-x"])<100);
      assert.ok(parseFloat(pos["--stock-y"])>0&&parseFloat(pos["--stock-y"])<100);
      assert.ok(Math.abs(parseFloat(pos["--stock-angle"]))<=24);
    }
  }
});
test("local sorting preserves canonical identities and supports independent double grouping and face order",()=>{
  const hand=["2:5","0:0","6:6","1:4","0:3","3:3"];
  assert.deepEqual(orderHand(hand,"desc",false),["6:6","2:5","1:4","3:3","0:3","0:0"]);
  assert.deepEqual(orderHand(hand,"asc",false),["0:0","0:3","3:3","1:4","2:5","6:6"]);
  assert.deepEqual(orderHand(hand,"desc",true).slice(0,3),["6:6","3:3","0:0"]);
  assert.deepEqual(orderHand(hand,"asc",true).slice(0,3),["0:0","3:3","6:6"]);
  assert.deepEqual(displayHalves([2,5],true),[5,2]);
  assert.deepEqual(displayHalves([2,5],false),[2,5]);
  assert.deepEqual(hand,["2:5","0:0","6:6","1:4","0:3","3:3"]);
});

test("largest half is the primary key, second half breaks ties",()=>{
  assert.deepEqual(orderHand(["4:5","1:6","4:6"],"desc",false),["4:6","1:6","4:5"]);
  assert.deepEqual(orderHand(["4:5","1:6","4:6"],"asc",false),["4:5","1:6","4:6"]);
});
test("manual hand order keeps known tiles and appends new draws",()=>{
  const sorted=["1:6","2:3","0:0"];
  assert.deepEqual(moveHandTile(sorted,"0:0",0),["0:0","1:6","2:3"]);
  assert.deepEqual(mergeHandOrder(["0:0","1:6","2:3"],["6:6","2:3","0:0"]),["0:0","2:3","6:6"]);
});
test("multi-double prompts only allow distinct legal doubles and original ends",()=>{
  const legal=[{tile:"2:2",end:"a"},{tile:"2:2",end:"b"},{tile:"3:3",end:"a"},{tile:"4:4",end:"c"},{tile:"2:5",end:"d"}];
  assert.deepEqual(remainingDoubleMoves(legal,[legal[0]],4),[legal[3]]);
  assert.deepEqual(remainingDoubleMoves(legal,[legal[0]],1),[]);
  assert.deepEqual(remainingDoubleMoves(legal,[legal[0],legal[3]],4),[]);
});
test("view box expands about the same centre for sixty percent tiles",()=>{
  const frame=enlargeFrame([-5,-3,10,6],1/.6);
  assert.ok(Math.abs(frame[0]+frame[2]/2)<1e-8&&Math.abs(frame[1]+frame[3]/2)<1e-8);
  assert.ok(Math.abs(10/frame[2]-.6)<1e-8);
});

test("auto deal uses only unique available opaque slots and stops at remaining hand size",()=>{
  const slots=["1","3","9","15","22","27"];
  for(let n=0;n<=8;n++){const result=randomStock(slots,n,()=>.7);assert.equal(result.length,Math.min(n,slots.length));assert.equal(new Set(result).size,result.length);assert.ok(result.every(x=>slots.includes(x)));}
  assert.deepEqual(slots,["1","3","9","15","22","27"]);
});
test("double-click is unique by logical port and prefers a non-reflow straight bend",()=>{
  const a={end:"1:1/0",bend:1,reflow:false},b={...a,bend:0};
  assert.equal(uniqueMove([a,b]),b);
  assert.equal(uniqueMove([a,{...a,end:"1:1/1"}]),a);
  assert.equal(uniqueMove([a,{...a,end:"1:2/0"}]),null);
  assert.equal(uniqueMove([]),null);
  assert.equal(uniqueMove([{end:null,bend:0,reflow:false}]).end,null);
});

test("fixed cell scale grows only the virtual canvas and keeps a centred origin",()=>{
  for(const [w,h] of [[640,360],[960,500],[375,200]]){
    const initial=fixedBoardMetrics(w,h,[-5,-3,11,8]),later=fixedBoardMetrics(w,h,[-30,-25,61,51]);
    assert.equal(initial.cell,later.cell);assert.ok(later.width>=initial.width&&later.height>=initial.height);
    assert.ok(Math.abs(later.frame[0]+later.frame[2]/2-.5)<1e-8);
    assert.ok(Math.abs(later.frame[1]+later.frame[3]/2-.5)<1e-8);
  }
});
test("seven second countdown rounds up and expires without negatives",()=>{
  assert.equal(dealSeconds(7000,0),7);assert.equal(dealSeconds(7000,1),7);assert.equal(dealSeconds(7000,1000),6);assert.equal(dealSeconds(7000,7000),0);assert.equal(dealSeconds(7000,9000),0);
});

test("matching pip, not parent or physical bend, controls double-click",()=>{
  const a={end:"1:1/0",bend:1,reflow:false},b={end:"1:4/0",bend:0,reflow:false},c={end:"1:1/1",bend:0,reflow:false};
  assert.equal(resolveMatchingMove([a,b,c],[a,b,c],{"1:1/0":1,"1:4/0":1,"1:1/1":1}).kind,"unique");
  assert.equal(resolveMatchingMove([a,b],[a,b],{"1:1/0":1,"1:4/0":1}).snap,b);
  assert.equal(resolveMatchingMove([a,b],[a],{"1:1/0":2,"1:4/0":5}).kind,"ambiguous");
  assert.equal(resolveMatchingMove([a,b],[a,b],{"1:1/0":2}).kind,"unavailable");
  assert.equal(resolveMatchingMove([a],[b],{"1:1/0":1}).kind,"unavailable");
  assert.equal(resolveMatchingMove([],[],{}).kind,"none");
  assert.equal(resolveMatchingMove([{end:null}],[{end:null,bend:0,reflow:false}],{}).kind,"unique");
});
test("display-only hand requires the current scoped player packet",()=>{
  const h=["1:6"];
  assert.equal(canDisplayHand(true,true,false,true,"player",1,h),true);
  assert.equal(canDisplayHand(false,true,false,true,"player",1,h),true);
  assert.equal(canDisplayHand(false,false,false,true,"player",1,h),false);
  assert.equal(canDisplayHand(false,true,true,true,"player",1,h),false);
  assert.equal(canDisplayHand(false,true,false,false,"player",1,h),false);
  assert.equal(canDisplayHand(false,true,false,true,"spectator",1,h),false);
  assert.equal(canDisplayHand(true,true,false,true,"spectator",1,h),false);
  assert.equal(canDisplayHand(false,true,false,true,"player",null,h),false);
  assert.equal(canDisplayHand(false,true,false,true,"player",1,undefined),false);
});

test("SP-UX2-B2 physical table follows half of the UI scale delta",()=>{
  for(const [ui,expected] of [[70,.85],[80,.9],[90,.95],[100,1],[110,1.05],[120,1.1],[140,1.2],[160,1.3]])assert.equal(activityTableScale(ui),expected);
  assert.equal(activityTableScale(undefined),1);assert.equal(activityTableScale(NaN),1);
  assert.equal(activityBoardHeightLimit(768,340),428);assert.equal(activityBoardHeightLimit(360,300),96);assert.equal(activityBoardHeightLimit(NaN,50),96);
});

test("R05: nominal canvas width is independent of half-rate physical table scaling and cap",()=>{
  for(const grid of [320,690,1200])for(const fraction of [.9,1])for(const ui of [70,80,100,120,140,160]){
    const actual=grid*Math.min(1,fraction*activityTableScale(ui)),canvas=actual-24;
    assert.ok(Math.abs(activityBoardReferenceWidth(canvas,actual,ui,fraction)-(grid*fraction-24))<1e-8,JSON.stringify({grid,fraction,ui}));
  }
  assert.equal(activityBoardReferenceWidth(200,224,100,NaN),200);
  assert.equal(activityBoardReferenceWidth(0,0,100,.9),1);
});
