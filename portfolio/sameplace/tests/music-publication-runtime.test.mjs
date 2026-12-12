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
const out=mkdtempSync(join(tmpdir(),"sameplace-auto-publication-"));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/music/publication-runtime.ts")],{stdio:"inherit"});
const {publicationTarget,AutomaticPublication}=createRequire(join(out,"entry.cjs"))("./publication-runtime.js");
const id=n=>n.toString(16).padStart(32,"0"),stamp="b".repeat(64);
const context=(m=103)=>({slug:"friday",scope:{meetingId:id(101),connectionId:id(102),membershipId:id(m),locationId:"lounge"},hint:{protocol:1,catalogue_version:stamp},self:id(104),media:{meeting_id:id(101),joined:true,occupied:false,track_layout_max:2}});
const target=(m=103)=>publicationTarget(context(m));
const track=(n,title="Track")=>({id:id(n),title,artist:"",durationMs:1000,handle:{private:"never sent"}});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const wait=async(predicate)=>{const deadline=Date.now()+2000;while(!predicate()){if(Date.now()>deadline)throw Error("Timed out");await new Promise(r=>setTimeout(r,1));}};
function fixture(t,{allowed=true,eligible=true}={}){
 let serial=200,record={revision:1,publicationConsent:allowed,tracks:[track(1),track(2)],playlists:[{id:id(3),title:"Cassette",trackIds:[id(1),id(2),id(1)]}]};
 const calls=[],statuses=[],probes=[],states=new Map();let available=new Set([id(1)]),hook=async()=>undefined;
 const state=scope=>{if(!states.has(scope.key))states.set(scope.key,{consent:null,generation:null,stage:null,tracks:[],playlists:[]});return states.get(scope.key);};
 const send=async(scope,read,body,signal)=>{
  calls.push({key:scope.key,read,body});assert.equal(body.membership_id,scope.proof.membership_id);assert.ok(!JSON.stringify(body).includes("never sent"));
  const s=state(scope);const overridden=await hook(scope,body,signal,s);if(overridden!==undefined)return overridden;
  if(body.op==="view")return {membership_id:scope.proof.membership_id,can_publish:eligible,consent:s.consent,catalogue_version:stamp,publishers:s.generation?[{publisher_id:scope.publisherId,generation:s.generation,track_count:s.tracks.length,playlist_count:s.playlists.length}]:[]};
  assert.ok(!read);if(body.op==="consent"){if(body.expected!==(s.consent?.generation??null))throw Object.assign(Error("stale"),{code:"MUSIC_CONSENT_STALE"});s.consent={generation:id(++serial),allowed:body.allowed};if(!body.allowed){s.stage=null;s.generation=null;s.tracks=[];s.playlists=[];}return {generation:s.consent.generation};}
  assert.equal(body.consent_generation,s.consent.generation);assert.equal(s.consent.allowed,true);
  if(body.op==="begin"){assert.equal(body.expected,s.generation);assert.equal(s.stage,null);s.stage={generation:id(++serial),tracks:[],playlists:[],index:0};return {generation:s.stage.generation};}
  assert.equal(body.generation,s.stage.generation);
  if(body.op==="append"){assert.equal(body.index,s.stage.index);s.stage[body.kind].push(...body.items);return {next_index:++s.stage.index};}
  if(body.op==="abort"){s.stage=null;return {ok:true};}
  if(body.op==="commit"){s.generation=s.stage.generation;s.tracks=s.stage.tracks;s.playlists=s.stage.playlists;s.stage=null;return {generation:s.generation};}
  throw Error("Unexpected operation");
 };
 const runtime=new AutomaticPublication(async()=>record,async tr=>{probes.push(tr.id);return available.has(tr.id);},send,()=>id(++serial),status=>statuses.push(status));t.after(()=>runtime.close());
 return {runtime,calls,statuses,probes,state,hook:fn=>{hook=fn;},setRecord:patch=>{record={...record,...patch,revision:record.revision+1};},availability:set=>{available=set;},ops:()=>calls.map(x=>x.body.op),last:()=>statuses.at(-1)};
}

