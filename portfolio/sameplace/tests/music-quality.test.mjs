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
const out=mkdtempSync(join(tmpdir(),"sameplace-music-quality-"));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM,DOM.Iterable","--module","commonjs","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/media/music-quality.ts")],{stdio:"inherit"});
const {MusicQualitySampler}=createRequire(join(out,"entry.cjs"))("./music-quality.js");
const report=(...rows)=>new Map(rows.map((row,i)=>[i,row]));
const inbound=(timestamp,bytesReceived,extra={})=>({type:"inbound-rtp",kind:"audio",id:"secret-stat-id",ssrc:7,timestamp,bytesReceived,packetsReceived:100,packetsLost:2,jitter:0.006,...extra});
const outbound=(timestamp,bytesSent,extra={})=>({type:"outbound-rtp",kind:"audio",id:"private-sender",ssrc:8,timestamp,bytesSent,...extra});
function fixture(direction="inbound"){
 const sampler=new MusicQualitySampler(),grant={},identity={};let rows=[],active=true,fail=false;
 const endpoint={direction,identity,read:async()=>{if(fail)throw Error("private-path");return report(...rows);},current:()=>active};
 return {sampler,grant,endpoint,set(...v){rows=v;},off(){active=false;},fail(){fail=true;},sample:()=>sampler.sample(grant,[endpoint],()=>active)};
}
test("first observation is unknown; bitrate, interval loss and jitter use actual music RTP deltas",async()=>{
 const f=fixture();f.set(inbound(1000,10000));assert.equal((await f.sample()).inbound.bitrateKbps,null);
 f.set(inbound(2000,22000,{packetsReceived:198,packetsLost:4}));const s=await f.sample();assert.deepEqual(s.inbound,{streams:1,measured:1,bitrateKbps:96,packetLossPercent:2,jitterMaxMs:6});assert.equal(s.outbound.bitrateKbps,null);assert.doesNotMatch(JSON.stringify(s),/secret|ssrc|timestamp|packetsReceived/);
});
test("outbound totals require all eligible streams and never fabricate loss or jitter",async()=>{
 const s=new MusicQualitySampler(),g={},a=fixture("outbound"),b=fixture("outbound"),ends=[a.endpoint,b.endpoint];a.set(outbound(1000,5000));b.set(outbound(1000,6000));await s.sample(g,ends,()=>true);a.set(outbound(2000,17000));b.set(outbound(2000,12000));let q=await s.sample(g,ends,()=>true);assert.deepEqual(q.outbound,{streams:2,measured:2,bitrateKbps:144,packetLossPercent:null,jitterMaxMs:null});b.fail();a.set(outbound(3000,29000));q=await s.sample(g,ends,()=>true);assert.equal(q.outbound.measured,1);assert.equal(q.outbound.bitrateKbps,null);
});
test("SSRC, stats identity, counter resets and long gaps never form false intervals",async()=>{
 const f=fixture();f.set(inbound(1000,100));await f.sample();for(const row of [inbound(2000,500,{ssrc:8}),inbound(3000,600,{ssrc:8,id:"new"}),inbound(4000,20,{ssrc:8,id:"new"}),inbound(35000,100,{ssrc:8,id:"new"})]){f.set(row);assert.equal((await f.sample()).inbound.measured,0);}
});
test("rapid reads preserve valid baseline; negative loss delta is unavailable rather than zero",async()=>{
 const f=fixture();f.set(inbound(1000,1000));await f.sample();f.set(inbound(1100,2000));assert.equal((await f.sample()).inbound.measured,0);f.set(inbound(2000,13000,{packetsReceived:200,packetsLost:1}));const q=await f.sample();assert.equal(q.inbound.bitrateKbps,96);assert.equal(q.inbound.packetLossPercent,null);
});
test("ambiguous or malformed RTP and unrelated voice/camera reports cannot manufacture samples",async()=>{
 const f=fixture();for(const rows of [[inbound(1000,10),inbound(1000,10,{ssrc:99})],[inbound(2000,10,{kind:"video"})],[inbound(3000,NaN)],[inbound(4000,10,{timestamp:Infinity})]]){f.set(...rows);assert.equal((await f.sample()).inbound.measured,0);}
});
test("scope or grant change discards baselines and delayed completion; simultaneous call is ignored",async()=>{
 const s=new MusicQualitySampler(),g={},e={},state={active:true};let finish;const pending=s.sample(g,[{direction:"inbound",identity:e,read:()=>new Promise(r=>{finish=r;}),current:()=>state.active}],()=>state.active);assert.equal(await s.sample(g,[],()=>true),null);s.reset();finish(report(inbound(1000,100)));assert.equal(await pending,null);const q=await s.sample({},[{direction:"inbound",identity:e,read:async()=>report(inbound(2000,200)),current:()=>true}],()=>true);assert.equal(q.inbound.measured,0);
});
test("endpoint invalidation after async read cannot publish an old measurement",async()=>{
 const f=fixture();f.set(inbound(1000,100));await f.sample();f.endpoint.read=async()=>{f.off();return report(inbound(2000,1000));};assert.equal(await f.sample(),null);
});
test("bounded endpoint count and duplicate endpoint identity reject before reads",async()=>{
 const s=new MusicQualitySampler(),g={},e=fixture().endpoint;let reads=0;e.read=async()=>{reads++;return report();};assert.equal(await s.sample(g,[e,e],()=>true),null);assert.equal(await s.sample(g,Array.from({length:11},()=>({...e,identity:{}})),()=>true),null);assert.equal(reads,0);
});
