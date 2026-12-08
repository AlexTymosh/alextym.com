import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const src=resolve(root,"portfolio/sameplace/frontend/src");
const out=mkdtempSync(join(tmpdir(),"sameplace-edition-library-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const host=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES2020","--lib","ES2020,DOM","--module","commonjs","--rootDir",src,"--outDir",out,resolve(src,"room-transport.ts"),resolve(src,"activities/oligarch-ui/edition-library-model.ts")],{stdio:"inherit"});
const local=createRequire(join(out,"entry.cjs"));
const {roomOperation,roomJsonLimit,OLIGARCH_AUTHORING_ENABLED}=local("./room-transport.js");
const {bytes,editDraft,moveItem,packageText,savePayload,saveFingerprint,MAX_PACKAGE_BYTES}=local("./activities/oligarch-ui/edition-library-model.js");

test("Private Alpha blocks all hosted authoring paths by default",()=>{
  assert.equal(OLIGARCH_AUTHORING_ENABLED,false);
  for(const action of ["list","seed","read","validate","save"]){
    const parts=["rooms","friday","oligarch",action];
    for(const method of ["POST","GET","PUT","DELETE"])assert.equal(roomOperation(method,parts),null);
    assert.equal(roomJsonLimit(parts.join("/")),16384);
  }
  for(const action of ["create","intent","command","view","status","template_list","template_create","template_revise","template_read"]){
    const parts=["rooms","friday","activity",action];
    assert.equal(roomOperation("POST",parts),parts.join("/"));
    assert.equal(roomJsonLimit(parts.join("/")),16384);
  }
  assert.equal(roomOperation("POST",["admin","activity_licence"]),"admin/activity_licence");
});

test("explicit test opt-in admits only five exact POST operations",()=>{
  for(const action of ["list","seed","read","validate","save"]){
    const parts=["rooms","friday","oligarch",action];
    assert.equal(roomOperation("POST",parts,true),parts.join("/"));
    for(const method of ["GET","PUT","DELETE"])assert.equal(roomOperation(method,parts,true),null);
    assert.equal(roomOperation("POST",[...parts,"extra"],true),null);
    assert.equal(roomOperation("POST",["rooms","../friday","oligarch",action],true),null);
    assert.equal(roomJsonLimit(parts.join("/"),true),["validate","save"].includes(action)?2*MAX_PACKAGE_BYTES+4096:16384);
  }
  for(const path of [null,"rooms/friday/activity/command","rooms/friday/oligarch/upload","rooms/friday/oligarch/save/extra","rooms/../oligarch/save","session"]){
    assert.equal(roomJsonLimit(path,true),16384);
  }
  for(const name of ["publish","upload","delete","share","launch","constructor"])assert.equal(roomOperation("POST",["rooms","friday","oligarch",name],true),null);
});

test("editing is detached and invalidates the old checksum; reordering is bounded",()=>{
  const draft={economy:{cells:[{id:"start"},{id:"a"},{id:"b"}]},content_hash:"abc"};
  const result=editDraft(draft,copy=>{assert.equal(moveItem(copy.economy.cells,2,-1),true);});
  assert.equal(result.content_hash,undefined);
  assert.equal(draft.content_hash,"abc");
  assert.deepEqual(draft.economy.cells.map(c=>c.id),["start","a","b"]);
  assert.deepEqual(result.economy.cells.map(c=>c.id),["start","b","a"]);
  assert.equal(moveItem(result.economy.cells,0,-1),false);
  assert.equal(moveItem(result.economy.cells,2,1),false);
  assert.equal(moveItem(result.economy.cells,4,-1),false);
  assert.deepEqual(JSON.parse(packageText(result)),result);
  assert.equal(bytes("\u0410"),2);
});

test("save envelopes preserve the exact raw JSON for server duplicate-key validation",()=>{
  const raw='{"x":1,"x":2}',target={library_id:"a".repeat(32),revision:3};
  assert.deepEqual(savePayload(raw,null,"request-00000001"),{package_json:raw,request_id:"request-00000001"});
  assert.deepEqual(savePayload(raw,target,"request-00000001"),{package_json:raw,request_id:"request-00000001",library_id:target.library_id,expected_revision:3});
  assert.equal(saveFingerprint(raw,target),saveFingerprint(raw,{...target}));
  assert.notEqual(saveFingerprint(raw,target),saveFingerprint(raw,null));
  assert.notEqual(saveFingerprint(raw,target),saveFingerprint(raw,{...target,revision:4}));
});
