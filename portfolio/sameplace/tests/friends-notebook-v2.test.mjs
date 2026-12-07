import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const src=resolve(root,"portfolio/sameplace/frontend/src/social");
const host=createRequire(resolve(root,"frontend/package.json"));
const out=mkdtempSync(join(tmpdir(),"sameplace-friends-book-"));
let model;
try{
  execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--outDir",out,join(src,"notebook/photo-layout.ts")]);
  model=createRequire(join(out,"entry.cjs"))("./photo-layout.js");
}finally{rmSync(out,{recursive:true,force:true});}
test("same friend keeps the same physical placement independently of order",()=>{
 const ids=Array.from({length:100},(_,i)=>`friend-${i}`);const a=ids.map(model.photoLayout);assert.deepEqual([...ids].reverse().map(model.photoLayout).reverse(),a);
 assert.deepEqual(model.photoLayout(""),model.photoLayout(""));assert.deepEqual(model.photoLayout("\u0410"),model.photoLayout("\u0410"));
});
test("all photo variations stay within safe limits",()=>{
 const mounts=new Set(),angles=new Set(),sizes=new Set();for(let i=0;i<1000;i++){const p=model.photoLayout(`contact-${i}`);assert.ok(p.angle>=-8&&p.angle<=8);assert.ok(p.scale>=.86&&p.scale<=1.05);assert.ok(p.x>=-4&&p.x<=4&&p.y>=-3&&p.y<=5);assert.ok(p.clip>=15&&p.clip<=65);assert.ok(p.frame>=5&&p.frame<=9);mounts.add(p.mount);angles.add(p.angle);sizes.add(p.scale);}assert.equal(mounts.size,3);assert.ok(angles.size>10&&sizes.size>10);
});
test("local WebP assets are bounded and contain valid RIFF headers",()=>{
 let total=0;for(const name of ["book.webp","paper.webp","clip.webp"]){const b=readFileSync(join(src,"notebook/assets",name));assert.equal(b.toString("ascii",0,4),"RIFF");assert.equal(b.toString("ascii",8,12),"WEBP");total+=b.length;}assert.ok(total<2*1024*1024);
});
test("photo is presentational and notebook animation respects reduced motion",()=>{
 const p=readFileSync(join(src,"notebook/NotebookPhoto.tsx"),"utf8"),css=readFileSync(join(src,"company.module.css"),"utf8");assert.doesNotMatch(p,/roomRequest|Date\.now|Math\.random|useEffect|fetch\(/);assert.match(p,/photoLayout\(id\)/);assert.match(css,/prefers-reduced-motion:reduce/);assert.match(css,/rotateY/);assert.match(css,/@container/);
});
