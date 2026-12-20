import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url)),ui=resolve(root,"portfolio/sameplace/frontend/src/activities/domino-ui"),out=mkdtempSync(join(tmpdir(),"domino-realism-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const host=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--outDir",out,resolve(ui,"board-presentation.ts")],{stdio:"inherit"});
const {boardMetrics,expandedBoardMetrics,boardZoom,fitBoardZoom,isBoardClipped,appendedTiles,SIX_PIPS,tilePatina,shuffleOrbit,BOARD_ART_SCALE,BOARD_ART_TRANSFORM,handPlacementKnown,decisionHighlightSeat}=createRequire(join(out,"entry.cjs"))("./board-presentation.js");
test("the table viewport stays fixed and the root is centered at every zoom",()=>{
 for(const [w,h] of [[900,400],[375,220],[1500,600]])for(const zoom of [15,60,100,180]){const m=boardMetrics(w,h,zoom);assert.equal(m.width,w);assert.equal(m.height,h);assert.ok(Math.abs(m.frame[0]+m.frame[2]/2-.5)<1e-8);assert.ok(Math.abs(m.frame[1]+m.frame[3]/2-.5)<1e-8);}
 assert.equal(boardZoom(0),15);assert.equal(boardZoom(900),180);assert.equal(boardZoom(NaN),100);const a=boardMetrics(900,400,100),b=boardMetrics(900,400,150);assert.ok(Math.abs(b.cell/a.cell-1.5)<1e-9);
});
test("100 percent is the previous 80 percent at all supported viewport sizes",()=>{
 for(const [w,h] of [[375,220],[900,400],[1500,600]])for(const zoom of [15,80,100,180]){
   const oldCell=Math.min(w*.66/11,h*.66/8)*1.15*zoom/100;
   assert.ok(Math.abs(boardMetrics(w,h,zoom).cell-oldCell*.8)<1e-9);
 }
 assert.equal(BOARD_ART_SCALE,.98);assert.equal(BOARD_ART_TRANSFORM,"translate(1 .5) scale(0.98) translate(-1 -.5)");
});
test("hand dimming is purely advisory and fenced by known own-turn placement",()=>{
 const input={safe:true,ownTurn:true,phase:"playing",canPlace:true,legalCount:2,selectionOpen:true};
 assert.equal(handPlacementKnown(input),true);
 assert.equal(handPlacementKnown({...input,phase:"opening"}),true);
 for(const patch of [{safe:false},{ownTurn:false},{canPlace:false},{legalCount:0},{selectionOpen:false},{phase:"dealing"},{phase:"opening_draw"},{phase:"review"}])assert.equal(handPlacementKnown({...input,...patch}),false,JSON.stringify(patch));
});
test("decision glow identifies only the confirmed active opening or playing seat",()=>{
 const input={safe:true,running:true,voting:false,phase:"opening",turn:"seat_1",active:["seat_0","seat_1"],actionSeats:["seat_1"]};
 assert.equal(decisionHighlightSeat(input),"seat_1");
 assert.equal(decisionHighlightSeat({...input,phase:"playing"}),"seat_1");
 for(const change of [{safe:false},{running:false},{voting:true},{phase:"dealing"},{phase:"opening_draw"},{phase:"review"},{turn:null},{turn:"seat_9"},{active:["seat_0"]},{actionSeats:[]},{actionSeats:["seat_0"]}])assert.equal(decisionHighlightSeat({...input,...change}),null,JSON.stringify(change));
});
test("fit is explicit, and a long chain fits without growing the viewport",()=>{
 const extent=[-25,-8,51,17];const z=fitBoardZoom(900,400,extent,100);assert.ok(z<100);assert.ok(!isBoardClipped(boardMetrics(900,400,z).frame,extent));assert.equal(boardMetrics(900,400,100).width,900);
});
test("only actual committed appends are identified; undo and replacement are not appends",()=>{
 const a={tile:"1:1",parent:null,closed:false},b={tile:"1:2",parent:"1:1/1",closed:false};assert.deepEqual(appendedTiles([a],[a,b]),[b]);assert.deepEqual(appendedTiles([a,b],[a]),[]);assert.deepEqual(appendedTiles([a],[{...a,closed:true},b]),[]);assert.deepEqual(appendedTiles([a],[a]),[]);
});
test("six has two lengthwise lines, independent of the orientation of the bone",()=>{
 assert.equal(new Set(SIX_PIPS.map(p=>p[0])).size,3);assert.equal(new Set(SIX_PIPS.map(p=>p[1])).size,2);
 for(const y of [.25,.75])assert.deepEqual(SIX_PIPS.filter(p=>p[1]===y).map(p=>p[0]),[.22,.5,.78]);
});
test("tile patina is deterministic and tiny; shuffle follows four distinct positions",()=>{
 for(let a=0;a<=6;a++)for(let b=a;b<=6;b++){const x=tilePatina(`${a}:${b}`);assert.deepEqual(x,tilePatina(`${a}:${b}`));assert.ok(Math.abs(x.angle)<=.8&&Math.abs(x.x)<=.01&&Math.abs(x.y)<=.01);}
 for(let i=0;i<28;i++){const p=shuffleOrbit(String(i),2);assert.deepEqual(p,shuffleOrbit(String(i),2));assert.equal(new Set([0,1,2,3].map(n=>p[`--mix-x${n}`]+p[`--mix-y${n}`])).size,4);for(let n=0;n<4;n++){assert.ok(parseFloat(p[`--mix-x${n}`])>0&&parseFloat(p[`--mix-x${n}`])<100);assert.ok(parseFloat(p[`--mix-y${n}`])>0&&parseFloat(p[`--mix-y${n}`])<100);}}
});

