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
const out=mkdtempSync(join(tmpdir(),"sameplace-gossip-return-"));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/social/gossip-recovery.ts")],{stdio:"inherit"});
const {GossipReentry,gossipMetadata}=createRequire(join(out,"entry.cjs"))("./gossip-recovery.js");
const id=c=>c.repeat(32),meeting=id("a"),token=id("b"),newToken=id("c");
const source=(locationId,connectionId=id("d"),membershipId=id("e"),meetingId=meeting)=>({key:`${meetingId}:${connectionId}:${membershipId}`,meetingId,connectionId,membershipId,locationId});
const inside={source:source("gossip"),raw:{state:"inside",id:token},blocked:false};
const available={source:source("lounge",id("f"),id("1")),raw:{state:"available",id:token},blocked:false};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
  const values=new Map(),calls=[];
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const create=()=>new GossipReentry(storage,"room",(id,proof,signal)=>new Promise((resolve,reject)=>calls.push({id,proof,signal,resolve,reject})));
  return {create,calls,storage};
}
test("fresh transport and matching return grant submit one fenced request",async()=>{
  const f=fixture(),c=f.create();c.observe(inside);c.disconnected();assert.ok(c.observe(available));await flush();
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].id,token);assert.equal(f.calls[0].proof.meeting_id,meeting);assert.equal(f.calls[0].proof.location_id,"lounge");
  assert.ok(c.observe(available));await flush();assert.equal(f.calls.length,1);f.calls[0].resolve({ok:true});await flush();
  assert.ok(c.observe(available));c.observe({...inside,source:source("gossip",id("f"),id("2")),raw:{state:"inside",id:newToken}});assert.equal(f.calls[0].signal.aborted,true);c.dispose();
});
test("reload recovers only from matching persisted hint",async()=>{
  const f=fixture(),c=f.create();c.observe(inside);c.dispose();const next=f.create();assert.ok(next.observe(available));await flush();assert.equal(f.calls.length,1);next.dispose();
});
test("unrelated group, process restart and missing server grant are rejected",async()=>{
  for(const frame of [{...available,raw:{state:"available",id:newToken}},{...available,source:source("lounge",id("f"),id("1"),id("9"))},{...available,raw:null},{...available,source:null}]){
    const f=fixture(),c=f.create();c.observe(inside);c.disconnected();assert.equal(c.observe(frame),false);await flush();assert.equal(f.calls.length,0);c.dispose();
  }
});
test("explicit exit suppression survives stale snapshots and reload",async()=>{
  const f=fixture(),c=f.create();c.observe(inside);c.forget();c.observe(inside);c.dispose();const next=f.create();next.observe(inside);next.disconnected();assert.equal(next.observe(available),false);await flush();assert.equal(f.calls.length,0);next.dispose();
});
test("new membership after explicit exit can be recovered",async()=>{
  const f=fixture(),c=f.create();c.observe(inside);c.forget();c.observe({...inside,raw:{state:"inside",id:newToken}});c.disconnected();assert.ok(c.observe({...available,raw:{state:"available",id:newToken}}));await flush();assert.equal(f.calls[0].id,newToken);c.dispose();
});
test("new invitation or membership cancels an unresolved attempt",async()=>{
  for(const frame of [{...available,blocked:true},{...available,source:source("lounge",id("f"),id("2"))},{...available,raw:null}]){
    const f=fixture(),c=f.create();c.observe(inside);c.disconnected();c.observe(available);await flush();c.observe(frame);assert.equal(f.calls[0].signal.aborted,true);f.calls[0].resolve({});await flush();assert.equal(f.calls.length,1);c.dispose();
  }
});
test("ordinary lounge updates cannot trigger a return",async()=>{
  const f=fixture(),c=f.create();c.observe(inside);assert.equal(c.observe(available),false);await flush();assert.equal(f.calls.length,0);c.dispose();
});
test("metadata validation and blocked storage fail closed",async()=>{
  for(const raw of [null,{}, {id:token,state:"other"},{id:"bad",state:"inside"}])assert.equal(gossipMetadata(raw),null);
  const c=new GossipReentry({getItem(){throw Error("blocked");},setItem(){throw Error("blocked");},removeItem(){throw Error("blocked");}},"room",()=>{throw Error("unexpected");});assert.equal(c.observe(available),false);c.dispose();
});
