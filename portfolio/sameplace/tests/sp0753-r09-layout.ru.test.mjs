import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(new URL("../../../frontend/package.json",import.meta.url));
const {chromium}=require(process.env.SAMEPLACE_LAYOUT_PLAYWRIGHT||"@playwright/test");
const read=path=>readFileSync(new URL(`../frontend/src/activities/${path}`,import.meta.url),"utf8");
const table=read("preferans-ui/preferans-table.module.css");
const marker="/* r09: status is a dedicated band, not an overlay whose inset depends on cards. */";
assert.ok(table.includes(marker));
const css=read("ui/game-ui.module.css")+table.slice(table.indexOf(marker));
// Relevant pre-r09 layout and cascade constraints. Isolated fixture, not a live room.
const base="*{box-sizing:border-box} body{margin:0;font:15px system-ui;background:#343e38;color:#fff} .table{container-type:inline-size;--play-height:500px;height:500px;width:100%} .center{display:flex;flex-direction:column;gap:.3rem;align-items:center;min-width:0}.table[data-playing=\"true\"] .center{container-type:size;height:52%;min-height:0;justify-content:center}.table[data-playing=\"true\"] .trickField{width:min(100%,calc(var(--play-height)*.5635),100cqh,776.25px);height:auto;aspect-ratio:1;flex:none;max-height:100%;isolation:isolate}.trickField{display:grid;border:6px solid #99734b;border-radius:50%;grid-template-columns:1fr 1fr 1fr;grid-template-rows:1fr 1fr;place-items:center;box-sizing:border-box}.table .handColumn{width:100%;max-width:100%;display:flex;flex-direction:column;align-items:stretch}.table .handColumn .decision{width:100%;max-width:none;margin:0}.table .bidGroups,.table .bidGroups>div,.table .bidSuits{display:flex;flex-wrap:wrap;gap:.25rem}.table .bidGroups button[type=\"button\"]{min-height:2.843375rem}.table .bidGroups .bidSuits button[data-bid-tone=\"suit\"]{height:2.5590375rem;min-height:2.5590375rem;padding-block:.12rem}.table .bidGroups .bidSuits button[data-no-trump=\"true\"]{font-size:1.4375em}.table .decision button{font-size:inherit}.table .counterDisplay{display:grid;gap:.35rem;width:100%}.table .counterDigits{font-size:clamp(1.3rem,5cqh,3.5rem)} .gameButtons{display:flex;flex-wrap:wrap;justify-content:center;gap:5px}.table[data-playing=\"true\"] .handColumn>.decision{max-height:38%;overflow:auto}.card{height:65px;width:45px;background:ivory;border:1px solid #aaa;color:#151515}.hand{display:flex;margin-top:4px}.table .handColumn{width:65%;margin-left:auto}";
const html="<div class=\"table\" data-playing=\"true\"><div class=\"center\"><div class=\"status\" data-table-status=\"true\" data-status-kind=\"game\"><div class=\"statusContent\">Ход за тобой · Торговля</div></div><div class=\"trickField\"><span class=\"card\">♠</span><span class=\"card\">♥</span><span class=\"card\">♣</span></div></div><div class=\"handColumn\"><div class=\"decision\"><div class=\"actionBar\" data-hand-action-bar=\"true\"><div class=\"gameButtons\" data-hand-action-group=\"true\"><button type=\"button\" data-hand-action-icon=\"true\">↶</button><button type=\"button\" data-hand-action-icon=\"true\">◎</button><button type=\"button\">Все мои!</button></div><div class=\"gameButtons\" data-hand-action-group=\"true\"><button type=\"button\">Предложить</button><button type=\"button\">ещё +1 взятку</button><button type=\"button\">ещё +2 взятки</button><button type=\"button\">ещё +3 взятки</button><button type=\"button\">ещё +4 взятки</button></div><div class=\"bidPanel\"><div class=\"bidGroups\"><div><button type=\"button\">6</button><span class=\"bidSuits\"><button type=\"button\" data-bid-tone=\"suit\">♥</button><button type=\"button\" data-bid-tone=\"suit\" data-no-trump=\"true\">БК</button></span></div></div></div></div></div><div class=\"hand\"><span class=\"card\">К♠</span><span class=\"card\">9♠</span></div></div></div>";
test("r09 isolated layout at four viewport widths and four zoom levels",{timeout:60000},async()=>{
 const browser=await chromium.launch(process.env.SAMEPLACE_LAYOUT_CHROMIUM?{executablePath:process.env.SAMEPLACE_LAYOUT_CHROMIUM}:{ });
 try{
  const page=await browser.newPage();
  for(const width of [360,768,1280,1920])for(const zoom of [.8,1,1.2,1.4]){
   const scope=`${width}px @ ${zoom*100}%`;
   await page.setViewportSize({width,height:800});
   await page.setContent(`<style>${base}${css}</style>${html}`);
   await page.locator(".table").evaluate((el,z)=>el.style.zoom=String(z),zoom);
   const m=await page.evaluate(()=>{const q=s=>document.querySelector(s),r=e=>e.getBoundingClientRect().toJSON();return {status:r(q('[data-table-status]')),field:r(q('.trickField')),bar:r(q('.actionBar')),hand:r(q('.hand')),buttons:Array.from(q('.actionBar').querySelectorAll('button')).map(r),scroll:q('.actionBar').scrollWidth,client:q('.actionBar').clientWidth};});
   assert.ok(Math.max(...m.buttons.map(b=>b.y))-Math.min(...m.buttons.map(b=>b.y))<1,scope+" row");
   assert.ok(Math.max(...m.buttons.map(b=>b.height))-Math.min(...m.buttons.map(b=>b.height))<1,scope+" equal heights");
   assert.ok(m.buttons.slice(0,2).every(b=>Math.abs(b.width-b.height)<1),scope+" square icons");
   assert.ok(Math.abs(m.bar.x-m.hand.x)<1,scope+" aligned to hand");
   assert.ok(Math.abs(m.field.width-m.field.height)<1,scope+" round field");
   assert.ok(m.status.bottom<=m.field.top+1,scope+" status not overlapping field");
   await page.locator('.statusContent').evaluate(el=>el.textContent='Игрок внезапно вышел из комнаты. Дайте ему время на возвращение.');
   const rect=await page.locator('[data-table-status]').boundingBox();
   assert.ok(rect&&Math.abs(rect.y-m.status.y)<1&&Math.abs(rect.height-m.status.height)<1,scope+" fixed status band");
   if(m.scroll>m.client){await page.locator('.actionBar').evaluate(el=>el.scrollLeft=el.scrollWidth);assert.ok(await page.locator('.actionBar').evaluate(el=>el.scrollLeft)>0,scope+" overflow access");}
  }
  await page.locator('.actionBar').evaluate(el=>{el.innerHTML='<dialog><button type="button">OK</button></dialog>';el.querySelector('dialog').showModal();});
  assert.ok(await page.locator('dialog').isVisible(),"native modal remains available when normal actions are empty");
 }finally{await browser.close();}
});
