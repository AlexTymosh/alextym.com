import assert from "node:assert/strict";
import {test,after} from "node:test";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc");
const out=mkdtempSync(join(tmpdir(),"sameplace-transition-"));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/social/transition-proof.ts")],{stdio:"inherit"});
const {transitionProof,isTransitionAction}=createRequire(join(out,"entry.cjs"))("./social/transition-proof.js");
const id=c=>c.repeat(32),request=id("a"),meeting=id("b"),connection=id("c"),membership=id("d");
const snapshot=(location="lounge",token=membership,sequence=1)=>({meeting_id:meeting,sequence,media_scope:{protocol:2,revision:sequence,location_id:location,peers:[]},local_chat:{location_id:location,membership_id:token,connection_id:connection,revision:0},activity_runtime:{connection_id:connection}});
test("proof is bound to the authoritative scope, connection and request",()=>{
  assert.deepEqual(transitionProof(snapshot(),request),{request_id:request,meeting_id:meeting,connection_id:connection,membership_id:membership,location_id:"lounge"});
});
test("ordinary snapshots do not change retry identity",()=>{
  assert.deepEqual(transitionProof(snapshot("lounge",membership,2),request),transitionProof(snapshot(),request));
});
test("A-B-A rotates the membership fence",()=>{
  assert.notDeepEqual(transitionProof(snapshot("gossip",id("e")),request),transitionProof(snapshot(),request));
  assert.notDeepEqual(transitionProof(snapshot("lounge",id("f")),request),transitionProof(snapshot(),request));
});
test("missing and inconsistent authorization fail closed",()=>{
  for(const s of [null,{...snapshot(),local_chat:null},{...snapshot(),sequence:2},{...snapshot(),activity_runtime:{connection_id:id("e")}},{...snapshot(),local_chat:{...snapshot().local_chat,location_id:"gossip"}}])assert.equal(transitionProof(s,request),null);
  assert.equal(transitionProof(snapshot(),"bad"),null);
});
test("game configuration and rematch do not acquire transition receipts",()=>{
  for(const action of ["invite","join","answer","leave","close","retire_drafts","finish_leave","finish_exit","propose","cancel","move"])assert.ok(isTransitionAction(action));
  for(const action of ["setup","again","restart","seat_swap_vote","watch",null])assert.equal(isTransitionAction(action),false);
});
