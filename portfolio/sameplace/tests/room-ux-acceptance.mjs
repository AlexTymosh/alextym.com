// Final room UX gate. Reuses existing real-component browser suites, never substitutes mocks.
import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,statSync,copyFileSync} from "node:fs";
import {resolve,join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {performance} from "node:perf_hooks";

const here=dirname(fileURLToPath(import.meta.url));
const root=resolve(here,"../../..");
const out=join(root,".tmp/sameplace-room-ux/UX04-C");
mkdirSync(out,{recursive:true});
const runDir=mkdtempSync(join(out,"run-"));
const git=(...args)=>{
 const result=spawnSync("git",args,{cwd:root,encoding:"utf8",windowsHide:true});
 if(result.error||result.status!==0)throw Error(`git ${args.join(" ")} failed: ${result.error??result.stderr}`);
 return result.stdout.trim();
};
const report={schema:1,status:"running",startedAt:new Date().toISOString(),checkoutHead:git("rev-parse","HEAD"),workingTreeClean:!git("status","--porcelain"),runDirectory:runDir,scope:"Real React/CSS and native fixture audio; synthetic meeting/game/HTTP ports, not a live deployment",suites:[]};
const save=()=>{const json=JSON.stringify(report,null,2)+"\n";writeFileSync(join(runDir,"report.json"),json);writeFileSync(join(out,"report.json"),json);};
const cases=(data,count)=>{
 assert.equal(data.status,"passed");assert.equal(data.cases.length,count);
 assert.equal(new Set(data.cases.map(c=>c.label)).size,count,"Duplicate case labels");
};
function navigation(data){
 cases(data,154);
 const geometry=data.cases.filter(c=>Object.hasOwn(c,"centerError"));
 assert.equal(geometry.length,78);
 for(const c of geometry){assert.ok(c.leftError<=2&&c.rightError<=2&&c.overflow<=2&&!c.outside.length&&!c.collisions.length,c.label);if(c.contextVisible&&c.label!=="fullscreen"&&!c.label.startsWith("lounge/"))assert.ok(c.centerError<=2,c.label);}
 const states=data.musicIndicator;
 assert.deepEqual(Object.keys(states).sort(),["active","muted","reducedMotion","reducedUser","forcedColors","stopped","resumed"].sort());
 for(const key of ["active","muted","resumed"]){assert.equal(states[key].playing,"true",key);assert.equal(states[key].animation,"roomClefGlow",key);assert.equal(states[key].dot,"none",key);}
 for(const key of ["reducedMotion","reducedUser","forcedColors","stopped"]){assert.equal(states[key].animation,"none",key);assert.equal(states[key].filter,"none",key);}
 assert.equal(states.stopped.playing,"false");
 assert.deepEqual(states.active.box,states.muted.box);assert.deepEqual(states.active.box,states.stopped.box);
 return {cases:data.cases.length,geometry:geometry.length,indicatorStates:Object.keys(states).length};
}
function panels(data){
 cases(data,58);assert.ok(data.cases.every(c=>c.status==="passed"));
 const kinds=["activities","locations","friends","chat","assistant","music"];
 for(const from of kinds)for(const to of kinds)if(from!==to)assert.ok(data.cases.some(c=>c.label===`${from} -> ${to}`),`${from} -> ${to}`);
 return {cases:data.cases.length,directedReplacements:30};
}
const suites=[
 {file:"navigation-chrome-browser-check.ru.mjs",markers:["NAV02 navigation component and panel: 80 responsive platform combinations","PASS UX03-A:","PASS UX03-B:"]},
 {file:"navigation-acceptance.ru.mjs",markers:["PASS UX02-C:","PASS UX04-B:"],evidence:"UX02-C/report.json",validate:navigation},
 {file:"panel-acceptance.ru.mjs",markers:["PASS UX03-C: 58 integrated panel checks"],evidence:"UX03-C/report.json",validate:panels},
 {file:"music-winamp-ui.ru.mjs",markers:["PASS UX03-C: hidden drawer retains native fixture audio context","PASS UX04-A:","PASS: M10B retro skin switching","PASS: authoritative stop attribution","UX01-D2B React session acceptance: PASS (4 scenarios"]},
];
function stamp(path){try{const s=statSync(path);return `${s.mtimeMs}:${s.ctimeMs}:${s.size}`;}catch(e){if(e.code==="ENOENT")return null;throw e;}}
async function runSuite(spec){
 const item={file:spec.file,status:"running"};report.suites.push(item);save();
 const evidence=spec.evidence?join(root,".tmp/sameplace-room-ux",spec.evidence):null;
 const before=evidence?stamp(evidence):null;
 const start=performance.now();let stdout="",stderr="";
 console.log(`\n=== Room UX acceptance: ${spec.file} ===`);
 try{
  const result=await new Promise((ok,bad)=>{
   const child=spawn(process.execPath,[join(here,spec.file)],{cwd:root,windowsHide:true,stdio:["ignore","pipe","pipe"]});
   child.stdout.setEncoding("utf8");child.stderr.setEncoding("utf8");
   child.stdout.on("data",chunk=>{stdout+=chunk;process.stdout.write(chunk);});
   child.stderr.on("data",chunk=>{stderr+=chunk;process.stderr.write(chunk);});
   child.once("error",bad);child.once("close",(code,signal)=>ok({code,signal}));
  });
  item.exitCode=result.code;item.signal=result.signal;
  assert.equal(result.code,0,`${spec.file} failed (${result.signal??result.code})`);
  for(const marker of spec.markers)assert.ok(stdout.includes(marker),`Missing fresh success marker: ${marker}`);
  if(evidence){const after=stamp(evidence);assert.ok(after&&after!==before,`Missing or stale evidence: ${spec.evidence}`);const data=JSON.parse(readFileSync(evidence,"utf8"));item.evidence=spec.validate(data);copyFileSync(evidence,join(runDir,spec.evidence.replace("/","-")));}
  item.status="passed";
 }catch(error){item.status="failed";item.error=String(error.message??error);throw error;}
 finally{item.durationMs=Math.round(performance.now()-start);writeFileSync(join(runDir,`${spec.file}.stdout.log`),stdout);writeFileSync(join(runDir,`${spec.file}.stderr.log`),stderr);save();}
}
save();
try{
 for(const spec of suites)await runSuite(spec);
 report.status="passed";
 console.log("PASS UX04-C: all four browser suites, 154 navigation cases, 58 panel cases, seven music indicator states and four native audio lifecycle scenarios");
}catch(error){report.status="failed";report.error=String(error.stack??error);console.error(report.error);process.exitCode=1;}
finally{report.finishedAt=new Date().toISOString();save();console.log(`Room UX evidence: ${join(out,"report.json")}`);}
