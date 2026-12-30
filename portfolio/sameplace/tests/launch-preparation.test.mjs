import assert from "node:assert/strict";
import {test,after} from "node:test";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const requireHost=createRequire(new URL("../../../frontend/package.json",import.meta.url));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc");
const out=mkdtempSync(join(tmpdir(),"sameplace-launch-preparation-"));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--outDir",out,fileURLToPath(new URL("../frontend/src/activities/preparation-model.ts",import.meta.url))],{stdio:"inherit"});
const {preparationState}=createRequire(join(out,"entry.cjs"))("./preparation-model.js");
const cfg={player_count:2,game_master:null};
const options={editing:false,fresh:true,busy:false,slotOccupied:false,requireTechnical:true};
const p=(id,technical_ready=false,intent="play",selected=true)=>({id,name:id,intent,selected,technical_ready});
test("technical readiness cannot replace human consent",()=>{
 assert.equal(preparationState(cfg,[p("a",true),p("b",true,"watch")],options).reason,"not_enough");
});
test("automatic technical readiness gates selected seats",()=>{
 assert.equal(preparationState(cfg,[p("a",true),p("b")],options).reason,"technical");
 assert.equal(preparationState(cfg,[p("a",true),p("b",true),p("c",false,"watch",false)],options).canPromote,true);
});
test("master must consent and load adapter; legacy policy unchanged",()=>{
 assert.equal(preparationState({...cfg,game_master:"c"},[p("a",true),p("b",true),p("c",false,"play",false)],options).reason,"technical");
 assert.equal(preparationState(cfg,[p("a"),p("b")],{...options,requireTechnical:false}).canPromote,true);
});
