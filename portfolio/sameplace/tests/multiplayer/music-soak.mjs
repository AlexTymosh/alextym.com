// Test-only bounded soak clock, argument parsing and resource observation.
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {setTimeout as sleep} from "node:timers/promises";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";

export function parseMusicArgs(args){
 assert.equal(args.length,new Set(args).size,"Duplicate argument");
 assert.ok(args.every(x=>["--headed","--six","--games","--soak-seconds=90","--soak-seconds=18000"].includes(x)),"Unknown option");
 const choices=args.filter(x=>x.startsWith("--soak-seconds="));
 assert.ok(choices.length<=1&&(!choices.length||args.includes("--six")),"Soak requires --six and exactly one duration");
 assert.ok(!args.includes("--games")||args.includes("--six"),"Game cycle requires --six");
 return {six:args.includes("--six"),seconds:choices.length?Number(choices[0].split("=")[1]):0,...(args.includes("--games")?{games:true}:{})};
}

// Monotonic time drives duration; wall time detects suspended machines.
// Sleep is sliced to allow an orderly stop, without busy waiting.
export async function runSoakClock({durationMs,intervalMs,sample,checkpoint,cancelled=()=>false,now=()=>performance.now(),wall=()=>Date.now(),wait=sleep,gapToleranceMs=45000}){
 assert.ok(Number.isSafeInteger(durationMs)&&durationMs>0&&Number.isSafeInteger(intervalMs)&&intervalMs>0);
 const start=now(),wallStart=wall();let previous=start,previousWall=wallStart,index=0;
 const check=()=>{if(cancelled())throw Error("Soak cancelled by operator; incomplete evidence");};
 while(true){
  check();const at=now(),wallAt=wall(),elapsed=at-start;
  assert.ok(at>=previous&&wallAt>=previousWall,"Clock moved backward");
  assert.ok(at-previous<=intervalMs+gapToleranceMs&&wallAt-previousWall<=intervalMs+gapToleranceMs,"Observation gap: machine suspended or overloaded");
  assert.ok(Math.abs((wallAt-wallStart)-elapsed)<=gapToleranceMs,"Wall/monotonic clock diverged");
  const value=await sample({index,elapsedMs:Math.round(elapsed)});
  await checkpoint({index,elapsedMs:Math.round(elapsed),...value});
  index++;previous=at;previousWall=wallAt;check();
  if(elapsed>=durationMs)return {samples:index,observedMs:Math.round(elapsed)};
  const next=Math.min(start+durationMs,at+intervalMs);
  while(now()<next){check();await wait(Math.min(5000,Math.max(1,next-now())));}
 }
}

// Working set/RSS of the actual local Python child. Optional on other platforms.
export function backendRss(pid){
 if(!Number.isSafeInteger(pid)||pid<=0)return null;
 try{
  let value;
  if(process.platform==="win32")value=Number(execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",`(Get-Process -Id ${pid} -ErrorAction Stop).WorkingSet64`],{encoding:"utf8",timeout:5000,windowsHide:true}).trim());
  else if(process.platform==="linux")value=Number(/^VmRSS:\s+(\d+)\s+kB$/m.exec(readFileSync(`/proc/${pid}/status`,"utf8"))?.[1])*1024;
  return Number.isSafeInteger(value)&&value>0?value:null;
 }catch{return null;}
}

export function verifySoakResources(before,current){
 assert.equal(current.clients.length,6);assert.equal(before.clients.length,6);
 assert.equal(current.store.writes,before.store.writes,"Durable write during music-only soak");
 for(const key of ["writes","deadlineFallbacks","recoveryFallbacks","restored"])assert.equal(current.counters[key],before.counters[key],`Unexpected ${key} during stable soak`);
 assert.ok(current.counters.reads>=before.counters.reads,"Read counter reset");
 for(const [i,c] of current.clients.entries()){
  const old=before.clients[i];assert.equal(c.sameSocket,true,"Socket replaced");assert.equal(c.sameLinks,true,"Peer connection replaced");assert.equal(c.captureCalls,old.captureCalls,"AV recaptured");assert.ok(c.requests>=old.requests,"Request counter reset");
  assert.equal(c.liveAudio,true);assert.equal(c.liveVideo,true);assert.equal(c.liveGraphs,i===0?1:0,"Unexpected active music graph count");
  assert.ok(c.graphCount>=old.graphCount,"Graph count reset");
 }
 return {reads:current.counters.reads-before.counters.reads,writes:current.counters.writes-before.counters.writes,musicRequests:current.clients.reduce((n,c,i)=>n+c.requests-before.clients[i].requests,0)};
}
