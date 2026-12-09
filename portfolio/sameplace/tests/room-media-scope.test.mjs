import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
const source=readFileSync(new URL("../frontend/src/media/scope-fence.ts",import.meta.url),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ESNext},reportDiagnostics:true});
assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
const {readScopeFence,acceptsMediaState,captureScope,prunePeers}=await import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));
const id=c=>c.repeat(32),meeting=id("a"),p=id("b"),q=id("c"),child=id("d");
const scope=(revision=1,peers=[p],location_id="lounge")=>({protocol:2,revision,peers,location_id});
const frame=(revision=1,peers=[p])=>({meeting_id:meeting,scope_revision:revision,mode:"location",peers:peers.map(id=>({id}))});
test("missing, malformed, foreign and stale scope cannot authorize a peer",()=>{
  for(const v of [null,{},scope(2),{...scope(),protocol:1},scope(1,[p,p]),scope(1,["unknown"]),scope(1,[p],"other")])assert.equal(readScopeFence(v,meeting,1),null);
  assert.equal(readScopeFence(scope(),"invalid",1),null);
  assert.equal(acceptsMediaState(null,frame()),false);
  const f=readScopeFence(scope(),meeting,1);
  assert.ok(acceptsMediaState(f,frame()));
  assert.ok(!acceptsMediaState(f,frame(0)));
  assert.ok(!acceptsMediaState(f,frame(2)));
  assert.ok(!acceptsMediaState(f,frame(1,[q])));
  assert.ok(!acceptsMediaState(f,{...frame(),meeting_id:id("e")}));
  assert.ok(!acceptsMediaState(f,{...frame(),mode:"room"}));
  assert.ok(!acceptsMediaState(f,{...frame(),scope_revision:undefined}));
});
test("stable child scope is independent of game/session ID",()=>{
  assert.equal(captureScope(readScopeFence(scope(3,[p],child),meeting,3)),`activity:${child}`);
  assert.equal(captureScope(readScopeFence(scope(4,[p,q],child),meeting,4)),`activity:${child}`);
  assert.equal(captureScope(readScopeFence(scope(5,[],"gossip"),meeting,5)),"gossip");
});
test("cutover closes only revoked peers, never local capture or still-authorized links",()=>{
  const local={stopped:false},keep={closed:false},drop={closed:false},links=new Map([[p,keep],[q,drop]]);
  prunePeers(links,new Set([p]),(_id,link)=>{link.closed=true;});
  assert.deepEqual([...links.keys()],[p]);assert.equal(links.get(p),keep);assert.equal(keep.closed,false);assert.equal(drop.closed,true);assert.equal(local.stopped,false);
  prunePeers(links,new Set(),(_id,link)=>{link.closed=true;});assert.equal(links.size,0);assert.equal(keep.closed,true);
});
test("out-of-order state after A-B-A does not resurrect old pair",()=>{
  const first=readScopeFence(scope(1,[p]),meeting,1),second=readScopeFence(scope(2,[q],child),meeting,2),third=readScopeFence(scope(3,[p]),meeting,3);
  assert.ok(acceptsMediaState(first,frame(1)));assert.ok(!acceptsMediaState(second,frame(1)));assert.ok(!acceptsMediaState(third,frame(1)));assert.ok(acceptsMediaState(third,frame(3)));
});