// This module is pure apart from the browser-specific class, which is not invoked here.
const animationSource=resolve(ui,"board-animation.ts");
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--outDir",out,animationSource],{stdio:"inherit"});
const {arrivalTiles}=createRequire(join(out,"entry.cjs"))("./board-animation.js");
test("only a verified append from the previous turn is animated",()=>{
 const a={tile:"1:1",parent:null,closed:false},b={tile:"1:2",parent:"1:1/1",closed:false};
 const prev={round:"1:1",revision:10,board:[a],turn:"seat_2"};const next={round:"1:1",revision:11,board:[a,b],turn:"seat_3"};
 assert.deepEqual(arrivalTiles(prev,next,"seat_2"),[b]);assert.deepEqual(arrivalTiles(prev,next,"seat_1"),[]);
 assert.deepEqual(arrivalTiles(prev,{...next,revision:12},"seat_2"),[]);assert.deepEqual(arrivalTiles(prev,{...next,round:"1:2"},"seat_2"),[]);
 assert.deepEqual(arrivalTiles(null,next,"seat_2"),[]);
});
const goatSource=resolve(ui,"goat-model.ts");
execFileSync(process.execPath,[tsc,"--strict","--target","ES2019","--lib","ES2020,DOM","--module","commonjs","--outDir",out,goatSource],{stdio:"inherit"});
const {GoatSequence,roundedTrack,seatTrack}=createRequire(join(out,"entry.cjs"))("./domino-ui/goat-model.js");
const baseGoat={activity:"a",scope:"s",revision:1,round:1,attempt:0,authorized:true,phase:"opening",voting:false,direction:"clockwise",active:["seat_0","seat_1","seat_2","seat_3"],turn:"seat_0",lastPlayer:null,stock:0,board:[]};
const goatEvent=(s,kind)=>[{activity_id:s.activity,revision:s.revision,ordinal:0,kind,payload:{round_no:s.round}}];
const firstGoat=(base,turn)=>({...base,revision:base.revision+1,phase:"playing",turn,lastPlayer:"seat_0",board:[{tile:"1:1",parent:null,closed:false}]});
test("goat requires every other active player to pass in exact order, both directions",()=>{
  for(let count=2;count<=6;count++)for(const direction of ["clockwise","counterclockwise"]){
    const sequence=new GoatSequence(),active=Array.from({length:count},(_,i)=>`seat_${i}`),route=direction==="clockwise"?[...active.slice(1),active[0]]:[...active.slice(1).reverse(),active[0]],base={...baseGoat,active,direction};
    assert.equal(sequence.accept(base,[]),null);let snapshot=firstGoat(base,route[0]);assert.equal(sequence.accept(snapshot,goatEvent(snapshot,"place")),null);
    for(let i=1;i<route.length;i++){snapshot={...snapshot,revision:snapshot.revision+1,turn:route[i]};const events=goatEvent(snapshot,"pass"),trigger=sequence.accept(snapshot,events);assert.deepEqual(trigger,i===route.length-1?{mover:"seat_0",route}:null);assert.equal(sequence.accept(snapshot,events),null);}
  }
});
test("goat fails closed on draw, gaps, stale scope, terminal round and missing event",()=>{
  for(const [patch,kind] of [[{},"draw"],[{revision:4},"pass"],[{authorized:false},"pass"],[{scope:"new"},"pass"],[{stock:1},"pass"],[{phase:"review"},"pass"],[{voting:true},"pass"],[{},null],[{turn:"seat_3"},"pass"],[{board:[]},"pass"]]){
    const sequence=new GoatSequence();sequence.accept(baseGoat,[]);let p=firstGoat(baseGoat,"seat_1");sequence.accept(p,goatEvent(p,"place"));p={...p,revision:3,turn:"seat_2",...patch};assert.equal(sequence.accept(p,kind?goatEvent(p,kind):[]),null);
    p={...firstGoat(baseGoat,"seat_3"),revision:5};assert.equal(sequence.accept(p,goatEvent(p,"pass")),null);p={...p,revision:6,turn:"seat_0"};assert.equal(sequence.accept(p,goatEvent(p,"pass")),null);
  }
});
test("goat geometry stays on the sampled rounded table perimeter",()=>{
  const track=roundedTrack(20,30,500,250),path=seatTrack(track,[{x:510,y:80},{x:240,y:270},{x:10,y:80},{x:240,y:10}]);assert.equal(track.length,72);assert.ok(path.length>4&&path.every(p=>track.includes(p)&&p.x>=20&&p.x<=500&&p.y>=30&&p.y<=250));assert.deepEqual(roundedTrack(0,0,2,2),[]);
});

