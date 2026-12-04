import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,mkdtempSync,rmSync,readdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const source=resolve(root,"portfolio/sameplace/frontend/src/decor/templates/memory-wall-v11");
const temp=mkdtempSync(join(tmpdir(),"sameplace-memory-wall-"));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc");
const args=["--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--skipLibCheck","--outDir",temp,join(source,"layout.ts"),join(source,"manifest.ts")];
try{execFileSync(process.execPath,[tsc,...args],{stdio:"pipe"});}catch(error){rmSync(temp,{recursive:true,force:true});throw error;}
const requireOutput=createRequire(join(temp,"loader.cjs"));
const {memoryWallLayout,objectTool,objects,referenceWidth,referenceHeight}=requireOutput("./layout.js");
const {memoryWall}=requireOutput("./manifest.js");
rmSync(temp,{recursive:true,force:true});
const assets=resolve(root,"frontend/public/sameplace-assets/memory-wall-v11");
const intersects=(a,b)=>a.x<b.x+b.w-0.001&&a.x+a.w>b.x+0.001&&a.y<b.y+b.h-0.001&&a.y+a.h>b.y+0.001;
function inside(r){assert.ok(r.x>=0&&r.y>=0&&r.w>0&&r.h>0&&r.x+r.w<=referenceWidth+0.001&&r.y+r.h<=referenceHeight+0.001,JSON.stringify(r));}
test("V11 geometry supports every valid capacity, including original 3-8 compositions",()=>{
 for(let n=2;n<=10;n++){const model=memoryWallLayout(n);assert.equal(model.slots.length,n);const items=[...model.slots.map(s=>s.frame),...Object.values(model.shelf)];for(const r of items)inside(r);for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++)assert.ok(!intersects(items[i],items[j]),`${n}: ${i}, ${j}`);for(const slot of model.slots)assert.ok(Math.abs(slot.frame.w/slot.frame.h-416/283)<0.00001);}
 for(let n=0;n<=10;n++){const model=memoryWallLayout(10,n);assert.equal(model.slots.length,n);for(const {frame,controls} of model.slots){inside(controls);assert.ok(controls.x>=frame.x&&controls.y>=frame.y&&controls.x+controls.w<=frame.x+frame.w&&controls.y+controls.h<=frame.y+frame.h);}}
 assert.equal(memoryWallLayout(6,2).slots.length,2);assert.equal(memoryWallLayout(3,8).slots.length,8);assert.equal(memoryWallLayout(99).slots.length,10);
});
test("V11 opens only existing room tools",()=>{assert.deepEqual(objects.map(id=>objectTool[id]),["activity","chat","assistant","music"]);assert.equal(memoryWall.id,"memory_wall_v11");});
function webpDimensions(data){assert.equal(data.toString("ascii",0,4),"RIFF");assert.equal(data.toString("ascii",8,12),"WEBP");let size;for(let p=12;p+8<=data.length;){const kind=data.toString("ascii",p,p+4),len=data.readUInt32LE(p+4),offset=p+8;assert.ok(offset+len<=data.length);assert.ok(!["EXIF","XMP ","ICCP","ANIM","ANMF"].includes(kind),kind);if(kind==="VP8X")size=[1+data.readUIntLE(offset+4,3),1+data.readUIntLE(offset+7,3)];if(kind==="VP8 ")size=[data.readUInt16LE(offset+6)&0x3fff,data.readUInt16LE(offset+8)&0x3fff];if(kind==="VP8L"){const bits=data.readUInt32LE(offset+1);size=[1+(bits&0x3fff),1+((bits>>>14)&0x3fff)];}p=offset+len+(len%2);}assert.ok(size);return size;}
test("only reduced public photo copies and allowlisted assets ship",()=>{
 const paths=Object.values(memoryWall.assets);assert.equal(paths.length,20);for(const rel of paths)assert.ok(readFileSync(resolve(assets,rel)).length>0);
 const photos=readdirSync(join(assets,"photos")).sort();assert.deepEqual(photos,Array.from({length:6},(_,i)=>`photo-${i+1}.webp`));let total=0;
 for(const name of photos){const bytes=readFileSync(join(assets,"photos",name));total+=bytes.length;const [w,h]=webpDimensions(bytes);assert.ok(w>0&&h>0&&Math.max(w,h)<=180,`${name}: ${w}x${h}`);}
 assert.ok(total<40000);assert.ok(!JSON.stringify(memoryWall).includes("original_filename"));assert.ok(!JSON.stringify(memoryWall).includes("sha256"));
});

test("original caption meaning and decorative symbols are retained without personal names",()=>{assert.equal(memoryWall.captions["photo-3"],"\u043b\u0435\u0442\u043e 2008");assert.equal(memoryWall.captions["photo-4"],"\u041a\u0430\u043c\u0435\u043d\u043d\u0430\u044f \u043c\u043e\u0433\u0438\u043b\u0430");assert.ok(Object.values(memoryWall.captions).every(Boolean));});
