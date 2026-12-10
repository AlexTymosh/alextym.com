import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {createHash} from "node:crypto";
const host=createRequire(new URL("../../../frontend/package.json",import.meta.url));
const ts=host("typescript"),sharp=host("sharp");
const base=new URL("../frontend/src/rooms/catalogue/",import.meta.url);
const names=[...Array.from({length:5},(_,i)=>`gazebo_v19-${i+2}`),...Array.from({length:9},(_,i)=>`memory_wall_v11-${i+2}`)];
const source=readFileSync(new URL("layered-cover.ts",base),"utf8");
const compiled=ts.transpileModule(source,{fileName:"layered-cover.ts",compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true},reportDiagnostics:true});
assert.ok(!compiled.diagnostics?.some(d=>d.category===ts.DiagnosticCategory.Error));
const mod={exports:{}};
new Function("module","exports","require",compiled.outputText)(mod,mod.exports,name=>{
 assert.ok(names.some(id=>name===`./previews/${id}.webp`),`Unexpected asset import: ${name}`);
 return {src:name,width:640,height:360};
});
const {layeredCover}=mod.exports;
test("capacity selects only an explicitly imported artwork variant",()=>{
 for(const name of names){const [asset,capacity]=name.split("-");assert.equal(layeredCover(asset,Number(capacity))?.src,`./previews/${name}.webp`);}
 for(const [asset,capacity] of [["gazebo_v19",7],["gazebo_v19",0],["memory_wall_v11",11],["memory_wall_v11",2.5],["memory_wall_v11","4"],["memory_wall_v11",undefined],["memory_wall_v11",NaN],["__proto__",4],["constructor",4],["https://invalid.example",4],["apartment",4]])assert.equal(layeredCover(asset,capacity),undefined);
});
test("all 14 generated WebP assets decode, fit budget and have distinct pixels",async()=>{
 let total=0;const hashes=new Set(),tiles=[];
 for(const name of names){
  const bytes=readFileSync(new URL(`previews/${name}.webp`,base));
  assert.ok(bytes.length>1000&&bytes.length<=180000,`${name}: invalid size ${bytes.length}`);total+=bytes.length;
  const meta=await sharp(bytes).metadata();assert.equal(meta.format,"webp");assert.equal(meta.width,640);assert.equal(meta.height,360);
  const pixels=await sharp(bytes).removeAlpha().raw().toBuffer();const hash=createHash("sha256").update(pixels).digest("hex");
  assert.ok(!hashes.has(hash),`Duplicate decoded artwork: ${name}`);hashes.add(hash);
  if(process.env.SAMEPLACE_COVER_CONTACT_SHEET){
   const title=name.replace("gazebo_v19","Gazebo").replace("memory_wall_v11","Memory wall").replace("-"," / capacity ");
   const index=tiles.length/2,left=(index%4)*336+8,top=Math.floor(index/4)*210+8;
   tiles.push({input:await sharp(bytes).resize(320,180).png().toBuffer(),left,top});
   tiles.push({input:Buffer.from(`<svg width="320" height="20" xmlns="http://www.w3.org/2000/svg"><text x="4" y="15" font-family="sans-serif" font-size="13" fill="#222">${title}</text></svg>`),left,top:top+180});
  }
 }
 assert.ok(total<=1536*1024,`Aggregate artwork budget exceeded: ${total}`);assert.equal(hashes.size,14);
 if(process.env.SAMEPLACE_COVER_CONTACT_SHEET)await sharp({create:{width:1344,height:840,channels:3,background:"#f1f2f3"}}).composite(tiles).png().toFile(process.env.SAMEPLACE_COVER_CONTACT_SHEET);
 console.log(`Layered cover variants: 14 unique decoded images, ${total} bytes`);
});
test("all platform card consumers pass the current authorized room capacity",()=>{
 const read=path=>readFileSync(new URL(path,base),"utf8");
 assert.match(read("RoomLibrary.tsx"),/<RoomCover interior=\{room\.interior\} published=\{room\.catalogue_cover\} capacity=\{room\.capacity\}\/>/);
 assert.match(read("RoomInspector.tsx"),/<RoomCover interior=\{current\.interior\} published=\{current\.catalogue_cover\} capacity=\{current\.capacity\}\/>/);
 assert.match(read("../RoomTiles.tsx"),/<RoomCover interior=\{interior\} published=\{room\.catalogue_cover\} capacity=\{room\.capacity\}\/>/);
 const cover=read("RoomCover.tsx");assert.match(cover,/layeredCover\(asset,capacity\)/);assert.doesNotMatch(cover,/getUserMedia|LocalBackdrop|TemplateStage|roomRequest|fetch\(/);
});