test("publication discovery requires exact hint, active layout and authoritative local proof",()=>{
 assert.ok(target());for(const patch of [{hint:null},{hint:{protocol:2,catalogue_version:stamp}},{hint:{protocol:1,catalogue_version:stamp,extra:true}},{media:{...context().media,occupied:true}},{media:{...context().media,joined:false}},{media:{...context().media,track_layout_max:1}},{self:"wrong"},{slug:"../bad"},{scope:null}])assert.equal(publicationTarget({...context(),...patch}),null);
 assert.notEqual(target().key,target(105).key);assert.deepEqual(target().proof,{meeting_id:id(101),connection_id:id(102),membership_id:id(103)});
});
test("no consent never sends file probes or publication writes",async t=>{const f=fixture(t,{allowed:false});f.runtime.observe(target());await wait(()=>f.last()==="off");assert.deepEqual(f.ops(),["view"]);assert.deepEqual(f.probes,[]);});
test("automatic publication probes before beginning, only exact available data",async t=>{const f=fixture(t);f.runtime.observe(target());await wait(()=>f.last()==="limited");assert.deepEqual(f.ops(),["view","consent","begin","append","append","commit"]);assert.deepEqual(f.state(target()).tracks,[{id:id(1),title:"Track",artist:"",duration_ms:1000}]);assert.deepEqual(f.state(target()).playlists[0].track_ids,[id(1),id(1)]);});
test("server endpoint eligibility is authoritative",async t=>{const f=fixture(t,{eligible:false});f.runtime.observe(target());await wait(()=>f.last()==="inactive");assert.deepEqual(f.ops(),["view"]);});
test("same-scope notifications do not poll; focus with same projection never replaces generation",async t=>{const f=fixture(t);f.runtime.observe(target());await wait(()=>f.last()==="limited");const generation=f.state(target()).generation;const before=f.calls.length;for(let i=0;i<100;i++)f.runtime.observe(target());await new Promise(r=>setTimeout(r,5));assert.equal(f.calls.length,before);f.runtime.refresh();await wait(()=>f.calls.length>before&&f.last()==="limited");assert.equal(f.state(target()).generation,generation);assert.equal(f.ops().filter(x=>x==="commit").length,1);});
test("local edit replaces only after a fresh view, preserves consent generation",async t=>{const f=fixture(t);f.runtime.observe(target());await wait(()=>f.last()==="limited");const s=f.state(target()),old=s.generation,c=s.consent.generation;f.setRecord({tracks:[track(1,"Renamed"),track(2)]});f.runtime.refresh();await wait(()=>s.generation!==old&&f.last()==="limited");assert.equal(s.consent.generation,c);assert.equal(s.tracks[0].title,"Renamed");assert.equal(f.calls.filter(x=>x.body.op==="begin").at(-1).body.expected,old);});
test("local withdrawal during append aborts stale work and revokes server consent",async t=>{const f=fixture(t),gate=deferred();f.hook(async(_scope,body)=>{if(body.op==="append")await gate.promise;});f.runtime.observe(target());await wait(()=>f.ops().includes("append"));f.setRecord({publicationConsent:false});f.runtime.refresh(true);await wait(()=>f.last()==="off");assert.equal(f.state(target()).consent.allowed,false);assert.equal(f.state(target()).generation,null);assert.ok(!f.ops().includes("commit"));gate.resolve();await new Promise(r=>setTimeout(r,1));assert.ok(!f.ops().includes("commit"));});
test("withdrawal fences an uncertain delayed consent grant",async t=>{const f=fixture(t),gate=deferred();let staleRejected=false;f.hook(async(_scope,body,_sig,s)=>{if(body.op==="consent"&&body.allowed){await gate.promise;staleRejected=body.expected!==s.consent?.generation;if(staleRejected)throw Error("stale consent");}});f.runtime.observe(target());await wait(()=>f.calls.some(x=>x.body.op==="consent"&&x.body.allowed));f.setRecord({publicationConsent:false});f.runtime.refresh(true);await wait(()=>f.last()==="off");assert.equal(f.state(target()).consent.allowed,false);gate.resolve();await wait(()=>staleRejected);assert.ok(!f.ops().includes("begin"));});
test("A-B-A scope rotation cannot commit old pending append",async t=>{const f=fixture(t),gate=deferred();const first=target(),second=target(105),third=target(106);f.hook(async(scope,body)=>{if(scope.key===first.key&&body.op==="append")await gate.promise;});f.runtime.observe(first);await wait(()=>f.ops().includes("append"));f.runtime.observe(second);await wait(()=>f.state(second).generation!==null);f.runtime.observe(third);await wait(()=>f.state(third).generation!==null);gate.resolve();await new Promise(r=>setTimeout(r,5));assert.ok(!f.calls.some(x=>x.key===first.key&&x.body.op==="commit"));});
test("account close fences pending work and late completion",async t=>{const f=fixture(t),gate=deferred();f.hook(async(_scope,body)=>{if(body.op==="append")await gate.promise;});f.runtime.observe(target());await wait(()=>f.ops().includes("append"));f.runtime.close();gate.resolve();await new Promise(r=>setTimeout(r,5));assert.ok(!f.ops().includes("commit"));});
test("lost local permission removes availability without removing local references",async t=>{const f=fixture(t);f.runtime.observe(target());await wait(()=>f.last()==="limited");f.availability(new Set());f.runtime.refresh();await wait(()=>f.state(target()).tracks.length===0&&f.last()==="limited");assert.equal(f.state(target()).playlists.length,0);});
test("429 does not create a write retry loop",async t=>{const f=fixture(t);f.hook(async(_scope,body)=>{if(body.op==="begin")throw Object.assign(Error("rate"),{status:429,retryAfterSeconds:60});});f.runtime.observe(target());await wait(()=>f.last()==="waiting");const n=f.calls.length;for(let i=0;i<5;i++)f.runtime.refresh();await wait(()=>f.last()==="waiting");assert.equal(f.calls.length,n);});
test("malformed fresh view cannot grant publication",async t=>{const f=fixture(t);f.hook(async(_scope,body)=>{if(body.op==="view")return {membership_id:id(999)};});f.runtime.observe(target());await wait(()=>f.last()==="error");assert.deepEqual(f.ops(),["view"]);});
test("library revision is rechecked before each network write even without a tab message",async t=>{const f=fixture(t);f.hook(async(_scope,body)=>{if(body.op==="append")f.setRecord({publicationConsent:false});});f.runtime.observe(target());await wait(()=>f.last()==="off");assert.ok(!f.ops().includes("commit"));assert.equal(f.state(target()).consent.allowed,false);});
test("known consent withdrawal does not require a normal view request",async t=>{const f=fixture(t);f.runtime.observe(target());await wait(()=>f.last()==="limited");const n=f.calls.length;f.hook(async(_scope,body)=>{if(body.op==="view")throw Object.assign(Error("read limit"),{status:429});});f.setRecord({publicationConsent:false});f.runtime.refresh(true);await wait(()=>f.last()==="off");assert.deepEqual(f.calls.slice(n).map(x=>x.body.op),["consent"]);assert.equal(f.state(target()).generation,null);});
test("known interrupted stage is discarded before a changed publication",async t=>{const f=fixture(t),gate=deferred();let held=false;f.hook(async(_scope,body)=>{if(body.op==="append"&&!held){held=true;await gate.promise;throw Error("old append rejected");}});f.runtime.observe(target());await wait(()=>held);f.setRecord({tracks:[track(1,"New title"),track(2)]});f.runtime.refresh();await wait(()=>f.state(target()).tracks[0]?.title==="New title"&&f.last()==="limited");assert.ok(f.ops().includes("abort"));assert.equal(f.ops().filter(x=>x==="commit").length,1);gate.resolve();});

 test("only a capable snapshot and ready own view opt into epoch preservation",async t=>{
 const f=fixture(t),scope={...target(),preserveReady:true};f.runtime.observe(scope);await wait(()=>f.last()==="limited");const s=f.state(scope),previous=s.generation,epoch=id(777);f.hook(async(_scope,body,_signal,state)=>{if(body.op==="view")return {membership_id:scope.proof.membership_id,can_publish:true,catalogue_version:stamp,consent:state.consent,publishers:[{publisher_id:scope.publisherId,generation:state.generation,track_count:state.tracks.length,playlist_count:state.playlists.length}],state:{source:{kind:"personal",publisher_id:scope.publisherId,generation:state.generation},desired:"playing",readiness:"ready",recovering:false,deadline_ms:null,playback_epoch:epoch}};});f.availability(new Set([id(1),id(2)]));f.runtime.refresh();await wait(()=>s.generation!==previous);assert.equal(f.calls.filter(x=>x.body.op==="commit").at(-1).body.preserve_epoch,epoch);
 });
