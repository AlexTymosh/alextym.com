// Isolated Chromium layout acceptance. Real CSS and geometry, synthetic participants.
// Run after frontend npm ci and Playwright Chromium installation.
import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const {chromium}=requireHost("@playwright/test");
const source=resolve(root,"portfolio/sameplace/frontend/src/decor/templates/memory-wall-v11");
const temp=mkdtempSync(join(tmpdir(),"sameplace-memory-wall-browser-"));
let model,manifest;
try{
 execFileSync(process.execPath,[requireHost.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--skipLibCheck","--outDir",temp,join(source,"layout.ts"),join(source,"manifest.ts")]);
 const req=createRequire(join(temp,"loader.cjs"));model=req("./layout.js");manifest=req("./manifest.js").memoryWall;
}finally{rmSync(temp,{recursive:true,force:true});}
const css=readFileSync(join(source,"memory-wall.module.css"),"utf8");
const assets=resolve(root,"frontend/public/sameplace-assets/memory-wall-v11");
const urls=Object.fromEntries(Object.entries(manifest.assets).map(([id,rel])=>[id,`data:image/webp;base64,${readFileSync(resolve(assets,rel)).toString("base64")}`]));
const rect=r=>Object.entries(model.rectStyle(r)).map(([k,v])=>`${k}:${v}`).join(";");
const img=(id,cls="",style="")=>`<img class="${cls}" src="${urls[id]}" style="${style}" alt="">`;
const opening=manifest.video_frame.opening;
function documentFor(count,zoom,occupied=count){
 const {slots,shelf}=model.memoryWallLayout(count,occupied);
 const frames=slots.map(({frame:r},i)=>`<div class="slot" data-occupied="true" style="${rect(r)}"><div class="frame">${img("video-frame","frameArt")}<div class="placeholder" style="left:${opening[0]*100}%;top:${opening[1]*100}%;width:${opening[2]*100}%;height:${opening[3]*100}%"></div></div><div class="participant" style="--opening-left:${opening[0]*100}%;--opening-top:${opening[1]*100}%;--opening-width:${opening[2]*100}%;--opening-height:${opening[3]*100}%;--footer-top:${(opening[1]+opening[3])*100}%"><div class="person"><div data-memory-media class="media">${i+1}</div><div data-memory-footer><div data-memory-controls>${i===0?"<button>1</button><button>2</button><button>3</button><button>4</button><button>5</button>":""}</div><span data-memory-name>Participant ${i+1}</span></div></div></div></div>`).join("");
 const decor=manifest.decoration_layers.map(d=>{const [x,y,w,h]=d.rect;const style=rect({x,y,w,h});if(!d.photo_id)return img(d.asset,"decoration",style);const o=d.opening;return `<svg class="decoration" style="${style}" viewBox="0 0 ${w} ${h}"><image href="${urls[d.photo_id]}" width="${o.width}" height="${o.height}" transform="matrix(${o.matrix.join(" ")})" preserveAspectRatio="xMidYMid slice"/><image href="${urls[d.asset]}" width="${w}" height="${h}"/></svg>`;}).join("");
 const objects=Object.entries(shelf).map(([id,r])=>`<button class="object" style="${rect(r)}" aria-label="${id}">${img(id)}<span class="objectLabel">${id}</span></button>`).join("");
 return `<!doctype html><style>*{box-sizing:border-box}body{margin:0;font:14px system-ui}button{background:white!important;border:1px solid white!important;min-height:34px!important;}.media{display:grid;place-items:center;background:#607d80;color:white;overflow:hidden}${css}</style><div style="zoom:${zoom}%"><div class="container"><div class="stage">${img("wall","wall")}<div class="decorations">${decor}</div>${img("shelf","shelf")}<div class="slots">${frames}</div><div class="objects">${objects}</div></div></div></div>`;
}
test("V11 live layout stays within scene in desktop, zoom and compact fixtures",async()=>{
 const browser=await chromium.launch({headless:true});
 try{const page=await browser.newPage();for(const [width,count,zoom,occupied] of [[1672,5,100,5],[1366,8,100,8],[1366,3,80,3],[1366,8,140,8],[900,8,100,8],[390,5,100,5],[1672,10,100,10],[1672,6,100,0],[1672,6,100,1],[1672,6,100,2],[1672,6,100,3]]){
  await page.setViewportSize({width,height:941});await page.setContent(documentFor(count,zoom,occupied),{waitUntil:"load"});
  const result=await page.evaluate(()=>{const stage=document.querySelector(".stage").getBoundingClientRect();const bounds=Array.from(document.querySelectorAll(".slot,.object")).map(e=>e.getBoundingClientRect());return {count:document.querySelectorAll(".slot").length,within:bounds.every(r=>r.x>=stage.x-.5&&r.right<=stage.right+.5&&r.y>=stage.y-.5&&r.bottom<=stage.bottom+.5),scroll:document.documentElement.scrollWidth};});
  assert.equal(result.count,occupied);assert.ok(result.within,`${width}/${count}/${zoom}`);assert.ok(result.scroll<=width+1,`${width}/${count}/${zoom} scroll`);assert.equal(await page.locator("button.object").count(),4);
  assert.equal(await page.locator("button.object").first().evaluate(e=>getComputedStyle(e).backgroundColor),"rgba(0, 0, 0, 0)");
  if(occupied){const footer=await page.locator("[data-memory-footer]").first().evaluate(e=>{const frame=e.closest(".slot").querySelector(".frame").getBoundingClientRect(),f=e.getBoundingClientRect(),c=e.querySelector("[data-memory-controls]").getBoundingClientRect(),n=e.querySelector("[data-memory-name]").getBoundingClientRect();return {inside:f.y>=frame.y&&f.bottom<=frame.bottom+1,separate:c.right<=n.x+1,name:getComputedStyle(e.querySelector("[data-memory-name]")).backgroundColor};});assert.ok(footer.inside);assert.ok(footer.separate);assert.equal(footer.name,"rgba(0, 0, 0, 0)");}
 }}finally{await browser.close();}
});
