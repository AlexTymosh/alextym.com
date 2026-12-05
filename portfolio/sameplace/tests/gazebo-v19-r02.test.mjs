import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url)),requireHost=createRequire(resolve(root,"frontend/package.json"));
const src=resolve(root,"portfolio/sameplace/frontend/src"),out=mkdtempSync(join(tmpdir(),"gazebo-r02-"));
let layout,scene;
try{execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"decor/templates/gazebo-v19/layout.ts")],{stdio:"pipe"});const load=createRequire(join(out,"loader.cjs"));layout=load("./decor/templates/gazebo-v19/layout.js");scene=load("./decor/scene/geometry.js");}finally{rmSync(out,{recursive:true,force:true});}
const near=(a,b)=>assert.ok(Math.abs(a-b)<.001,`${a} != ${b}`);
const {gazeboLayout}=layout,{sceneMetrics,sceneZoom}=scene;
test("V19 original reference heights and row widths are preserved at 100 percent",()=>{
 const expected=[480.24,480.24,444.36,330.165,330.165,330.165];
 const widths=[464,464,429.3333333333333,319,259.36,219.6];
 for(let n=1;n<=6;n++){const g=gazeboLayout(6,n);assert.equal(g.slots.length,n);for(const r of g.slots){near(r.h,expected[n-1]);near(r.w,widths[n-1]);near(r.y+r.h,g.table.y+3);}}
});
test("Scene metrics preserve aspect and normalize equivalent device resolutions",()=>{
 assert.deepEqual(sceneMetrics({width:1920,height:1080}),sceneMetrics({width:1600,height:900}));
 near(sceneMetrics({width:2560,height:1080}).width/sceneMetrics({width:2560,height:1080}).height,2560/1080);
 assert.equal(sceneZoom(50),.8);assert.equal(sceneZoom(150),1.4);assert.equal(sceneZoom(NaN),1);
});
test("Every active roster and anchor remains bounded across viewport aspects and zoom",()=>{
 for(const [width,height] of [[1600,900],[1920,1080],[2560,1080],[1440,1080],[1366,768],[800,1200],[1920,600],[661,320],[700,1800]])for(const zoom of [80,90,100,110,120,130,140])for(let n=0;n<=6;n++){
  const m=sceneMetrics({width,height},zoom),g=gazeboLayout(6,n,m);
  assert.equal(g.slots.length,n);near(g.lamp.x+g.lamp.w/2,m.width/2);near(g.lamp.y,0);near(g.clock.x+g.clock.w/2,m.width/2);near(g.table.y+g.table.h,m.height);
  for(const r of [...g.slots,...Object.values(g.objects),g.table,g.clock,g.lamp])assert.ok(r.x>=-.001&&r.y>=-.001&&r.w>0&&r.h>0&&r.x+r.w<=m.width+.001&&r.y+r.h<=m.height+.001,JSON.stringify({width,height,zoom,n,r}));
  for(let i=1;i<n;i++)assert.ok(g.slots[i-1].x+g.slots[i-1].w<=g.slots[i].x+.001);
  for(const r of g.slots)assert.ok(r.y+r.h<=g.table.y+Math.min(3*m.zoom,g.table.h*.08)+.001);
 }
});
test("Zoom changes the scene as a whole subject to anchor safety caps",()=>{
 for(const n of [1,4,6]){
  const small=gazeboLayout(6,n,sceneMetrics({width:1600,height:900},80)),normal=gazeboLayout(6,n),large=gazeboLayout(6,n,sceneMetrics({width:1600,height:900},140));
  for(const key of ["lamp","clock","table"]){assert.ok(small[key].h<normal[key].h);assert.ok(large[key].h>normal[key].h);}
  assert.ok(small.slots[0].h<normal.slots[0].h);assert.ok(large.slots[0].h>normal.slots[0].h);
  for(const id of layout.props){assert.ok(small.objects[id].w<=normal.objects[id].w+.001,id);assert.ok(large.objects[id].w>=normal.objects[id].w-.001,id);}
 }
});
test("Scene controls do not require global CSS escapes or hover captions",()=>{
 for(const path of ["decor/scene/scene.module.css","decor/templates/gazebo-v19/gazebo.module.css"]){const css=readFileSync(join(src,path),"utf8");assert.doesNotMatch(css,/:global\s*(?:\(|\{)/);assert.doesNotMatch(css,/@import\b/);}
 const stage=readFileSync(join(src,"decor/templates/gazebo-v19/GazeboStage.tsx"),"utf8"),primitives=readFileSync(join(src,"decor/scene/ScenePrimitives.tsx"),"utf8");
 assert.match(stage,/<SceneViewport/);assert.match(stage,/<SceneObject/);assert.doesNotMatch(stage,/styles\.label/);assert.match(primitives,/aria-label=\{label\}/);assert.doesNotMatch(primitives,/title=\{label\}/);
});
