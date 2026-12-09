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
const out=mkdtempSync(join(tmpdir(),"sameplace-reentry-"));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/social/activity-reentry.ts")],{stdio:"inherit"});
const {ActivityReentry,reentryDelay,dominoRecoveryVisible,pendingExit,rememberExit}=createRequire(join(out,"entry.cjs"))("./activity-reentry.js");
function observe(controller,value){
  const locationId=value.child?.state==="joined"?value.child.id:"lounge",connectionId=value.connection;
  controller.observe({...value,source:{key:`${connectionId}:${locationId}`,meetingId:"fixture",connectionId,membershipId:`${connectionId}:${locationId}`,locationId}});
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
  const pending=[],timers=[];let failed=0;
  const controller=new ActivityReentry((id,connection,signal,existingOnly)=>new Promise((resolve,reject)=>pending.push({id,connection,signal,existingOnly,resolve,reject})),()=>failed++,(run,delay)=>{const t={run,delay,cancelled:false};timers.push(t);return()=>{t.cancelled=true;};});
  const joined=()=>observe(controller,{connection:"one",child:{id:"table",state:"joined"}});
  const reconnect=async(connection="two")=>{controller.disconnected();observe(controller,{connection,child:null});await flush();};
  const fire=async delay=>{const timer=timers.find(t=>!t.cancelled&&t.delay===delay);assert.ok(timer,`timer ${delay}`);timer.cancelled=true;timer.run();await flush();};
  return {controller,pending,joined,reconnect,fire,failed:()=>failed};
}
test("temporary admission conflicts retry and stop on authoritative joined snapshot",async()=>{
  const f=fixture();f.joined();await f.reconnect();assert.equal(f.pending.length,1);
  f.pending[0].reject({status:409,code:"RETRY_REALTIME"});await flush();await f.fire(1500);
  assert.equal(f.pending.length,2);f.pending[1].resolve({});await flush();
  observe(f.controller,{connection:"two",child:{id:"table",state:"joined"}});
  assert.equal(f.failed(),0);f.controller.dispose();
});
test("ACL failure and new invitation never trigger automatic admission",async()=>{
  const f=fixture();f.joined();await f.reconnect();f.pending[0].reject({status:404});await flush();assert.equal(f.failed(),1);
  observe(f.controller,{connection:"two",child:null});await flush();assert.equal(f.pending.length,1);
  f.joined();f.controller.disconnected();observe(f.controller,{connection:"three",child:{id:"other",state:"invited"}});
  await flush();assert.equal(f.pending.length,1);f.controller.dispose();
});
test("explicit leave fences old responses and delayed joined snapshot",async()=>{
  const f=fixture();f.joined();await f.reconnect();f.controller.leaveIntent();assert.equal(f.pending[0].signal.aborted,true);
  f.pending[0].reject({status:503});await flush();assert.equal(f.failed(),0);
  f.joined();await f.reconnect("three");assert.equal(f.pending.length,1);
  f.joined();await f.reconnect();assert.equal(f.pending.length,2);f.controller.dispose();
  assert.equal(f.pending[1].signal.aborted,true);f.pending[1].resolve({});await flush();assert.equal(f.failed(),0);
});
test("hung requests time out, four attempts maximum, server cooldown respected",async()=>{
  const f=fixture();f.joined();await f.reconnect();
  for(const delay of [1500,3000,6000]){await f.fire(10000);await f.fire(delay);}
  await f.fire(10000);assert.equal(f.pending.length,4);assert.equal(f.failed(),1);
  assert.equal(reentryDelay({status:429,retryAfterSeconds:12},1),12000);
  assert.equal(reentryDelay({status:429,retryAfterSeconds:60},1),null);
  assert.equal(reentryDelay({status:409,code:"ACTIVITY_SLOT_OCCUPIED"},1),null);f.controller.dispose();
});
test("new authenticated connection cancels old request without losing target",async()=>{
  const f=fixture();f.joined();await f.reconnect();await f.reconnect("three");assert.equal(f.pending[0].signal.aborted,true);
  f.pending[0].reject({status:404});await flush();assert.equal(f.failed(),0);assert.equal(f.pending[1].connection,"three");f.controller.dispose();
});
test("final successful HTTP response still waits for authoritative snapshot",async()=>{
  const f=fixture();f.joined();await f.reconnect();
  for(const delay of [1500,3000,6000]){f.pending.at(-1).reject({status:503});await flush();await f.fire(delay);}
  f.pending.at(-1).resolve({});await flush();assert.equal(f.failed(),0);
  observe(f.controller,{connection:"two",child:{id:"table",state:"joined"}});assert.equal(f.failed(),0);f.controller.dispose();
});

test("automatic preparation recovery is existing-only for every module",async()=>{
  for(const module_id of ["preferans","domino","oligarch","future_module"]){
    const f=fixture();observe(f.controller,{connection:"one",child:{id:"table",state:"joined",module:{module_id},activity_id:null}});await f.reconnect();
    assert.equal(f.pending[0].existingOnly,true,module_id);f.controller.dispose();
    const g=fixture();observe(g.controller,{connection:"one",child:{id:"table",state:"joined",module:{module_id},activity_id:"party"}});await g.reconnect();
    assert.equal(g.pending[0].existingOnly,false,module_id);g.controller.dispose();
  }
});
test("online pause and ordinary projection gaps never hide exit",()=>{
  assert.equal(dominoRecoveryVisible(true,"online",false,true,false,false),false);
  assert.equal(dominoRecoveryVisible(true,"online",true,true,false,false),false);
  assert.equal(dominoRecoveryVisible(true,"online",true,false,false,false),true);
  assert.equal(dominoRecoveryVisible(true,"degraded",true,false,false,false),true);
  assert.equal(dominoRecoveryVisible(true,"degraded",true,false,true,false),false);
});
test("explicit exit survives delayed joined snapshot, and storage refusal is safe",async()=>{
  const f=fixture();f.joined();f.controller.leaveIntent("table");assert.equal(f.controller.isLeaving("table"),true);
  f.joined();await f.reconnect();assert.equal(f.pending.length,0);f.controller.dispose();
  const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  rememberExit(storage,"room","table");assert.equal(pendingExit(storage,"room"),"table");rememberExit(storage,"room",null);assert.equal(pendingExit(storage,"room"),null);
  assert.doesNotThrow(()=>rememberExit({setItem(){throw Error("blocked");}},"room","table"));
});
