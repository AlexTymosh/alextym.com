import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { after, test } from "node:test";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const source = resolve(root, "portfolio/sameplace/frontend/src/activities");
const requireFromHost = createRequire(resolve(root, "frontend/package.json"));
const out = mkdtempSync(join(tmpdir(), "sameplace-activity-presentation-"));
after(() => rmSync(out, { recursive: true, force: true }));
const tsc = process.env.SAMEPLACE_TEST_TSC || requireFromHost.resolve("typescript/bin/tsc");
execFileSync(process.execPath, [tsc, "--strict", "--target", "ES5", "--lib", "ESNext,DOM", "--module", "commonjs",
  "--outDir", out, resolve(source,"presentation.ts"), resolve(source,"post-game.ts"), resolve(source,"renderers.ts")], {stdio:"inherit"});
const requireCompiled = createRequire(join(out,"entry.cjs"));
const {PresentationController}=requireCompiled("./presentation.js");
const {postGameAction}=requireCompiled("./post-game.js");
const descriptor=(mode,loader)=>({presentation_id:loader, mode_id:mode,adapter_version:"1.0.0",host_contract_version:1,loader_key:loader,layout_profiles:["two_seats"],scene_surfaces:["table"]});
const initial=(overrides={})=>({activity_id:"a".repeat(32),module:{module_id:"fixture_table",module_version:"1.0.0",contract_version:1,state_schema_version:1,rules_schema_version:1},revision:1,lifecycle:"running",role:"player",viewer_seat_id:"seat_1",controller_generation:1,seats:[],actions:[{action:"increment"}],view:{score:0},...overrides});
function fixture(extra={}){
  const stats={mount:0,dispose:0,suspend:0,resume:0,loads:0};
  const commands=[],nav=[],contexts=[];
  const drawings=[];
  function flat(){stats.loads++;return Promise.resolve(context=>{stats.mount++;contexts.push(context);drawings.push(`score: ${context.view.view.score}`);return {update:c=>{contexts.push(c);drawings.push(`score: ${c.view.view.score}`);},suspend:()=>stats.suspend++,resume:()=>stats.resume++,dispose:()=>stats.dispose++};});}
  function board(){stats.loads++;return Promise.resolve(context=>{stats.mount++;contexts.push(context);drawings.push({tiles: Number(context.view.view.score)});return {update:c=>{contexts.push(c);drawings.push({tiles: Number(c.view.view.score)});},suspend:()=>stats.suspend++,resume:()=>stats.resume++,dispose:()=>stats.dispose++};});}
  const controller=new PresentationController([descriptor("classic_2d","flat"),descriptor("table_3d","board")],{flat,board,...extra},"two_seats","table",async cmd=>{commands.push(cmd);return {activity_id:cmd.activity_id,request_id:cmd.request_id,revision:cmd.expected_revision+1,status:"committed"};},action=>nav.push(action),()=>"request_12345678");
  return {controller,stats,commands,nav,contexts,drawings};
}

test("two presentation adapters submit identical semantic commands and never mutate state",async()=>{
  const f=fixture();const view=initial();f.controller.bind(view);
  assert.equal(f.stats.loads,0);
  assert.equal(await f.controller.select("classic_2d"),"classic_2d");
  await f.contexts.at(-1).submit({action:"increment",payload:{}});
  assert.equal(await f.controller.select("table_3d"),"table_3d");
  await f.contexts.at(-1).submit({action:"increment",payload:{}});
  assert.deepEqual(f.commands[0],f.commands[1]);assert.deepEqual(view,initial());
  assert.deepEqual(f.drawings,["score: 0",{tiles:0}]);
  f.controller.dispose();assert.equal(f.stats.mount,f.stats.dispose);
});

test("obsolete callbacks, stale views, unrelated sessions and revocation cannot submit",async()=>{
  const f=fixture();f.controller.bind(initial());await f.controller.select("classic_2d");
  const old=f.contexts.at(-1);await f.controller.select("table_3d");
  await assert.rejects(old.submit({action:"increment",payload:{}}),/ACTION_UNAVAILABLE/);
  assert.equal(f.controller.accept(initial({revision:3})),true);
  assert.equal(f.controller.accept(initial({revision:2})),false);
  assert.equal(f.controller.accept(initial({activity_id:"b".repeat(32)})),false);
  f.controller.clear();await assert.rejects(f.contexts.at(-1).submit({action:"increment",payload:{}}));
  assert.equal(f.commands.length,0);
});

