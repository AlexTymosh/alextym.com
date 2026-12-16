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
const {boardMetrics,boardZoom,fitBoardZoom,isBoardClipped,appendedTiles,SIX_PIPS,tilePatina,shuffleOrbit,BOARD_ART_SCALE,BOARD_ART_TRANSFORM,handPlacementKnown,decisionHighlightSeat}=createRequire(join(out,"entry.cjs"))("./board-presentation.js");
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
