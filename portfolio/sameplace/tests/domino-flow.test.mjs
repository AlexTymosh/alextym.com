import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {after,test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities/domino-ui/geometry.ts");
const out=mkdtempSync(join(tmpdir(),"domino-flow-"));after(()=>rmSync(out,{recursive:true,force:true}));
const host=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--outDir",out,source],{stdio:"inherit"});
const {layoutBoard,targets,bounds,actualBends,earlyTurnAllowed}=createRequire(join(out,"entry.cjs"))("./geometry.js");
const rootTile={tile:"1:1",parent:null,closed:false};
const row=(tile,parent)=>({tile,parent,closed:false});
const center=p=>[(p.near.x+p.far.x)/2,(p.near.y+p.far.y)/2];
test("vertical root remains anchored, second move can only use lateral T joints",()=>{
 const board=[rootTile],l=layoutBoard(board,"central_four");
 assert.equal(l.tiles[0].direction,1);assert.deepEqual(center(l.tiles[0]),[0,0]);
 const first=targets(layoutBoard([],"central_four"),[],"1:1",[{tile:"1:1",end:null}],"central_four");
 assert.equal(first.length,1);assert.equal(first[0].placed.direction,1);
 const legal=Array.from({length:4},(_,i)=>({tile:"1:2",end:`1:1/${i}`}));
 const next=targets(l,board,"1:2",legal,"central_four");assert.equal(next.length,2);
 for(const snap of next){assert.equal(snap.bend,0);assert.equal(snap.placed.direction%2,0);assert.equal(snap.placed.near.y,0);assert.equal(Math.abs(snap.placed.near.x),1);}
});
test("early turns are rejected; central root is excluded from branch depth",()=>{
 for(const d of [0,2]){assert.equal(earlyTurnAllowed(3,d),false);assert.equal(earlyTurnAllowed(4,d),true);}
 for(const d of [1,3]){assert.equal(earlyTurnAllowed(2,d),false);assert.equal(earlyTurnAllowed(3,d),true);}
 const horizontal=[rootTile,row("1:2","1:1/1"),row("2:3","1:2/0"),row("3:4","2:3/0"),row("4:5","3:4/0")];
 for(let n=1;n<=horizontal.length;n++){const b=horizontal.slice(0,n),l=layoutBoard(b,"central_four");assert.ok(l);assert.deepEqual(center(l.tiles[0]),[0,0]);assert.ok(Object.values(actualBends(l,"central_four")).every(v=>v===0));const f=bounds(l);assert.equal(f[0]+f[2]/2,.5);assert.equal(f[1]+f[3]/2,.5);}
  // At depth three only a straight continuation is legal; depth four is
  // the first permitted horizontal bend. Check actual public placement choices.
  for(const side of [0,1]){
    const chain=[rootTile,row("1:2",`1:1/${side}`),row("2:3","1:2/0"),row("3:4","2:3/0")];
    const prefix=chain.slice(0,3),before=layoutBoard(prefix,"central_four");
    const third=targets(before,prefix,"3:4",[{tile:"3:4",end:"2:3/0"}],"central_four");
    assert.ok(third.length>0&&third.every(s=>s.bend===0&&!s.reflow));
    const fourth=targets(layoutBoard(chain,"central_four"),chain,"4:5",[{tile:"4:5",end:"3:4/0"}],"central_four");
    assert.ok(fourth.some(s=>s.bend===0&&!s.reflow));
    assert.ok(fourth.some(s=>s.bend!==0&&!s.reflow));
    assert.ok(fourth.every(s=>s.end==="3:4/0"));
  }
 const full=layoutBoard(horizontal,"central_four"),next=targets(full,horizontal,"5:6",[{tile:"5:6",end:"4:5/0"}],"central_four");assert.ok(next.some(s=>s.bend!==0));
});
test("older opening port identities are retained without shifting the root",()=>{
 for(const i of [2,3]){const b=[rootTile,row("1:2",`1:1/${i}`)],l=layoutBoard(b,"central_four");assert.ok(l);assert.deepEqual(center(l.tiles[0]),[0,0]);assert.equal(l.tiles[1].direction%2,0);assert.equal(l.tiles[1].near.y,0);assert.equal(l.ports.size,4);assert.ok(!l.ports.has(`1:1/${i}`));}
});
