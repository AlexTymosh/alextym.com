import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
const source=readFileSync(new URL("../frontend/src/social/calendar-view.ts",import.meta.url),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2019,module:ts.ModuleKind.ESNext}}).outputText;
const tmp=mkdtempSync(join(tmpdir(),"sameplace-calendar-"));
let helpers;
try {const file=join(tmp,"calendar-view.mjs");writeFileSync(file,compiled);helpers=await import(pathToFileURL(file).href);} finally {rmSync(tmp,{recursive:true,force:true});}
const {visibleMonths,monthDays,localInput,defaultEventRange,sameDay}=helpers;
test("current and following month; past month remains navigable",()=>{
  assert.deepEqual(visibleMonths(new Date(2026,0,20)).map(d=>[d.getFullYear(),d.getMonth()]),[[2026,0],[2026,1]]);
  assert.deepEqual(visibleMonths(new Date(2026,0,20),-1).map(d=>[d.getFullYear(),d.getMonth()]),[[2025,11],[2026,0]]);
});
test("month offset and leap February",()=>{assert.equal(monthDays(new Date(2028,1,1)).count,29);assert.equal(monthDays(new Date(2027,1,1)).count,28);assert.equal(visibleMonths(new Date(2026,11,20),1)[1].getFullYear(),2027);});
test("Monday-first placement",()=>assert.equal(monthDays(new Date(2026,5,1)).first,0));
test("new event uses selected local date and one-hour duration",()=>{const day=new Date(2026,11,4);const range=defaultEventRange(day,new Date(2026,11,1));assert.equal(localInput(range.start),"2026-12-04T19:00");assert.equal(range.end-range.start,3600000);assert.ok(sameDay(range.start,day));});
test("past dates cannot create invalid events",()=>assert.equal(defaultEventRange(new Date(2026,10,28),new Date(2026,10,29,12)),null));
test("same day after evening defaults to a future time",()=>{const now=new Date(2026,10,29,20,25);const range=defaultEventRange(now,now);assert.ok(range.start>now);assert.ok(sameDay(range.start,now));});
test("late evening never silently moves creation to tomorrow",()=>assert.equal(defaultEventRange(new Date(2026,10,29,23,30),new Date(2026,10,29,23,30)),null));
