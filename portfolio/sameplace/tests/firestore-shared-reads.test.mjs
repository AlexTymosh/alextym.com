import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { after, test } from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const out=mkdtempSync(join(tmpdir(),"sp-firestore-reads-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const host=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ESNext,DOM","--module","commonjs","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/rooms/shared-reads.ts")],{stdio:"inherit"});
const {SharedReads}=createRequire(join(out,"entry.cjs"))("./shared-reads.js");
const tick=()=>new Promise(resolve=>queueMicrotask(resolve));

test("identical in-flight scopes coalesce, completed responses never cached",async()=>{
  const reads=new SharedReads();let calls=0;let finish;
  const load=()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
  const a=reads.get("account:a:room:r:rev:1",load),b=reads.get("account:a:room:r:rev:1",load);
  await tick();assert.equal(calls,1);finish(42);
  assert.deepEqual(await Promise.all([a,b]),[42,42]);
  assert.equal(await reads.get("account:a:room:r:rev:1",async()=>{calls++;return 43;}),43);
  assert.equal(calls,2);
});
test("different account or revision never shares data",async()=>{
  const reads=new SharedReads();
  const results=await Promise.all([reads.get("a:r:1",async()=>"a1"),reads.get("b:r:1",async()=>"b1"),reads.get("a:r:2",async()=>"a2")]);
  assert.deepEqual(results,["a1","b1","a2"]);
});
test("one cancellation leaves another subscriber live",async()=>{
  const reads=new SharedReads(),a=new AbortController(),b=new AbortController();let inner,finish;
  const load=signal=>{inner=signal;return new Promise(resolve=>{finish=resolve;});};
  const one=reads.get("scope",load,a.signal),two=reads.get("scope",load,b.signal);
  const rejection=assert.rejects(one,{name:"AbortError"});await tick();a.abort();await rejection;
  assert.equal(inner.aborted,false);finish("safe");assert.equal(await two,"safe");
});
test("all cancellations abandon the underlying request; replacement is fresh",async()=>{
  const reads=new SharedReads(),abort=new AbortController();let inner;
  const first=reads.get("scope",signal=>{inner=signal;return new Promise((_resolve,reject)=>signal.addEventListener("abort",()=>reject(new Error("cancelled")),{once:true}));},abort.signal);
  const rejection=assert.rejects(first,{name:"AbortError"});await tick();abort.abort();await rejection;await tick();
  assert.equal(inner.aborted,true);assert.equal(await reads.get("scope",async()=>"new"),"new");
});
test("same-flush effect replacement reuses active request without receiving cancelled result",async()=>{
  const reads=new SharedReads(),abort=new AbortController();let calls=0,finish;
  const load=()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
  const first=reads.get("scope",load,abort.signal);const rejection=assert.rejects(first,{name:"AbortError"});
  await tick();abort.abort();const next=reads.get("scope",load);await rejection;await tick();
  assert.equal(calls,1);finish("fresh");assert.equal(await next,"fresh");
});
test("failures and already aborted subscribers do not poison future requests",async()=>{
  const reads=new SharedReads(),abort=new AbortController();abort.abort();
  await assert.rejects(reads.get("scope",async()=>{throw Error("must not start");},abort.signal),{name:"AbortError"});
  await assert.rejects(reads.get("scope",async()=>{throw Error("failed");}),/failed/);
  assert.equal(await reads.get("scope",async()=>123),123);
});
