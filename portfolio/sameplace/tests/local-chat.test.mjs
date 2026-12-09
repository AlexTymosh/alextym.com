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
const out=mkdtempSync(join(tmpdir(),"sameplace-local-chat-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const src=resolve(root,"portfolio/sameplace/frontend/src");
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,resolve(src,"social/local-chat.ts"),resolve(src,"room-transport.ts")],{stdio:"inherit"});
const compiled=createRequire(join(out,"entry.cjs"));
const {localChatScope,localChatProof,localChatPage}=compiled("./social/local-chat.js");
const {roomOperation}=compiled("./room-transport.js");
const id=c=>c.repeat(32),meeting=id("a"),connection=id("b"),membership=id("c"),child=id("d");
const snapshot=(loc="lounge",token=membership,seq=1,rev=0)=>({meeting_id:meeting,sequence:seq,media_scope:{protocol:2,revision:seq,location_id:loc,peers:[]},local_chat:{location_id:loc,membership_id:token,connection_id:connection,revision:rev},activity_runtime:{connection_id:connection}});
const message={id:id("e"),sender:id("f"),nickname:"Guest",text:"<b>plain</b>",created_at_ms:42};
test("local chat scope is derived from authoritative media scope and live connection",()=>{
  const s=localChatScope(snapshot(child));assert.equal(s.locationId,child);assert.deepEqual(localChatProof(s),{meeting_id:meeting,connection_id:connection,membership_id:membership});
  assert.ok(localChatScope({...snapshot(),activity_runtime:undefined}));
});
test("missing or invalid metadata never permits local chat",()=>{
  for(const s of [null,{...snapshot(),local_chat:null},{...snapshot(),sequence:2},{...snapshot(),local_chat:{...snapshot().local_chat,location_id:"gossip"}},{...snapshot(),activity_runtime:{connection_id:id("1")}},{...snapshot(),local_chat:{...snapshot().local_chat,revision:-1}}])assert.equal(localChatScope(s),null);
});
test("A-B-A and reconnect remount local chat; normal revisions do not",()=>{
  const a=localChatScope(snapshot());assert.equal(a.key,localChatScope(snapshot("lounge",membership,2,4)).key);
  assert.notEqual(a.key,localChatScope(snapshot(child,id("2"))).key);assert.notEqual(a.key,localChatScope(snapshot("lounge",id("3"))).key);
  const s=snapshot();s.local_chat.connection_id=id("1");s.activity_runtime.connection_id=id("1");assert.notEqual(a.key,localChatScope(s).key);
});
test("late responses from revoked membership and old revisions are rejected",()=>{
  const scope=localChatScope(snapshot("lounge",membership,3,2));
  assert.equal(localChatPage({membership_id:id("2"),revision:3,messages:[message]},scope),null);
  assert.equal(localChatPage({membership_id:membership,revision:1,messages:[message]},scope),null);
  assert.equal(localChatPage({membership_id:membership,revision:2,messages:[message]},scope).messages[0].text,"<b>plain</b>");
});
test("malformed, oversized and duplicate pages are rejected",()=>{
  const scope=localChatScope(snapshot());const page=messages=>({membership_id:membership,revision:0,messages});
  for(const messages of [null,[null],[{...message,sender:"uid"}],[{...message,created_at_ms:1e20}],[message,message],Array(41).fill(message)])assert.equal(localChatPage(page(messages),scope),null);
});
test("BFF allows exactly the three authenticated POST operations",()=>{
  for(const action of ["local_page","local_send","local_hide"]){const parts=["rooms","friday","chat",action];assert.equal(roomOperation("POST",parts),parts.join("/"));assert.equal(roomOperation("GET",parts),null);assert.equal(roomOperation("POST",[...parts,"extra"]),null);}
  assert.equal(roomOperation("POST",["rooms","../bad","chat","local_send"]),null);
});