test("R05: physical viewport changes leave tile scale fixed; explicit zoom and fit share its reference",()=>{
  const reference={width:680,height:270},expected=boardMetrics(680,270,100,reference).cell;
  for(const [width,height] of [[500,170],[680,270],[780,340],[320,96]]){
    const base=boardMetrics(width,height,100,reference);
    assert.equal(base.cell,expected);
    assert.ok(Math.abs(base.frame[2]*base.cell-width)<1e-8);
    assert.ok(Math.abs(base.frame[3]*base.cell-height)<1e-8);
    assert.ok(Math.abs(boardMetrics(width,height,110,reference).cell/expected-1.1)<1e-8);
    const extent=[-19.5,-4.5,40,10];
    const fit=fitBoardZoom(width,height,extent,100,reference);
    assert.ok(!isBoardClipped(boardMetrics(width,height,fit,reference).frame,extent),JSON.stringify({width,height,fit}));
  }
});

test("C: long virtual board expands symmetrically without moving the central double",()=>{
  const ref={width:700,height:300},extent=[-59.5,-39.5,120,80];
  for(const [w,h] of [[700,300],[300,180],[100,60]]){
    const m=expandedBoardMetrics(w,h,100,ref,extent);
    assert.ok(m.frame[2]+1e-9>=extent[2]);assert.ok(m.frame[3]+1e-9>=extent[3]);
    assert.ok(Math.abs(m.frame[0]+m.frame[2]/2-.5)<1e-9);
  }
  const short=[-5,-3,11,7];assert.deepEqual(expandedBoardMetrics(700,300,100,ref,short),boardMetrics(700,300,100,ref));
});
test("C: authoritative final pass tolerates missed intermediate revisions but never replays",()=>{
  const seq=new GoatSequence();seq.accept(baseGoat,[]);
  const next={...firstGoat(baseGoat,"seat_0"),revision:9};
  const event={activity_id:next.activity,revision:9,ordinal:0,kind:"pass",payload:{round_no:next.round,deal_attempt:next.attempt,goat_mover:"seat_0"}};
  assert.deepEqual(seq.accept(next,[event]),{mover:"seat_0",route:["seat_1","seat_2","seat_3","seat_0"]});
  assert.equal(seq.accept(next,[event]),null);
  const newClient=new GoatSequence();assert.equal(newClient.accept(next,[event]),null);
  const foreign=new GoatSequence();foreign.accept(baseGoat,[]);assert.equal(foreign.accept({...next,scope:"other"},[event]),null);
});

