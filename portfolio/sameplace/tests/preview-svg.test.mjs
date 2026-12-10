import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {gzipSync} from "node:zlib";
const host=createRequire(new URL("../../../frontend/package.json",import.meta.url));
const ts=host("typescript");
const base=new URL("../frontend/src/rooms/catalogue/",import.meta.url);
const json=readFileSync(new URL("preview-art.generated.json",base),"utf8"),atlas=JSON.parse(json);
const source=readFileSync(new URL("preview-svg.ts",base),"utf8");
const result=ts.transpileModule(source,{fileName:"preview-svg.ts",compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,esModuleInterop:true},reportDiagnostics:true});
assert.ok(!result.diagnostics?.some(d=>d.category===ts.DiagnosticCategory.Error));
const mod={exports:{}};
new Function("module","exports","require",result.outputText)(mod,mod.exports,name=>{assert.equal(name,"./preview-art.generated.json");return atlas;});
const {cataloguePreviewSvg:svg,cataloguePreviewUrl:url}=mod.exports;
const beach=atlas.defaults.beach;
const changed={...beach,lighting:"dim",objects:[{asset_id:"plant",x:44,y:65,scale:125,rotation:15,z:2}],show_surface:false};
test("all procedural covers are deterministic, self-contained and bounded",()=>{
 assert.equal(Object.keys(atlas.backgrounds).length,8);
 assert.ok(gzipSync(json).length<=25*1024);
 for(const id of Object.keys(atlas.backgrounds)){
  const a=svg(id);assert.ok(a);assert.equal(a,svg(id,atlas.defaults[id]));
  assert.match(a,/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(a,/<(?:script|image|foreignObject|iframe)\b|\bon[a-z]+\s*=|\b(?:href|src)\s*=/i);
  assert.ok(a.length<=64*1024);
  assert.equal(decodeURIComponent(url(id).split(",")[1]),a);
 }
});
test("published geometry changes the image; same snapshot is reproducible",()=>{
 assert.notEqual(svg("beach",changed),svg("beach"));
 assert.equal(svg("beach",changed),svg("beach",JSON.parse(JSON.stringify(changed))));
 assert.match(svg("beach",changed),/translate\(352 292.5\) rotate\(15\) scale\(1.25\)/);
 assert.match(svg("beach",changed),/opacity="0.48"/);
 assert.notEqual(svg("beach",{...changed,ambience:"train"}),svg("beach",changed));
 const bar=atlas.defaults.bar_counter;
 assert.notEqual(svg("bar_counter",{...bar,opacity:50,background_color:"#123456"}),svg("bar_counter"));
});
test("untrusted values cannot reach image markup",()=>{
 const original=svg("beach");
 for(const value of [null,[],{...beach,schema_version:2},{...beach,lighting:"unknown"},{...beach,surface:"table_felt"},{...beach,background_color:'" onload="alert(1)'},{...beach,opacity:101},{...beach,objects:[{asset_id:"__proto__",x:40,y:40,scale:100,rotation:0,z:0}]},{...beach,objects:[{asset_id:"plant",x:Infinity,y:40,scale:100,rotation:0,z:0}]},{...beach,objects:Array(17).fill(changed.objects[0])}])assert.equal(svg("beach",value),original);
 assert.equal(svg("__proto__"),null);assert.equal(svg("https://invalid.example"),null);assert.equal(svg("gazebo_v19"),null);assert.equal(svg("memory_wall_v11"),null);
 const injected={...changed,private:"SECRET_MARKER",objects:[{...changed.objects[0],id:"SECRET_MARKER",url:"https://invalid.example"}]};
 assert.equal(svg("beach",injected),svg("beach",changed));
 assert.doesNotMatch(svg("beach",injected),/SECRET_MARKER|invalid\.example/);
});
test("30 distinct maximum-sized snapshots remain bounded",()=>{
 const items=Array.from({length:30},(_,i)=>({...beach,objects:Array.from({length:16},(_,j)=>({asset_id:"speaker_s50",x:8+(i+j)%85,y:12+(i+j)%77,scale:150,rotation:180,z:j%10}))}));
 assert.ok(Buffer.byteLength(JSON.stringify(items))<=65*1024);
 assert.equal(new Set(items.map(item=>svg("beach",item))).size,30);
});
// Use a real browser here (not a simulated DOM) to verify every SVG decodes and
// the two different publication snapshots produce different raster pixels.
if(process.env.SAMEPLACE_PREVIEW_BROWSER==="1")test("Chromium decodes every static cover with no remote image requests",async()=>{
 const {chromium}=host("@playwright/test"),browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:640,height:360}});let requests=0;
  await page.route("**/*",route=>{requests++;return route.abort();});
  const urls=Object.keys(atlas.backgrounds).map(id=>url(id));
  urls.push(url("beach",changed));urls.push(url("beach"));
  const pixels=await page.evaluate(async list=>{
   const results=[];
   for(const src of list){const image=new Image();image.src=src;await image.decode();if(image.naturalWidth!==640||image.naturalHeight!==360)throw new Error("wrong dimensions");const canvas=document.createElement("canvas");canvas.width=640;canvas.height=360;const ctx=canvas.getContext("2d");ctx.drawImage(image,0,0);results.push(canvas.toDataURL("image/png"));}
   return results;
  },urls);
  assert.equal(pixels.length,10);assert.notEqual(pixels.at(-2),pixels.at(-1));assert.equal(requests,0);
 }finally{await browser.close();}
});

test("retired covers have no procedural artwork; active layered fallbacks remain",()=>{
 const ids=["art_gallery","cars","film_strip","gaming_club","memory_wall","umbrellas"];
 const layouts=["gallery","cars","film_strip","gaming_club","umbrellas"];
 const code=readFileSync(new URL("../../decor/retirement.ts",base),"utf8");
 const compiled=ts.transpileModule(code,{fileName:"retirement.ts",compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
 assert.ok(!compiled.diagnostics?.some(d=>d.category===ts.DiagnosticCategory.Error));
 const local={exports:{}};
 new Function("module","exports","require",compiled.outputText)(local,local.exports,()=>{throw new Error("Unexpected import");});
 const {displayInterior,displayLayout}=local.exports;
 for(const id of ids){assert.equal(svg(id),null);assert.ok(!Object.hasOwn(atlas.defaults,id));assert.equal(displayInterior(id),id==="memory_wall"?"memory_wall_v11":"window_house");}
 for(const id of ["window_house","memory_wall_v11","gazebo_v19","bar_counter","matrix","apartment"])assert.equal(displayInterior(id),id);
 for(const layout of layouts)assert.equal(displayLayout(layout),"windows");
 for(const layout of ["windows","bar","matrix","polaroid"])assert.equal(displayLayout(layout),layout);
 for(const layout of ["memory_wall_v11","gazebo_v19"])assert.equal(displayLayout(layout),"polaroid");
});
