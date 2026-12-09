import assert from "node:assert/strict";
import {test,after} from "node:test";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc");
const out=mkdtempSync(join(tmpdir(),"sameplace-navigator-"));
after(()=>rmSync(out,{recursive:true,force:true}));
// Compile with the actual host target, not just ES2020 transpilation.
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/social/location-navigation.ts")],{stdio:"inherit"});
const {locationNavigation,departureNeedsConfirmation}=createRequire(join(out,"entry.cjs"))("./social/location-navigation.js");
const id=c=>c.repeat(32),meeting=id("a"),self=id("b"),other=id("c"),child=id("d"),invite=id("e"),connection=id("f");
const runtime={connection_id:connection,spaces:true,space:null};
const module={module_id:"domino"};
const fixture=(location="lounge",space=null,proposals=[],peers=[other])=>({meeting_id:meeting,sequence:7,media_scope:{protocol:2,revision:7,location_id:location,peers},people:[{id:self,self:true,location:location==="lounge"?"lounge":location==="gossip"?"gossip":"table"},{id:other,self:false,location:"lounge"}],proposals,activity_runtime:{...runtime,space}});
const activity=(state="joined",activity_id=id("1"))=>({id:child,state,activity_id,module,members:state==="joined"?[self]:[]});
test("lounge reads only the authoritative source; opening catalogue does not move",()=>{
  const m=locationNavigation(fixture());assert.ok(m);assert.equal(m.current.kind,"lounge");assert.equal(m.current.count,2);assert.equal(m.current.action,undefined);assert.equal(m.catalogue,true);assert.equal(m.rows.length,1);
});
test("all games return via the existing authorized activity leave command",()=>{
  for(const module_id of ["preferans","domino","oligarch","future_module"]){const s=activity();s.module={module_id};const m=locationNavigation(fixture(child,s));assert.equal(m.current.moduleId,module_id);assert.equal(m.catalogue,false);assert.deepEqual(m.rows[0].action,{kind:"leave-activity",id:child,connection});assert.equal(m.current.count,2);}
});
test("invite acceptance is addressed and is not an automatic move",()=>{
  const m=locationNavigation(fixture("lounge",activity("invited",null)));assert.equal(m.current.kind,"lounge");assert.deepEqual(m.rows[1].action,{kind:"accept-activity",id:child,connection});
});
test("private gossip is invisible unless the viewer is inside or has a pending invitation",()=>{
  const outsiders={id:invite,location:"gossip",responses:{[other]:"pending"}};
  assert.equal(locationNavigation(fixture("lounge",null,[outsiders])).rows.length,1);
  for(const status of ["accepted","declined","expired","cancelled"]){assert.equal(locationNavigation(fixture("lounge",null,[{...outsiders,responses:{[self]:status}}])).rows.length,1);}
  const m=locationNavigation(fixture("lounge",null,[{...outsiders,responses:{[self]:"pending"}}]));assert.deepEqual(m.rows[1].action,{kind:"accept-gossip",id:invite});assert.equal(m.rows[1].count,undefined);
  const inside=locationNavigation(fixture("gossip",null,[],[]));assert.equal(inside.current.kind,"gossip");assert.equal(inside.current.count,1);assert.deepEqual(inside.rows[0].action,{kind:"lounge"});
});
test("untrusted scope, missing membership, foreign child and missing connection cannot drive navigation",()=>{
  for(const s of [{...fixture(),media_scope:null},{...fixture(),sequence:8},fixture(child,null),fixture(child,{...activity(),id:id("2")}),fixture(child,{...activity(),members:[other]}),{...fixture(child,activity()),activity_runtime:{...runtime,connection_id:"",space:activity()}},fixture("lounge",activity())])assert.equal(locationNavigation(s),null);
});
test("navigation identity changes only when meeting, connection or source changes",()=>{
  const a=fixture(),b={...a,sequence:8,media_scope:{...a.media_scope,revision:8}};assert.equal(locationNavigation(a).key,locationNavigation(b).key);
  assert.notEqual(locationNavigation(a).key,locationNavigation(fixture("gossip")).key);
  assert.notEqual(locationNavigation(a).key,locationNavigation({...a,activity_runtime:{...runtime,connection_id:id("1")}}).key);
});
test("departure warning is conservative on unknown game state and skips known spectators and terminal games",()=>{
  for(const phase of ["running","paused","final_review",undefined])assert.equal(departureNeedsConfirmation(child,phase,"player"),true);
  assert.equal(departureNeedsConfirmation(child,undefined,undefined),true);
  for(const phase of ["completed","abandoned","archived","configuring","ready"])assert.equal(departureNeedsConfirmation(child,phase,"player"),false);
  assert.equal(departureNeedsConfirmation(child,"running","spectator"),false);
  assert.equal(departureNeedsConfirmation(null,undefined,undefined),false);
});
