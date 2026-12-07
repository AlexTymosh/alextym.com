import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities/oligarch-ui");
const out=mkdtempSync(join(tmpdir(),"sameplace-oligarch-rules-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const host=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES2020","--lib","ES2020,DOM","--module","commonjs","--rootDir",source,"--outDir",out,resolve(source,"rules-model.ts"),resolve(source,"lifecycle-model.ts")],{stdio:"inherit"});
const local=createRequire(join(out,"entry.cjs"));
const {defaultConfig,EXPRESS_DEFAULT_MS,readDraft,readConfig,validRules}=local("./rules-model.js");
const {oligarchActiveSeats}=local("./lifecycle-model.js");
const fixture=JSON.parse(readFileSync(new URL("./oligarch-rules.fixture.json",import.meta.url),"utf8"));

test("frozen default configuration matches backend fixture and all player counts",()=>{
  const cfg=defaultConfig();assert.deepEqual(cfg,fixture.default);
  for(let n=2;n<=6;n++)assert.ok(validRules(cfg,n));
  for(const n of [0,1,7,2.5,"4",null])assert.equal(validRules(cfg,n),false);
  cfg.multiplier=1;assert.equal(defaultConfig().multiplier,100);
  assert.equal(EXPRESS_DEFAULT_MS,1800000);
});
test("exact edition and exact config keys, no implicit defaults or type coercion",()=>{
  const cfg=defaultConfig();
  for(const bad of [null,[],{}, {...cfg,edition_id:"other"},{...cfg,edition_version:2},{...cfg,edition_digest:"0".repeat(64)},{...cfg,script:"x"},{...cfg,multiplier:"100"},{...cfg,full_group_with_mortgage:1},{...cfg,count_mortgaged_network:"false"},{...cfg,express_ms:true}])assert.equal(readConfig(bad),null);
  for(const key of Object.keys(cfg)){const copy={...cfg};delete copy[key];assert.equal(readConfig(copy),null,key);}
  assert.equal(readDraft("{}"),null);assert.equal(readDraft("["),null);assert.equal(readDraft(" ".repeat(8193)),null);
  assert.deepEqual(readDraft(JSON.stringify(cfg)),cfg);
});
test("numeric boundaries mirror host validation, invalid draft remains editable",()=>{
  const cfg=defaultConfig();
  for(const [key,yes,no] of [["multiplier",[1,1000],[0,1001,1.5]], ["auction_ms",[1000,120000],[999,120001,1000.5]], ["express_ms",[null,1000,86400000],[0,999,86400001,1000.5]]]){
    for(const value of yes)assert.ok(validRules({...cfg,[key]:value},4),`${key}:${value}`);
    for(const value of no){const c={...cfg,[key]:value};assert.ok(readDraft(JSON.stringify(c)));assert.equal(validRules(c,4),false);}
  }
  for(const a of [true,false])for(const b of [true,false])assert.ok(validRules({...cfg,full_group_with_mortgage:a,count_mortgaged_network:b},6));
});
const module={module_id:"oligarch",module_version:"0.1.0",contract_version:1,state_schema_version:1,rules_schema_version:1};
const seats=["seat_1","seat_2","seat_3"].map(seat_id=>({seat_id}));
const session={module,activity_id:"a".repeat(32),revision:7,lifecycle:"paused",seats};
const view={...session,view:{active:["seat_1","seat_3"],retired:["seat_2"]}};
test("active seats are based only on matching authoritative partition",()=>{
  assert.deepEqual(oligarchActiveSeats(view,session),["seat_1","seat_3"]);
  assert.deepEqual(oligarchActiveSeats({...view,view:{active:[],retired:seats.map(s=>s.seat_id)}},session),[]);
  for(const data of [{},{active:["seat_1"],retired:["seat_2"]},{active:["seat_1","seat_1"],retired:["seat_2"]},{active:["seat_1","seat_3"],retired:["other"]}])assert.equal(oligarchActiveSeats({...view,view:data},session),undefined);
});
test("stale, foreign and incompatible views cannot retire a controller",()=>{
  for(const v of [null,{...view,revision:6},{...view,activity_id:"b".repeat(32)},{...view,lifecycle:"running"},{...view,module:{...module,module_version:"0.2.0"}},{...view,module:{...module,rules_schema_version:2}},{...view,seats:seats.slice(0,2)}])assert.equal(oligarchActiveSeats(v,session),undefined);
});
