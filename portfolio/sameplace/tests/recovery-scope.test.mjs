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
const out=mkdtempSync(join(tmpdir(),"sameplace-recovery-scope-"));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/social/activity-reentry.ts")],{stdio:"inherit"});
const {ActivityReentry,rememberExit,pendingExit,matchesExit}=createRequire(join(out,"entry.cjs"))("./activity-reentry.js");
const id=c=>c.repeat(32),childId=id("a"),meetingId=id("b"),connectionId=id("c"),membershipId=id("d");
const source=(locationId="lounge",token=membershipId,link=connectionId,meeting=meetingId)=>({key:`${meeting}:${link}:${token}`,meetingId:meeting,connectionId:link,membershipId:token,locationId});
const child={id:childId,state:"joined",activity_id:id("e")};
const flush=()=>new Promise(r=>setImmediate(r));
function fixture(){const calls=[],timers=[];let failed=0;
 const c=new ActivityReentry((target,connection,signal,existingOnly,transition)=>new Promise((resolve,reject)=>calls.push({target,connection,signal,existingOnly,transition,resolve,reject})),()=>failed++,(run,delay)=>{const t={run,delay,off:false};timers.push(t);return()=>{t.off=true;};});
 const observe=(s,room=null)=>c.observe({connection:s?.connectionId??connectionId,source:s,child:room});
 const reconnect=async()=>{c.restoreHint(childId,false);observe(source());await flush();};
 const fire=async delay=>{const t=timers.find(t=>!t.off&&t.delay===delay);assert.ok(t);t.off=true;t.run();await flush();};
 return {c,calls,observe,reconnect,fire,failed:()=>failed};}
test("recovery retries exact proof and request ID until the server confirms membership",async()=>{
 const f=fixture();await f.reconnect();assert.equal(f.calls.length,1);const first=f.calls[0];assert.equal(first.transition.location_id,"lounge");assert.equal(first.transition.membership_id,membershipId);assert.equal(first.transition.connection_id,connectionId);assert.match(first.transition.request_id,/^[A-Za-z0-9_-]{16,64}$/);
 first.reject({status:503});await flush();await f.fire(1500);assert.deepEqual(f.calls[1].transition,first.transition);f.calls[1].resolve({});await flush();f.observe(source(childId,id("f")),child);assert.equal(f.failed(),0);f.c.dispose();
});
test("recovery cannot override a private conversation, legacy table or invalid source",async()=>{
 for(const s of [source("gossip"),source("table"),null]){const f=fixture();f.c.restoreHint(childId,false);f.observe(s);await flush();assert.equal(f.calls.length,0);assert.equal(f.failed(),1);f.c.dispose();}
});
test("A-B-A membership change aborts pending recovery instead of rebasing it",async()=>{
 const f=fixture();await f.reconnect();f.observe(source("lounge",id("f")));await flush();assert.equal(f.calls[0].signal.aborted,true);assert.equal(f.calls.length,1);assert.equal(f.failed(),1);f.c.dispose();
});
test("a new transport uses a fresh request and source proof",async()=>{
 const f=fixture();await f.reconnect();f.c.disconnected();f.observe(source("lounge",id("f"),id("1")));await flush();assert.equal(f.calls.length,2);assert.equal(f.calls[0].signal.aborted,true);assert.notEqual(f.calls[1].transition.request_id,f.calls[0].transition.request_id);assert.equal(f.calls[1].transition.connection_id,id("1"));f.c.dispose();
});
test("an addressed invitation or a newly joined child supersedes a recovery target",async()=>{
 for(const target of [{id:id("f"),state:"invited"},{id:id("f"),state:"joined",activity_id:null}]){const f=fixture();await f.reconnect();f.observe(source(target.state==="joined"?target.id:"lounge",id("1")),target);await flush();assert.equal(f.calls[0].signal.aborted,true);assert.equal(f.calls.length,1);f.c.dispose();}
});
test("unconfirmed child snapshot cannot arm automatic recovery",async()=>{
 const f=fixture();f.observe(source(),child);f.c.disconnected();f.observe(source());await flush();assert.equal(f.calls.length,0);f.c.dispose();
});
test("voluntary exit aborts pending admission and does not retry from old hint",async()=>{
 const f=fixture();await f.reconnect();f.c.leaveIntent(childId);assert.equal(f.calls[0].signal.aborted,true);f.c.disconnected();f.observe(source());await flush();assert.equal(f.calls.length,1);f.c.dispose();
});
test("queued exit is bound to exact membership, not just child identity or transport",()=>{
 const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 const original=source(childId);rememberExit(storage,"exit",childId,original);assert.equal(pendingExit(storage,"exit"),childId);assert.ok(matchesExit(storage,"exit",childId,original));assert.ok(matchesExit(storage,"exit",childId,source(childId,membershipId,id("1"))));assert.ok(!matchesExit(storage,"exit",childId,source(childId,id("f"))));assert.ok(!matchesExit(storage,"exit",childId,source(childId,membershipId,connectionId,id("1"))));assert.ok(!matchesExit(storage,"exit",childId,null));rememberExit(storage,"exit",childId);assert.equal(pendingExit(storage,"exit"),childId);assert.ok(!matchesExit(storage,"exit",childId,original));rememberExit(storage,"exit",null);assert.equal(pendingExit(storage,"exit"),null);
});
