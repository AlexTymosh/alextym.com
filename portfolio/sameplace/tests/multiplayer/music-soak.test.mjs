import assert from "node:assert/strict";
import {test} from "node:test";
import {parseMusicArgs,runSoakClock,verifySoakResources,backendRss} from "./music-soak.mjs";

test("soak is explicit, bounded and six modern clients only",()=>{
 assert.deepEqual(parseMusicArgs([]),{six:false,seconds:0});assert.deepEqual(parseMusicArgs(["--six","--soak-seconds=90"]),{six:true,seconds:90});assert.equal(parseMusicArgs(["--six","--headed","--soak-seconds=18000"]).seconds,18000);
 for(const args of [["--soak-seconds=90"],["--six","--soak-seconds=1"],["--six","--six"],["--six","--soak-seconds=90","--soak-seconds=18000"]])assert.throws(()=>parseMusicArgs(args));
});
test("game cycle is explicit and requires six clients",()=>{assert.throws(()=>parseMusicArgs(["--games"]));assert.deepEqual(parseMusicArgs(["--six","--soak-seconds=90","--games"]),{six:true,seconds:90,games:true});});
function fixture(){let time=0,wall=1000;const records=[];return {records,options:{durationMs:90,intervalMs:20,now:()=>time,wall:()=>wall,wait:async ms=>{time+=ms;wall+=ms;},sample:async()=>({ok:true}),checkpoint:async v=>records.push(v),gapToleranceMs:10},jump(ms){wall+=ms;}};}
test("clock covers the full duration and persists each observation",async()=>{const f=fixture();const result=await runSoakClock(f.options);assert.deepEqual(result,{samples:6,observedMs:90});assert.deepEqual(f.records.map(x=>x.elapsedMs),[0,20,40,60,80,90]);});
test("operator stop is incomplete and preserves prior checkpoint",async()=>{const f=fixture();f.options.cancelled=()=>f.records.length>=2;await assert.rejects(runSoakClock(f.options),/cancelled/);assert.equal(f.records.length,2);});
test("a failed observation cannot be reported as success",async()=>{const f=fixture();f.options.sample=async({index})=>{if(index===2)throw Error("RTP lost");return {ok:true};};await assert.rejects(runSoakClock(f.options),/RTP lost/);assert.equal(f.records.length,2);});
test("sleep or wall-clock gap cannot pass as a full soak",async()=>{const f=fixture();f.options.sample=async()=>{f.jump(100);return {};};await assert.rejects(runSoakClock(f.options),/gap|diverged/);});
const fixtureResource=()=>({store:{writes:1},counters:{reads:20,writes:1,deadlineFallbacks:0,recoveryFallbacks:0,restored:0},clients:Array.from({length:6},(_,i)=>({sameSocket:true,sameLinks:true,captureCalls:2,requests:4,liveAudio:true,liveVideo:true,liveGraphs:i===0?1:0,graphCount:i===0?1:0}))});
test("resource evidence permits deliberate commands but no writes or replacement",()=>{const before=fixtureResource(),after=structuredClone(before);after.clients[0].requests+=2;after.counters.reads+=10;after.clients[0].graphCount++;assert.deepEqual(verifySoakResources(before,after),{reads:10,writes:0,musicRequests:2});});
test("resource evidence rejects stale tracks, recapture, replaced link, fallback and writes",()=>{const before=fixtureResource();for(const change of [x=>x.clients[0].liveGraphs++,x=>x.clients[2].captureCalls++,x=>x.clients[1].sameLinks=false,x=>x.counters.deadlineFallbacks++,x=>x.store.writes++,x=>x.clients[1].liveVideo=false]){const after=structuredClone(before);change(after);assert.throws(()=>verifySoakResources(before,after));}});
test("RSS probe is bounded and rejects invalid process identity",()=>{assert.equal(backendRss(-1),null);const value=backendRss(process.pid);assert.ok(value===null||Number.isSafeInteger(value)&&value>0);});
