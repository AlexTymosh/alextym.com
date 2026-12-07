import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities/domino-ui");
const out=mkdtempSync(join(tmpdir(),"sameplace-domino-interaction-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const requireFromHost=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireFromHost.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES2020","--module","commonjs","--outDir",out,...["geometry.ts","pointer-model.ts","rules-model.ts","sound.ts"].map(f=>join(source,f))],{stdio:"inherit"});
const requireCompiled=createRequire(join(out,"entry.cjs"));
const {layoutBoard,branchTargets,actualBends,magnetic,targets}=requireCompiled("./domino-ui/geometry.js");
const {moved,sameGesture}=requireCompiled("./domino-ui/pointer-model.js");
const {defaultRules,validateRules,readTemplate,forPlayerCount,defaultTeams,tileIds}=requireCompiled("./domino-ui/rules-model.js");
const fixtures=JSON.parse(readFileSync(new URL("./domino-geometry.fixture.json",import.meta.url),"utf8"));
const values=l=>Object.fromEntries([...l.ports].map(([k,v])=>[k,v.value]));
const midpoint=p=>({x:(p.near.x+p.far.x)/2,y:(p.near.y+p.far.y)/2});
const position=p=>[p.near,p.far,p.direction];
test("local branch rotations preserve board, open values, and all unrelated positions",()=>{
  let checked=0,rotated=0;
  for(const example of fixtures){const {board,topology}=example;const original=layoutBoard(board,topology);assert.ok(original);const current=actualBends(original,topology);assert.deepEqual(layoutBoard(board,topology,current,true).tiles,original.tiles);
    for(const row of board.slice(1)){const subtree=new Set([row.tile]);for(const child of board){if(child.parent&&subtree.has(child.parent.split("/")[0]))subtree.add(child.tile);}
      for(const choice of branchTargets(original,board,row.tile,topology)){checked++;assert.deepEqual(values(choice.layout),example.ends);assert.equal(choice.layout.occupied.size,board.length*2);assert.deepEqual(choice.layout.tiles.map(p=>p.row),board);assert.deepEqual(layoutBoard(board,topology,choice.hints).tiles,choice.layout.tiles);if(choice.bend!==current[row.tile])rotated++;
        for(const p of original.tiles){if(!subtree.has(p.row.tile))assert.deepEqual(position(choice.layout.tiles.find(t=>t.row.tile===p.row.tile)),position(p));else if(p.row.tile!==row.tile)assert.equal(choice.hints[p.row.tile],current[p.row.tile]);}
      }
    }
  }assert.ok(checked>1000);assert.ok(rotated>100);console.log(`strict branch candidates: ${checked}; changed direction: ${rotated}`);
});
test("hysteresis: acquire near, retain farther, release outside; never acquire distant targets",()=>{
  const board=[{tile:"1:1",parent:null,closed:false}],layout=layoutBoard(board,"two");
  const choices=targets(layout,board,"1:2",[{tile:"1:2",end:"1:1/1"}],"two");const snap=choices[0],p=midpoint(snap.placed);
  assert.equal(magnetic(choices,p,null),snap);assert.equal(magnetic([snap],{x:p.x+1.3,y:p.y},snap),snap);assert.equal(magnetic([snap],{x:p.x+1.3,y:p.y},null),null);assert.equal(magnetic([snap],{x:p.x+1.7,y:p.y},snap),null);assert.equal(magnetic([],p,snap),null);
});
test("gesture threshold and pointer/revision/authorization fence",()=>{
  const start={pointer:7,x:20,y:20,revision:11};assert.equal(moved(start,23,24),false);assert.equal(moved(start,26,20),true);assert.equal(sameGesture(start,7,11,true),true);assert.equal(sameGesture(start,8,11,true),false);assert.equal(sameGesture(start,7,12,true),false);assert.equal(sameGesture(start,7,11,false),false);
});
test("Spanish defaults and supported team formats; custom teams must be balanced",()=>{
  const base=defaultRules();assert.equal(base.target,125);assert.deepEqual(base.double_order,["1:1","2:2","3:3","4:4","5:5","6:6","0:0"]);assert.equal(tileIds.length,28);
  for(let n=2;n<=6;n++)assert.equal(validateRules({},n),null);
  for(const [n,size] of [[4,2],[6,2],[6,3]])assert.equal(validateRules({team_size:size,team_assignments:defaultTeams(n,size)},n),null);
  assert.ok(validateRules({team_size:2},5));assert.ok(validateRules({team_size:2,team_assignments:[0,0,0,1]},4));assert.ok(validateRules({team_assignments:[1,0]},2));
  assert.equal(JSON.parse(forPlayerCount('{"team_size":3,"team_assignments":[0,1,0,1,0,1]}',4)).team_size,1);
});
test("validated custom profiles, score combinations, priorities, and formula compatibility",()=>{
  const rules=defaultRules();rules.profiles["3"]={hand:5,draw:"until"};rules.values["1:1"]=0;rules.combinations.push({tiles:["1:2","1:3"],mode:"contains",priority:4,value:30});assert.equal(validateRules(rules,3),null);
  assert.ok(validateRules({...rules,combinations:[{tiles:["1:1"],mode:"contains",priority:1,value:4},{tiles:["1:1","1:2"],mode:"contains",priority:1,value:5}]},3));
  assert.ok(validateRules({...rules,combinations:[{tiles:["1:1","1:1"],mode:"exact",priority:1,value:4}]},3));
  assert.ok(validateRules({...rules,values:{"9:9":2}},3));assert.ok(validateRules({...rules,ending:"first_winner"},3));assert.ok(validateRules({...rules,profiles:{...rules.profiles,"3":{hand:10,draw:"one"}}},3));assert.ok(validateRules({target:0},2));assert.ok(validateRules({unknown:1},2));
});
test("portable template is a detached data-only copy and rejects ids, extra keys, mismatched versions and capacity",()=>{
  const ref={module_id:"domino",module_version:"0.1.0",contract_version:1,state_schema_version:1,rules_schema_version:1};
  const raw={name:"\u041a\u043e\u043f\u0438\u044f",module:ref,player_count:4,config:{target:200}};const copy=readTemplate(JSON.stringify(raw),ref,6);assert.deepEqual(copy,raw);copy.config.target=80;assert.equal(raw.config.target,200);
  assert.equal(readTemplate(JSON.stringify({...raw,template_id:"secret"}),ref,6),null);assert.equal(readTemplate(JSON.stringify({...raw,module:{...ref,state_schema_version:2}}),ref,6),null);assert.equal(readTemplate(JSON.stringify(raw),ref,3),null);assert.equal(readTemplate(JSON.stringify({...raw,config:{target:-1}}),ref,6),null);assert.equal(readTemplate(JSON.stringify({...raw,config:{constructor:"bad"}}),ref,6),null);assert.equal(readTemplate("[1,2]",ref,6),null);
});
