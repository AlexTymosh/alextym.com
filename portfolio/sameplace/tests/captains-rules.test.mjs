import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url)),src=resolve(root,"portfolio/sameplace/frontend/src"),host=createRequire(resolve(root,"frontend/package.json")),out=mkdtempSync(join(tmpdir(),"captains-rules-"));
let model;
try{execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES2020","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"activities/battle-of-captains-ui/rules-model.ts")]);model=createRequire(import.meta.url)(join(out,"activities/battle-of-captains-ui/rules-model.js"));}finally{rmSync(out,{recursive:true,force:true});}
const {defaults,readRules,parseRules,resizeRules,maxBots,validateRules}=model;
test("defaults match server and one to eight human seats",()=>{for(let n=1;n<=8;n++){assert.deepEqual(readRules({},n),defaults());assert.equal(maxBots(n),8-n);}assert.equal(readRules({},0),null);assert.equal(readRules({},9),null);});
test("mixed roster and exact difficulty limits",()=>{assert.equal(readRules({bots:["Easy","Hard"]},6).bots.length,2);assert.equal(readRules({bots:["Expert"]},1),null);assert.equal(readRules({bots:["Easy"]},8),null);});
test("duration lives speed threshold and mode strict",()=>{for(const config of [{duration:29},{duration:901},{duration:true},{lives:0},{lives:11},{early_percent:0},{early_percent:100},{speed:31},{speed:257},{mode:"other"},{unknown:1}])assert.equal(readRules(config,1),null);assert.ok(readRules({duration:900,lives:null,early_percent:null,speed:256,mode:"guest"},1));});
test("reduce bots when human seat count increases; preserve difficulty order",()=>{const raw=JSON.stringify({duration:200,bots:["Easy","Normal","Hard"]});assert.deepEqual(JSON.parse(resizeRules(raw,6)),{duration:200,bots:["Easy","Normal"]});assert.equal(resizeRules(raw,4),raw);assert.equal(resizeRules("bad",4),"bad");});
test("server threshold feasibility at map size and no coercion",()=>{for(let n=1;n<=8;n++){const width=Math.max(24,2*Math.floor(Math.sqrt(180*n))),water=width*width-9;for(let percent=1;percent<100;percent++)assert.equal(!!readRules({early_percent:percent},n),100*(water-4*(n-1))>percent*water);}assert.equal(readRules({duration:"120"},1),null);});
test("template data stays strict and invalid values report an error",()=>{assert.deepEqual(parseRules("{}",1),defaults());assert.equal(parseRules("[]",1),null);assert.equal(parseRules("bad",1),null);assert.equal(validateRules({},1),null);assert.ok(validateRules({bots:["Easy"]},8));});
