import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities/oligarch-ui/board-model.ts");
const out=mkdtempSync(join(tmpdir(),"sameplace-oligarch-board-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES2020","--module","commonjs","--outDir",out,source],{stdio:"inherit"});
const {readBoard,perimeter,canSendBasic}=createRequire(join(out,"entry.cjs"))("./board-model.js");
const fixtures=JSON.parse(readFileSync(new URL("./oligarch-board.fixture.json",import.meta.url),"utf8"));

test("actual Python projections decode: 40, 42 and 80 cells",()=>{
  for(const [i,raw] of fixtures.entries()){
    const board=readBoard(raw);
    assert.ok(board);
    assert.equal(board.cells.length,[40,42,80][i]);
    assert.equal(board.cells[0].kind,"start");
    assert.equal(board.players[0].position,board.cells.length-1);
    assert.equal(board.cells.find(c=>c.asset?.owner==="bob").asset.cell,raw.assets.find(a=>a.owner==="bob").cell);
    assert.equal(board.cells.find(c=>c.kind==="utility").rents[0],400);
    assert.equal(board.cells.filter(c=>c.asset!==null).length,raw.assets.length);
  }
});
test("all 73 allowed board sizes fit without overlap or hidden cells",()=>{
  const epsilon=1e-8;
  for(let count=8;count<=80;count++){
    const layout=perimeter(count);assert.equal(layout.length,count);
    let area=0;
    for(const [i,r] of layout.entries()){
      assert.ok(r.x>=-epsilon&&r.y>=-epsilon&&r.x+r.width<=100+epsilon&&r.y+r.height<=100+epsilon);
      assert.ok(r.width>0&&r.height>0);
      assert.ok(r.x+r.width<=12+epsilon||r.x>=88-epsilon||r.y+r.height<=12+epsilon||r.y>=88-epsilon);
      area+=r.width*r.height;
      for(const s of layout.slice(i+1)){
        const overlapX=Math.min(r.x+r.width,s.x+s.width)-Math.max(r.x,s.x);
        const overlapY=Math.min(r.y+r.height,s.y+s.height)-Math.max(r.y,s.y);
        assert.ok(overlapX<=epsilon||overlapY<=epsilon,`${count}: overlapping cells`);
      }
    }
    assert.ok(Math.abs(area-(10000-76*76))<epsilon);
    assert.deepEqual(layout[0],{x:88,y:88,width:12,height:12});
  }
});
test("unknown, corrupt and stale layout fields fail closed",()=>{
  const variants=[
    v=>delete v.board_layout,
    v=>v.board_layout.version=2,
    v=>v.board_layout.cells[1][1]=999,
    v=>v.board_layout.cells[3][1]=v.board_layout.cells[1][1],
    v=>v.board_layout.cells[1][0]=99,
    v=>v.board_layout.cells[1][4]=-1,
    v=>v.board_layout.cells[1][7]=[1,2],
    v=>v.players[0].position=80,
    v=>v.players[1].seat=v.players[0].seat,
    v=>v.assets[0].owner="not_a_seat",
    v=>v.assets[0].level=6,
    v=>v.retired=["unknown"],
    v=>v.edition.digest="untrusted",
  ];
  for(const change of variants){const data=structuredClone(fixtures[0]);change(data);assert.equal(readBoard(data),null);}
  for(const n of [0,7,81,9.5,NaN])assert.deepEqual(perimeter(n),[]);
});
test("simple actions require server permission, fresh running player view",()=>{
  assert.equal(canSendBasic("roll",["roll"],true,true,true),true);
  for(const flags of [[false,true,true],[true,false,true],[true,true,false]])assert.equal(canSendBasic("roll",["roll"],...flags),false);
  assert.equal(canSendBasic("roll",[],true,true,true),false);
  assert.equal(canSendBasic("declare_bankruptcy",["declare_bankruptcy"],true,true,true),false);
  assert.equal(canSendBasic("trade_propose",["trade_propose"],true,true,true),false);
});
