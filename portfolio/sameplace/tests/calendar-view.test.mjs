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

test("month and week cells start Monday and preserve local civil dates",()=>{
  const {calendarCells,calendarRange,calendarMove}=helpers;
  const day=new Date(2026,11,9),month=calendarCells(day,"month"),week=calendarCells(day,"week");
  assert.equal(month[0].getDay(),1);assert.equal(month.length%7,0);assert.equal(month.at(-1).getDay(),0);
  assert.equal(week.length,7);assert.equal(week[0].getDate(),7);assert.equal(week[6].getDate(),13);
  assert.equal(calendarRange(day,"agenda").end.getDate(),8);
  assert.equal(calendarMove(day,"month",1).getMonth(),0);assert.equal(calendarMove(day,"month",1).getFullYear(),2027);
  assert.equal(calendarMove(day,"week",1).getDate(),16);
});
test("calendar intervals are half-open, sorted, and retain spanning events",()=>{
 const {calendarEvents,dayStart,addDays}=helpers;
 const day=new Date(2026,11,9),start=dayStart(day),end=addDays(day,1),left=+start,right=+end;
 const event=(id,s,e,cancelled=false)=>({id,starts_at_ms:s,ends_at_ms:e,cancelled});
 const items=[event("later",left+2000,left+5000),event("spanning",left-5000,right+5000),event("endAtStart",left-1000,left),event("startAtEnd",right,right+1000),event("cancelled",left,left+1000,true),event("invalid",left,left),event("nonfinite",NaN,right)];
 assert.deepEqual(calendarEvents(items,start,end).map(e=>e.id),["spanning","later"]);
 assert.deepEqual(calendarEvents(items,start,end,true).map(e=>e.id),["spanning","cancelled","later"]);
});
test("calendar day arithmetic does not assume every local day is 24 hours",()=>{
 const {addDays,weekStart,calendarRange}=helpers;
 for(const day of [new Date(2026,2,29),new Date(2026,9,25),new Date(2028,1,29)]){
   assert.equal(addDays(day,1).getHours(),0);assert.equal(weekStart(day).getDay(),1);
   assert.equal(calendarRange(day,"month").end.getDate(),1);
 }
});