const {confirmedStockTransfer}=createRequire(join(out,"entry.cjs"))("./board-animation.js");
test("C: stock transfers are scoped, public, adjacent and count-checked",()=>{
  const prev={activity:"a",scope:"s",revision:5,round:1,attempt:0,phase:"playing",stock:4};
  const next={...prev,revision:6,stock:3};
  const event={activity_id:"a",revision:6,kind:"draw",payload:{round_no:1,deal_attempt:0,stock_actor:"seat_2",stock_taken:1}};
  assert.deepEqual(confirmedStockTransfer(prev,next,[event]),{actor:"seat_2",count:1});
  for(const patch of [{scope:"other"},{revision:7},{stock:2},{attempt:1}])assert.equal(confirmedStockTransfer(prev,{...next,...patch},[event]),null);
  assert.equal(confirmedStockTransfer(null,next,[event]),null);assert.equal(confirmedStockTransfer(prev,next,[event,event]),null);
});

test("C-R03: adaptive baseline fits actual viewport; manual zoom remains reversible",()=>{
  const reference={width:700,height:300},extent=[-16.5,-9.5,34,20];
  for(const [w,h] of [[700,300],[420,190],[100,60]]){
    const auto=expandedBoardMetrics(w,h,100,reference,extent);
    const expected=Math.min(boardMetrics(w,h,100,reference).cell,w/extent[2],h/extent[3]);
    assert.ok(Math.abs(auto.cell-expected)<1e-7);
    assert.equal(isBoardClipped(auto.frame,extent),false);
    for(const zoom of [15,80,100,110,180]){
      const m=expandedBoardMetrics(w,h,zoom,reference,extent);
      assert.ok(Math.abs(m.cell/auto.cell-zoom/100)<1e-9);
      assert.ok(Math.abs(m.frame[0]+m.frame[2]/2-.5)<1e-9&&Math.abs(m.frame[1]+m.frame[3]/2-.5)<1e-9);
      if(zoom<=100)assert.equal(isBoardClipped(m.frame,extent),false);
      const selecting=expandedBoardMetrics(w,h,zoom,reference,extent,true);
      assert.equal(isBoardClipped(selecting.frame,extent),false);
      assert.ok(selecting.cell<=m.cell);
    }
    assert.deepEqual(expandedBoardMetrics(w,h,100,reference,extent),auto);
  }
  // Even a short board may require fitting on an unusually small physical viewport.
  const small=[-5,-3.5,11,8];const short=expandedBoardMetrics(100,60,100,reference,small);
  assert.equal(isBoardClipped(short.frame,small),false);
  const ordinary=expandedBoardMetrics(700,300,100,reference,small);
  assert.deepEqual(ordinary,boardMetrics(700,300,100,reference));
});