test("fallback and 20 switches release renderer resources; no room-owned resources",async()=>{
  const f=fixture({board:async()=>{throw new Error("GPU unavailable");}});f.controller.bind(initial());
  for(let i=0;i<20;i++)assert.equal(await f.controller.select("table_3d"),"classic_2d");
  f.controller.suspend();f.controller.resume();assert.equal(f.stats.suspend,1);assert.equal(f.stats.resume,1);
  f.controller.dispose();assert.equal(f.stats.mount,20);assert.equal(f.stats.dispose,20);
});

test("late lazy load cannot mount after a session changes",async()=>{
  let resolveLoad;let mounts=0;
  const f=fixture({board:()=>new Promise(resolve=>{resolveLoad=resolve;})});f.controller.bind(initial());
  const pending=f.controller.select("table_3d");f.controller.bind(initial({activity_id:"b".repeat(32)}));
  resolveLoad(()=>{mounts++;throw new Error("must not mount");});
  assert.equal(await pending,null);assert.equal(mounts,0);
});

test("post-game choices affect only the caller and only after terminal result",()=>{
  const actions=[];const ports={openNextParty:()=>actions.push("new"),returnToLounge:()=>actions.push("lounge"),leaveSamePlace:()=>actions.push("exit")};
  assert.equal(postGameAction(initial(),"exit_sameplace",ports),false);
  const terminal=initial({lifecycle:"completed",actions:[]});
  for(const action of ["new_party","lounge","exit_sameplace"])assert.equal(postGameAction(terminal,action,ports),true);
  assert.deepEqual(actions,["new","lounge","exit"]);assert.equal(terminal.lifecycle,"completed");
});


test("failed renderer retained callbacks lose authority before fallback",async()=>{
  let failed;
  const f=fixture({board:async()=>context=>{failed=context;throw new Error("mount failed");}});
  f.controller.bind(initial());
  assert.equal(await f.controller.select("table_3d"),"classic_2d");
  await assert.rejects(failed.submit({action:"increment",payload:{}}),/ACTION_UNAVAILABLE/);
  assert.equal(f.commands.length,0);
  f.controller.dispose();
});


test("renderer update failure falls back and authority changes invalidate callbacks",async()=>{
  let stale;
  const f=fixture({board:async()=>context=>{stale=context;return {update(){throw Error("lost surface");},suspend(){},resume(){},dispose(){}};}});
  f.controller.bind(initial());await f.controller.select("table_3d");
  f.controller.accept(initial({revision:2}));await new Promise(resolve=>setImmediate(resolve));
  await assert.rejects(stale.submit({action:"increment",payload:{}}),/ACTION_UNAVAILABLE/);
  const old=f.contexts.at(-1);assert.ok(old);
  f.controller.accept(initial({revision:3,role:"spectator",viewer_seat_id:null,controller_generation:null,actions:[]}));
  await new Promise(resolve=>setImmediate(resolve));
  await assert.rejects(old.submit({action:"increment",payload:{}}),/ACTION_UNAVAILABLE/);
  assert.equal(f.commands.length,0);f.controller.dispose();
});

test("static room loader exposes exactly the reviewed 2D renderers",()=>{
  const {roomLoaders}=requireCompiled("./renderers.js");
  assert.deepEqual(Object.keys(roomLoaders({},"Unavailable")).sort(),["generic_2d","preferans_classic"]);
});

const {artwork:preferansArtwork,permitted:preferansPermitted}=requireCompiled("./preferans-renderer.js");
test("Preferans artwork uses only fixed legal card assets",()=>{
  assert.equal(preferansArtwork({rank:14,suit:"S"}),"/sameplace/cards/14S.png");
  assert.equal(preferansArtwork({rank:6,suit:"S"}),null);
  assert.equal(preferansArtwork({rank:14,suit:"../"}),null);
});
test("Preferans table intersects projected choices with host authority",()=>{
  const view=initial({actions:[{action:"pass"}],view:{command_choices:{pass:[{}],bid:[{bid:{kind:"regular"}}]}}});
  assert.deepEqual(preferansPermitted({view}),{pass:[{}]});
  assert.deepEqual(preferansPermitted({view:{...view,role:"spectator"}}),{});
  assert.deepEqual(preferansPermitted({view:{...view,lifecycle:"paused"}}),{});
});
