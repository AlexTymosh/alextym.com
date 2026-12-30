import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const host=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc");
const out=mkdtempSync(join(tmpdir(),"sameplace-music-http-"));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/room-transport.ts")],{stdio:"inherit"});
const {roomOperation,roomJsonLimit}=createRequire(join(out,"entry.cjs"))("./room-transport.js");
const parts=(op)=>["rooms","friday","decor",op];

test("shared music BFF exposes exactly the two POST routes",()=>{
 for(const op of ["local_music_v2_page","local_music_v2"]){
  assert.equal(roomOperation("POST",parts(op)),parts(op).join("/"));
  assert.equal(roomOperation("GET",parts(op)),null);
  assert.equal(roomOperation("PUT",parts(op)),null);
  assert.equal(roomOperation("POST",["rooms","../bad","decor",op]),null);
  assert.equal(roomOperation("POST",[...parts(op),"extra"]),null);
 }
 for(const op of ["music_catalogue","local_music_v3","local_music_v2_admin"]){assert.equal(roomOperation("POST",parts(op)),null);}
});
test("only exact shared write endpoint receives a 36 KiB body allowance",()=>{
 assert.equal(roomJsonLimit(parts("local_music_v2").join("/")),36*1024);
 for(const op of ["local_music_v2_page","local_music","local_music_page","music","publish"]){assert.equal(roomJsonLimit(parts(op).join("/")),16384);}
 assert.equal(roomJsonLimit("rooms/../bad/decor/local_music_v2"),16384);
 assert.equal(roomJsonLimit("rooms/friday/decor/local_music_v2/extra"),16384);
 assert.equal(roomJsonLimit(null),16384);
 assert.equal(roomJsonLimit("rooms/friday/oligarch/save",true),2*128*1024+4096);
 assert.equal(roomJsonLimit("rooms/friday/oligarch/save",false),16384);
});
