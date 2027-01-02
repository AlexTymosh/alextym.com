import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities/catalogue-availability.ts");
const out=mkdtempSync(join(tmpdir(),"sameplace-catalogue-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const requireFromHost=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireFromHost.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020","--module","commonjs","--outDir",out,source],{stdio:"inherit"});
const {catalogueReason,launchReason,selectedActivity}=createRequire(join(out,"entry.cjs"))("./catalogue-availability.js");
const item={id:"domino",category:"games",label:"skill.game_domino",implemented:true,publication:"published",availability:"room_opt_in",licensing:"free",enabled:true,entitled:true,can_launch:true};
test("room checkboxes follow platform availability and explicit room choices for every game",()=>{
  const inherited={inherit_global:true,included:[],excluded:[]};
  for(const id of ["domino","preferans","oligarch","battle_of_captains"]){
    const global={...item,id,availability:"global"};
    assert.equal(selectedActivity(inherited,global),true);
    assert.equal(selectedActivity({...inherited,excluded:[id]},global),false);
    assert.equal(selectedActivity({...inherited,inherit_global:false},global),false);
    assert.equal(selectedActivity(inherited,{...item,id}),false);
    assert.equal(selectedActivity({...inherited,inherit_global:false,included:[id]},{...item,id}),true);
  }
});
test("all policy reasons are distinct and old backend booleans remain compatible",()=>{
  for(const [patch,key] of [[{implemented:false},"catalogue.not_implemented"],[{publication:"coming_soon"},"catalogue.not_published"],[{publication:"disabled"},"catalogue.disabled"],[{enabled:false},"catalogue.not_in_room"],[{entitled:false},"catalogue.licence_required"],[{can_launch:false},"activity.runtime_missing"]])assert.equal(catalogueReason({...item,...patch}),key);
  assert.equal(catalogueReason(item),undefined);
  assert.equal(catalogueReason({...item,enabled:null,can_launch:false}),undefined);
});
test("client mismatch cannot masquerade as room exclusion",()=>{
  assert.equal(launchReason(item,false,false),"activity.runtime_missing");
  assert.equal(launchReason(item,true,false),"catalogue.client_incompatible");
  assert.equal(launchReason(item,true,true),undefined);
  assert.equal(launchReason({...item,enabled:false,can_launch:false},false,false),"catalogue.not_in_room");
  assert.equal(launchReason({...item,reason:"runtime_unavailable",can_launch:false},true,true),"activity.runtime_missing");
});
