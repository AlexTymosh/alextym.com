// Real Chromium hit testing against production CSS; synthetic DOM, not authenticated React.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {resolve,join} from "node:path";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const src=resolve(root,"portfolio/sameplace/frontend/src");
const host=createRequire(resolve(root,"frontend/package.json"));
const sheet=(name,prefix)=>readFileSync(join(src,name),"utf8").replace(/\.([A-Za-z_][\w-]*)/g,(_,name)=>`.${prefix}_${name}`);
const css=sheet("rooms/rooms.module.css","r")+"\n"+sheet("design-system/hub.module.css","h")+"\n"+sheet("design-system/platform.module.css","p");
const html=(scheme,mode,scale)=>`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}*{box-sizing:border-box}${css}</style><section class="r_shell h_hub" data-palette="warm" data-social-hub="true" data-hub-scheme="${scheme}" data-hub-mode="${mode}"><main class="r_content" style="zoom:${scale/100}"><section class="h_roomCollection" data-view="grid"><article class="h_card" data-room-entry="true"><div class="h_preview" style="background:var(--hub-raised)"></div><div class="h_cardBody"><div class="h_cardHeading"><h3>Room fixture</h3><div class="h_cardTools"><button id="favourite" class="h_iconButton" type="button">Star</button><details class="h_cardMenu"><summary aria-label="Actions">...</summary><div class="h_menuPopup"><button id="inspect" type="button">Inspect</button></div></details></div></div><p class="h_meta">Room details</p><a id="enter" class="h_primary h_enterRoom" href="#entered">Enter</a></div></article></section><section class="p_experiencePanel"><div class="p_calendarToolbar"><h3>Calendar</h3><div class="p_experienceActions"><button class="p_button" type="button" data-platform-control="true" data-variant="primary">Create</button></div></div><div class="p_calendarScroll"><div class="p_calendarGrid" data-view="week">${Array.from({length:7},(_,i)=>`<div class="p_calendarCell"><button class="p_calendarDate" type="button">${i+1}</button><button class="p_calendarChip" type="button"><span>12:00</span>Long event name for fixture</button></div>`).join("")}</div></div><button class="p_calendarAgenda" type="button"><span><strong>Agenda entry</strong><small>12:00 to 13:00</small></span><span class="p_badge">Accepted</span></button></section></main></section>`;
const {chromium}=host("@playwright/test");
const browser=await chromium.launch({headless:true});let count=0;
try{
 const page=await browser.newPage({reducedMotion:"reduce"});
 for(const width of [320,390,768,1366])for(const scale of [80,100,140])for(const mode of ["light","dark"]){
   await page.setViewportSize({width,height:900});await page.setContent(html("turquoise",mode,scale));
   await page.evaluate(()=>{window.hits={enter:0,star:0,inspect:0};document.querySelector("#enter").addEventListener("click",e=>{e.preventDefault();window.hits.enter++;});document.querySelector("#favourite").addEventListener("click",()=>window.hits.star++);document.querySelector("#inspect").addEventListener("click",()=>window.hits.inspect++);});
   // Clicking the image/title uses native link hit-testing; it must not click card tools.
   for(const selector of [".h_preview",".h_cardHeading h3",".h_meta","#enter"]){const locator=page.locator(selector);await locator.scrollIntoViewIfNeeded();const box=await locator.boundingBox();assert.ok(box,selector);await page.mouse.click(box.x+box.width/2,box.y+box.height/2);}
   assert.deepEqual(await page.evaluate(()=>window.hits),{enter:4,star:0,inspect:0},`room entry ${width}/${scale}/${mode}`);
   await page.locator("#favourite").click();await page.locator(".h_cardMenu summary").click();await page.locator("#inspect").click();
   assert.deepEqual(await page.evaluate(()=>window.hits),{enter:4,star:1,inspect:1},`card tools ${width}/${scale}/${mode}`);
   await page.locator(".h_cardMenu summary").click();await page.locator("#enter").focus();await page.keyboard.press("Enter");assert.equal(await page.evaluate(()=>window.hits.enter),5);
   const geometry=await page.evaluate(()=>{const q=s=>document.querySelector(s),rect=s=>q(s).getBoundingClientRect();return {overflow:document.documentElement.scrollWidth-innerWidth,grid:rect(".p_calendarScroll").right<=innerWidth+2,agenda:rect(".p_calendarAgenda").right<=innerWidth+2};});
   assert.ok(geometry.overflow<=2&&geometry.grid&&geometry.agenda,JSON.stringify({width,scale,mode,geometry}));count++;
 }
 console.log(`Platform Experience CSS/interaction fixture: ${count}/${count} passed; synthetic DOM only.`);
}finally{await browser.close();}
