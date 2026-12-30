// Offline, explicit allowlist of committed template assets. No live rooms,
// custom photos, local backdrops, user state, external network, or credentials.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {mkdirSync,writeFileSync} from "node:fs";
import {resolve,join} from "node:path";
const [repo,ref,out,mode]=process.argv.slice(2);
assert.ok(mode===undefined||mode==="--variants","Unknown generation mode");
assert.ok(repo&&ref&&out,"Usage: node generate-platform-covers.mjs <repo> <git-ref> <output-dir>");
const root=resolve(repo),host=createRequire(resolve(root,"frontend/package.json"));
const ts=host("typescript"),{chromium}=host("@playwright/test");
const source="portfolio/sameplace/frontend/src/decor/";
const assets="frontend/public/sameplace-assets/";
const read=path=>execFileSync("git",["show",`${ref}:${path}`],{cwd:root,maxBuffer:8*1024*1024});
function compile(path,deps={}){
  const result=ts.transpileModule(read(source+path).toString("utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS},reportDiagnostics:true,fileName:path});
  assert.ok(!result.diagnostics?.some(d=>d.category===ts.DiagnosticCategory.Error),path);
  const mod={exports:{}};
  new Function("module","exports","require",result.outputText)(mod,mod.exports,name=>{assert.ok(Object.hasOwn(deps,name),`Unexpected dependency ${name}`);return deps[name];});
  return mod.exports;
}
const geo=compile("scene/geometry.ts");
const gazebo=compile("templates/gazebo-v19/layout.ts",{"../../scene/geometry":geo});
const manifest=compile("templates/memory-wall-v11/manifest.ts");
const memory=compile("templates/memory-wall-v11/layout.ts",{"./manifest":manifest});
const allowed={"gazebo-v19":new Set(["wall","table","clock","lamp","catalog","chat","ai","radio","domino","cards","controller"]),"memory-wall-v11":new Set(["wall","shelf","video-frame","catalog","chat","ai","music","sprig"])};
function image(template,asset,rect,w,h,style=""){
  assert.ok(allowed[template]?.has(asset),"Only explicitly reviewed static template assets are permitted");
  const url=`data:image/webp;base64,${read(assets+template+"/"+asset+".webp").toString("base64")}`;
  return `<img alt="" src="${url}" style="position:absolute;left:${rect.x/w*100}%;top:${rect.y/h*100}%;width:${rect.w/w*100}%;height:${rect.h/h*100}%;object-fit:contain;${style}">`;
}
function gazeboCover(capacity,showSlots){
const g=gazebo.gazeboLayout(capacity,showSlots?undefined:0,{width:1600,height:900,zoom:1});
const gArt=(id,r,style="")=>image("gazebo-v19",id,r,1600,900,style);
const gazeboHtml=gArt("wall",{x:0,y:0,w:1600,h:900},"object-fit:cover;")+`<div style="position:absolute;inset:0;background:radial-gradient(ellipse at 50% 22%,#ffc37a24,transparent 48%),linear-gradient(#24150b22,#180c0570)"></div>`+gArt("clock",g.clock,"filter:drop-shadow(0 4px 5px #170c08aa);")+gArt("lamp",g.lamp)+(showSlots?g.slots.map(r=>`<div data-neutral-slot="true" style="position:absolute;left:${r.x/1600*100}%;top:${r.y/900*100}%;width:${r.w/1600*100}%;height:${r.h/900*100}%;display:grid;align-items:end;justify-items:center;overflow:hidden;background:linear-gradient(140deg,#a4aba83b,#4d555557);border-radius:8px 8px 0 0"><svg viewBox="0 0 160 155" style="width:80%;height:95%;opacity:.43" aria-hidden="true"><circle cx="80" cy="39" r="28" fill="#b4b8b5"/><path d="M15 155V119Q15 76 80 76T145 119V155Z" fill="#a3a9a7"/></svg></div>`).join(""):"")+gArt("table",g.table,"object-fit:cover;object-position:center top;filter:brightness(.86) sepia(.13);")+Object.entries(g.objects).map(([id,r])=>gArt(id,r,"filter:drop-shadow(2px 3px 3px #21100688);")).join("");
return gazeboHtml;
}
function memoryCover(capacity){
const m=memory.memoryWallLayout(capacity);
const mArt=(id,r,style="")=>image("memory-wall-v11",id,r,1672,941,style);
const memoryHtml=mArt("wall",{x:0,y:0,w:1672,h:941*.91},"object-fit:fill;")+mArt("shelf",{x:0,y:941*.91,w:1672,h:941*.09},"object-fit:fill;")+mArt("sprig",{x:145,y:18,w:137.52,h:164.16})+m.slots.map(({frame:r})=>`<div data-neutral-slot="true" style="position:absolute;left:${(r.x+r.w*.04)/1672*100}%;top:${(r.y+r.h*.103)/941*100}%;width:${r.w*.91/1672*100}%;height:${r.h*.753/941*100}%;background:linear-gradient(130deg,#c8d1d2,#99b1b6)"></div>`+mArt("video-frame",r,"object-fit:fill;")).join("")+Object.entries(m.shelf).map(([id,r])=>mArt(id,r)).join("");
return memoryHtml;
}
const jobs=mode==="--variants"?[...Array.from({length:5},(_,i)=>[`gazebo_v19-${i+2}`,gazeboCover(i+2,true),"#342820",i+2]),...Array.from({length:9},(_,i)=>[`memory_wall_v11-${i+2}`,memoryCover(i+2),"#adc9d6",i+2])]:[["gazebo_v19",gazeboCover(4,false),"#342820",0],["memory_wall_v11",memoryCover(4),"#adc9d6",4]];
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:640,height:360},deviceScaleFactor:1,reducedMotion:"reduce"});
 let requests=0;
 await page.route("**/*",route=>{requests++;return route.abort();});
 let total=0;
 for(const [name,body,bg,slots] of jobs){
   await page.setContent(`<!doctype html><meta charset="utf-8"><style>body{margin:0}#cover{position:relative;width:640px;height:360px;overflow:hidden;background:${bg}}</style><div id="cover">${body}</div>`);
   await page.evaluate(async()=>{await Promise.all(Array.from(document.images,img=>img.decode()));});
   assert.equal(await page.locator("[data-neutral-slot]").count(),slots,`Neutral slot count: ${name}`);
   const png=await page.locator("#cover").screenshot({type:"png",animations:"disabled"});
   const encoded=await page.evaluate(async url=>{const img=new Image();img.src=url;await img.decode();const canvas=document.createElement("canvas");canvas.width=640;canvas.height=360;canvas.getContext("2d").drawImage(img,0,0);return canvas.toDataURL("image/webp",.88).split(",")[1];},`data:image/png;base64,${png.toString("base64")}`);
   const bytes=Buffer.from(encoded,"base64");assert.equal(bytes.toString("ascii",0,4),"RIFF");assert.equal(bytes.toString("ascii",8,12),"WEBP");assert.ok(bytes.length>1000&&bytes.length<=180000,`Cover size: ${name}: ${bytes.length}`);
   total+=bytes.length;
   assert.ok(total<=1536*1024,"Layered cover aggregate budget exceeded");
   writeFileSync(join(out,`${name}.webp`),bytes);console.log(`${name}.webp: 640x360, ${bytes.length} bytes`);
 }
 assert.equal(requests,0,"No external requests allowed during cover generation");
}finally{await browser.close();}
