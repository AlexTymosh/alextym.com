import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const src=resolve(root,"portfolio/sameplace/frontend/src");
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const out=mkdtempSync(join(tmpdir(),"sameplace-captains-view-"));
let parse;
try{
  execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc"),"--strict","--target","ES2020","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"activities/battle-of-captains-ui/projection.ts")]);
  parse=createRequire(import.meta.url)(join(out,"activities/battle-of-captains-ui/projection.js")).parseCaptainsProjection;
}finally{rmSync(out,{recursive:true,force:true});}
const board=()=>({tick:1,remaining_ticks:3599,paused:false,finished:false,map_revision:0,width:4,height:4,owners:[0,0,-2,-1,...Array(12).fill(-1)],protected:[0,1],boats:[{seat:0,bot:null,status:"alive",position:[128,128],heading:0,area:2,path:[3],anchor:1,suspended:false,remaining_lives:null,protected_ticks:0,respawn_ticks:0,boost_ticks:0,cooldown_ticks:0,kills:0,deaths:0}]});
const summary=()=>({tick:1,remaining_ticks:3599,areas:[2],boats:[{seat:0,status:"alive",kills:0}]});
test("valid board and summary remain distinct",()=>{
  const b=board(),s=summary();assert.deepEqual(parse(b),{kind:"board",board:b});assert.deepEqual(parse(s),{kind:"summary",summary:s});
});
for(const [name,edit] of Object.entries({
  width:b=>b.width=129,ownerCount:b=>b.owners.pop(),ownerIndex:b=>b.owners[0]=8,protectedLand:b=>b.protected.push(2),
  duplicateProtected:b=>b.protected.push(0),area:b=>b.boats[0].area=3,position:b=>b.boats[0].position=[1024,0],
  heading:b=>b.boats[0].heading=16,duplicatePath:b=>b.boats[0].path=[3,3],anchor:b=>b.boats[0].anchor=-1,
  badStatus:b=>b.boats[0].status="unknown",extra:b=>b.boats[0].uid="private",badSeat:b=>b.boats[0].seat=1,
  deadPosition:b=>b.boats[0].status="eliminated",lives:b=>b.boats[0].remaining_lives=11,
}))test(`reject ${name}`,()=>{const b=board();edit(b);assert.equal(parse(b),null);});
test("respawning boat has no position",()=>{const b=board();b.boats[0].status="respawning";b.boats[0].position=null;assert.ok(parse(b));});
test("summary cannot include board fields or private identities",()=>{const s=summary();s.boats[0].position=[0,0];assert.equal(parse(s),null);assert.equal(parse({...summary(),owners:[0]}),null);});

test("compact ownership vectors decode to the original logical board",()=>{
  const b=board();
  for(const owners of ["r1:2:2,0:1,1:13","d1:2201111111111111"]){
    assert.deepEqual(parse({...b,owners}),{kind:"board",board:b});
  }
});
test("compact board with all eight ownership values decodes exactly",()=>{
  const b=board();const owners=[-2,-1,0,1,2,3,4,5,6,7,...Array(6).fill(-1)];
  b.owners=owners;b.protected=[];
  b.boats=Array.from({length:8},(_,seat)=>({...board().boats[0],seat,area:1,path:[],anchor:null}));
  assert.deepEqual(parse({...b,owners:"d1:0123456789111111"}),{kind:"board",board:b});
});
for(const value of ["r2:2:2,0:1,1:13","r1:","r1:1:99999","r1:1:15","r1:1:17","r1:1:0","r1:1:016","r1:1:16\n","r1:2:2,0:1,1:13,","r1:9:16","d1:0123456789","d1:220111111111111x","d1:2201111111111119","r1:1:16"]){
  test(`reject invalid compact ownership ${JSON.stringify(value)}`,()=>assert.equal(parse({...board(),owners:value}),null));
}
