import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
test("SP06 activity transport allows exact paths only",()=>{
  const out=mkdtempSync(join(tmpdir(),"sameplace-activity-transport-"));
  try{
    const compiler=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc");
    execFileSync(process.execPath,[compiler,"--strict","--target","ES2020","--module","commonjs","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/room-transport.ts")]);
    const {roomOperation}=createRequire(join(out,"entry.cjs"))("./room-transport.js");
    for(const action of ["create","intent","command","view","list","lobby","catalogue","status","result","presentations","template_list","template_create","template_revise","template_read"]){
      const parts=["rooms","friday","activity",action];
      assert.equal(roomOperation("POST",parts),parts.join("/"));
      assert.equal(roomOperation("GET",parts),null);
      assert.equal(roomOperation("POST",[...parts,"unexpected"]),null);
    }
    assert.equal(roomOperation("POST",["activity","unfinished"]),"activity/unfinished");
    for(const action of ["captains_match","captains_stop"]){
      const parts=["admin",action];
      assert.equal(roomOperation("POST",parts),parts.join("/"));
      assert.equal(roomOperation("GET",parts),null);
      assert.equal(roomOperation("POST",[...parts,"extra"]),null);
      assert.equal(roomOperation("POST",["rooms","friday","activity",action]),null);
    }
    assert.equal(roomOperation("GET",["activity","unfinished"]),null);
    assert.equal(roomOperation("POST",["activity","unfinished","extra"]),null);
    assert.equal(roomOperation("POST",["activity","discard"]),null);
    assert.equal(roomOperation("POST",["rooms","../other","activity","view"]),null);
    assert.equal(roomOperation("POST",["rooms","friday","activity","arbitrary"]),null);
  } finally {rmSync(out,{recursive:true,force:true});}
});
