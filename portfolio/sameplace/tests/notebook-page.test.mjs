import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc");
const out=mkdtempSync(join(tmpdir(),"sameplace-notebook-page-"));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/activities/notebook-page.ts")],{stdio:"inherit"});
const {parseNotebookPage}=createRequire(join(out,"entry.cjs"))("./notebook-page.js");
const row={step:1,kind:"manual",field:"vist",seat:1,against:2,delta:3,balance:3,reason:"Correction"};
const page={exact:true,offset:0,total:1,next_offset:null,rows:[row]};
const envelope={activity_id:"game",revision:4,role:"player",viewer_seat_id:"seat_1",controller_generation:1,view:{notebook_page:page}};
const parse=(data,offset=0)=>parseNotebookPage(data,"game",4,offset,"seat_1",1);
test("notebook page validates scope, revision and controller generation",()=>{
  assert.deepEqual(parse(envelope),page);
  for(const patch of [{activity_id:"other"},{revision:5},{role:"spectator"},{viewer_seat_id:"seat_2"},{controller_generation:2}])assert.equal(parse({...envelope,...patch}),null);
});
test("malformed rows, bounds and pagination fail closed",()=>{
  for(const patch of [{rows:[{...row,against:1}]},{rows:[{...row,balance:-1}]},{total:2},{next_offset:0},{offset:1},{rows:Array(21).fill(row)},{exact:false}]){
    assert.equal(parse({...envelope,view:{notebook_page:{...page,...patch}}}),null);
  }
  const long={exact:true,offset:20,total:23,next_offset:null,rows:Array(3).fill(row)};
  assert.deepEqual(parse({...envelope,view:{notebook_page:long}},20),long);
});
test("legacy incomplete data is explicitly distinguished from empty exact history",()=>{
  for(const exact of [true,false]){
    const empty={exact,offset:0,total:0,next_offset:null,rows:[]};
    assert.deepEqual(parse({...envelope,view:{notebook_page:empty}}),empty);
  }
});
