import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { after, test } from "node:test";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const source = resolve(root, "portfolio/sameplace/frontend/src/activities/domino-ui/geometry.ts");
const out = mkdtempSync(join(tmpdir(), "sameplace-domino-geometry-"));
after(() => rmSync(out, { recursive: true, force: true }));
const requireFromHost = createRequire(resolve(root, "frontend/package.json"));
const tsc = process.env.SAMEPLACE_TEST_TSC || requireFromHost.resolve("typescript/bin/tsc");
execFileSync(process.execPath, [tsc, "--strict", "--target", "ES2020", "--module", "commonjs", "--outDir", out, source], { stdio: "inherit" });
const {layoutBoard,readBoard,targets,nearest,free,values,bounds,candidate} = createRequire(join(out,"entry.cjs"))("./geometry.js");
const fixture = JSON.parse(readFileSync(new URL("./domino-geometry.fixture.json", import.meta.url), "utf8"));
const ports = layout => Object.fromEntries([...layout.ports].map(([id,p])=>[id,p.value]));
function assertLayout(layout,board){
  assert.ok(layout,"board must fit on virtual surface");
  assert.equal(layout.occupied.size,board.length*2);
  assert.deepEqual(layout.tiles.map(t=>t.row),board);
  const cells=new Set();
  for(const p of layout.tiles){assert.equal(Math.abs(p.near.x-p.far.x)+Math.abs(p.near.y-p.far.y),1);assert.deepEqual([...p.values].sort(),values(p.row.tile));for(const xy of [p.near,p.far]){const k=`${xy.x},${xy.y}`;assert.ok(!cells.has(k));cells.add(k);}}
}

test("real domain board fixtures: three topologies, all prefixes and matching open ends",()=>{
  assert.ok(fixture.length>=100);
  for(const example of fixture){const board=readBoard(example.board);for(let size=1;size<=board.length;size++)assertLayout(layoutBoard(board.slice(0,size),example.topology),board.slice(0,size));assert.deepEqual(ports(layoutBoard(board,example.topology)),example.ends);}
});
test("single port has three local geometric choices without adding logical ends",()=>{
  const board=readBoard([{tile:"1:1",parent:null,closed:false}]),layout=layoutBoard(board,"two");
  const list=targets(layout,board,"1:6",[{tile:"1:6",end:"1:1/1"}],"two");
  assert.equal(list.length,3);assert.deepEqual(new Set(list.map(x=>x.bend)),new Set([0,-1,1]));assert.ok(list.every(x=>free(layout,x.placed)&&x.end==="1:1/1"));
  const snap=list[0],point={x:(snap.placed.near.x+snap.placed.far.x)/2,y:(snap.placed.near.y+snap.placed.far.y)/2};assert.equal(nearest(list,point),snap);assert.equal(nearest(list,{x:99,y:99}),null);
  assert.equal(targets(layout,board,"2:6",[{tile:"2:6",end:"1:1/1"}],"two").length,0);
});
test("closed doubles have no logical continuation",()=>{
  const board=readBoard([{tile:"1:1",parent:null,closed:false},{tile:"1:2",parent:"1:1/0",closed:false},{tile:"2:2",parent:"1:2/0",closed:true}]);
  const layout=layoutBoard(board,"all_doubles");assertLayout(layout,board);assert.ok(![...layout.ports.keys()].some(x=>x.startsWith("2:2/")));
});
test("full 28-tile Euler chain stays readable and can be reflowed",()=>{
  const all=[];for(let a=0;a<=6;a++)for(let b=a;b<=6;b++)if(a!==1||b!==1)all.push(`${a}:${b}`);
  const edges=new Set(all),stack=[{value:1,tile:null}],path=[];
  while(stack.length){const top=stack[stack.length-1],tile=[...edges].find(t=>values(t).includes(top.value));if(tile){edges.delete(tile);const [a,b]=values(tile);stack.push({value:a===top.value?b:a,tile});}else{const e=stack.pop();if(e.tile)path.push(e.tile);}}
  const board=readBoard([{tile:"1:1",parent:null,closed:false},...path.reverse().map((tile,i,a)=>({tile,parent:i?`${a[i-1]}/0`:"1:1/1",closed:false}))]);assert.equal(board.length,28);
  const standard=layoutBoard(board,"two"),bent=layoutBoard(board,"two",Object.fromEntries(board.slice(1).map((r,i)=>[r.tile,i%2?1:-1])));assertLayout(standard,board);assertLayout(bent,board);assert.deepEqual(ports(standard),ports(bent));assert.ok(bounds(bent)[2]>0);
});
test("bad or repeated identities are rejected before geometry",()=>{
  assert.throws(()=>readBoard([{tile:"7:7",parent:null,closed:false}]));assert.throws(()=>readBoard([{tile:"1:1",parent:null,closed:false},{tile:"1:1",parent:"1:1/0",closed:false}]));assert.throws(()=>readBoard([{tile:"1:1",parent:null,closed:false},{tile:"1:2",parent:"2:2/0",closed:false}]));
});

test("doubles are transverse on ends and longitudinal on side bends, without overlap",()=>{
  for(const example of fixture){const board=readBoard(example.board),layout=layoutBoard(board,example.topology);assert.ok(layout);
    for(const p of layout.tiles){if(p.flow!==undefined)assert.equal((p.direction-p.flow+4)%4,1);}
    for(let i=0;i<layout.tiles.length;i++)for(let j=i+1;j<layout.tiles.length;j++)for(const a of [layout.tiles[i].near,layout.tiles[i].far])for(const b of [layout.tiles[j].near,layout.tiles[j].far])assert.ok(Math.abs(a.x-b.x)>=1||Math.abs(a.y-b.y)>=1);
    assert.deepEqual(ports(layout),example.ends);
  }
});

test("root side port is centered; end double forms T, side bend forms L",()=>{
  const board=readBoard([{tile:"1:1",parent:null,closed:false}]);
  const l=layoutBoard(board,"central_four");
  const upper=l.ports.get("1:1/2"),lower=l.ports.get("1:1/3");
  assert.deepEqual(upper.anchor,{x:.5,y:0});assert.deepEqual(lower.anchor,{x:.5,y:0});
  const normal=candidate(upper,{tile:"1:2",parent:"1:1/2",closed:false},0);
  assert.deepEqual(normal.near,{x:.5,y:-1});assert.ok(free(l,normal));
  const port={anchor:{x:3,y:0},direction:0,value:2};const row={tile:"2:2",parent:"1:2/0",closed:false};
  const end=candidate(port,row,0),side=candidate(port,row,1);
  assert.equal(end.direction,1);assert.equal(end.flow,0);assert.deepEqual(end.near,{x:4,y:-.5});
  assert.equal(side.direction,1);assert.equal(side.flow,undefined);assert.deepEqual(side.near,{x:3,y:1});assert.deepEqual(side.far,{x:3,y:2});
});
