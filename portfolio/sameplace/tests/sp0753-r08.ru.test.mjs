import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
const source=readFileSync(new URL("../frontend/src/activities/preferans-ui/table-details.ts",import.meta.url),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.ESNext},reportDiagnostics:true});
assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
const {activityProgress,noticeRemainingMs,UNDO_NOTICE_MS}=await import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));
test("undo notice expires after 3.5 seconds and does not replay on a late connection",()=>{
 assert.equal(UNDO_NOTICE_MS,3500);
 assert.equal(noticeRemainingMs(1000,1000),3500);
 assert.equal(noticeRemainingMs(1000,2000),2500);
 assert.equal(noticeRemainingMs(1000,4500),0);
 assert.equal(noticeRemainingMs(1000,9000),0);
 assert.equal(noticeRemainingMs(1000,500),3500);
 assert.equal(noticeRemainingMs(NaN,1000),0);
});
test("thinking progress begins only at the real deal boundary",()=>{
 assert.equal(activityProgress(20000,10000),0);
 assert.equal(activityProgress(20000,20000),0);
 assert.equal(activityProgress(20000,110000),50);
 assert.equal(activityProgress(20000,200000),100);
});
