#!/usr/bin/env node
// Actual React panel shells, header, pin, width and dismissal hooks. Synthetic owner/ports.
import assert from "node:assert/strict";
import {readFileSync,mkdirSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {buildMusicBrowserFixture} from "./music-browser-bundle.mjs";
const root=fileURLToPath(new URL("../../../",import.meta.url)),host=createRequire(resolve(root,"frontend/package.json"));
const {chromium,expect}=host("@playwright/test"),source=resolve(root,"portfolio/sameplace/frontend/src");
const css=["decor/room-radio.module.css","music/music-skin.module.css","music/winamp.module.css","design-system/navigation-chrome.module.css"].map(f=>readFileSync(join(source,f),"utf8")).join("\n");
const bundle=await buildMusicBrowserFixture("panels"),origin="http://127.0.0.1:8796";
const out=resolve(root,".tmp/sameplace-room-ux/UX03-C");mkdirSync(out,{recursive:true});
const report={status:"running",cases:[]};
const browser=await chromium.launch({headless:true});let page;
try{
 const context=await browser.newContext({viewport:{width:1920,height:900},serviceWorkers:"block"});
 await context.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==origin||u.search||r.request().method()!=="GET")return r.abort();
  if(u.pathname==="/bundle.js")return r.fulfill({contentType:"application/javascript; charset=utf-8",body:bundle});
  if(u.pathname==="/style.css")return r.fulfill({contentType:"text/css; charset=utf-8",body:css});
  if(u.pathname==="/mark.svg")return r.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#94c0d0"/></svg>'});
  if(u.pathname!=="/")return r.abort();
  return r.fulfill({contentType:"text/html; charset=utf-8",headers:{"content-security-policy":"script-src 'self'; object-src 'none'; base-uri 'none'"},body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>*{box-sizing:border-box}body{margin:0;font:14px system-ui}#fixture-shell{position:relative;height:100dvh;display:flex;flex-direction:column;background:#66796d;min-width:0}#fixture-shell:fullscreen{width:100%!important;height:100%!important;zoom:1!important}#fixture-stage{position:relative;flex:1;min-height:0;min-width:0;background:#829689}#outside{position:absolute;left:12px;top:70px}textarea{max-width:100%;min-width:0}</style><div id="root"></div><script src="/bundle.js"></script>'});});
 page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));await page.goto(origin+"/");
 const header=page.locator('[data-navigation-header=room]'),visible=page.locator('[data-room-side-panel]:visible'),outside=page.locator("#outside"),stage=page.locator("#fixture-stage");
 const panel=kind=>page.locator(`[data-room-side-panel="${kind}"]`),pin=kind=>panel(kind).locator('[data-room-panel-pin]');
 const selectors={activities:'[data-room-action="activities.open"]',locations:'[data-room-action="locations.open"] button',friends:'button[aria-label="Access fixture"]',chat:'[data-room-action="chat.open"]',assistant:'[data-room-action="assistant.open"]',music:'[data-room-music-toolbar] button[data-music-playing]'};
 const kinds=await page.evaluate(()=>window.panelAcceptance.kinds);assert.deepEqual(kinds,Object.keys(selectors));
 const pass=label=>report.cases.push({label,status:"passed"});
 const configure=change=>page.evaluate(v=>window.panelAcceptance.configure(v),change);
 async function open(kind){const control=header.locator(selectors[kind]);if(!await control.isVisible())await header.locator('[data-compact-group=tools] > button').click();await control.click();await expect(visible).toHaveCount(1);await expect(panel(kind)).toBeVisible();}
 async function none(){await expect(visible).toHaveCount(0);}
 async function close(kind){await panel(kind).getByRole("button",{name:kind==="music"?"Закрыть радио":"Закрыть панель",exact:true}).click();await none();}
 async function setPin(kind){await expect(pin(kind)).toHaveAttribute("aria-pressed","false");await pin(kind).click();await expect(panel(kind)).toHaveAttribute("data-pinned","true");}
 async function bounds(kind,width){await expect.poll(()=>panel(kind).evaluate((el,w)=>{const p=el.getBoundingClientRect(),s=el.closest('[data-room-panel-host=true]'),b=s.getBoundingClientRect(),h=document.querySelector('[data-navigation-header=room]').getBoundingClientRect(),z=b.width/s.offsetWidth||1,right=Math.min(innerWidth,b.right),top=Math.max(0,b.top,h.bottom),bottom=Math.min(innerHeight,b.bottom),available=Math.max(0,right-Math.max(0,b.left));return Math.abs(p.top-top)<=2&&Math.abs(p.bottom-bottom)<=2&&Math.abs(p.right-right)<=2&&Math.abs(p.width-Math.min(w*z,available))<=2&&getComputedStyle(el).borderRadius==="0px";},width)).toBe(true);}
 await expect(header).toHaveAttribute("data-nav-density","wide");
 // All directed replacements: the target starts unpinned and only one panel is visible.
 for(const from of kinds)for(const to of kinds){if(from===to)continue;await open(from);await setPin(from);const before=await stage.boundingBox();await outside.click();await expect(panel(from)).toBeVisible();await open(to);await expect(pin(to)).toHaveAttribute("aria-pressed","false");assert.deepEqual(await stage.boundingBox(),before);await outside.click();await none();pass(`${from} -> ${to}`);}
 console.log("PASS UX03-C: 30 directed panel replacements, pin and single visible owner");
 // Explicit close, Escape, same toolbar toggle and width persistence for each kind.
 for(const kind of kinds){await open(kind);await bounds(kind,396);await setPin(kind);const before=await stage.boundingBox();await panel(kind).getByRole("button",{name:kind==="music"?"Расширить музыкальную панель":"Расширить панель",exact:true}).click();await bounds(kind,640);assert.deepEqual(await stage.boundingBox(),before);await expect(pin(kind)).toHaveAttribute("aria-pressed","true");await close(kind);await open(kind);await bounds(kind,640);await expect(pin(kind)).toHaveAttribute("aria-pressed","false");await panel(kind).getByRole("button",{name:kind==="music"?"Сузить музыкальную панель":"Сузить панель",exact:true}).click();await bounds(kind,396);await setPin(kind);await page.keyboard.press("Escape");await none();await open(kind);await setPin(kind);await header.locator(selectors[kind]).click();await none();pass(`${kind}: width, explicit close, Escape, same action`);}
 // Keyboard-accessible pin and retained chat draft on switching tools.
 await open("chat");const draft=panel("chat").getByRole("textbox",{name:"chat draft"});await draft.fill("retained chat");await pin("chat").focus();await page.keyboard.press("Space");await expect(pin("chat")).toHaveAttribute("aria-pressed","true");await open("music");const musicDraft=panel("music").getByRole("textbox",{name:"music draft"});await musicDraft.fill("retained music");await open("chat");await expect(draft).toHaveValue("retained chat");await open("music");await expect(musicDraft).toHaveValue("retained music");await close("music");pass("keyboard pin and retained chat/music content");
 // Rotation of each scope field revokes the pin, without requiring a component remount.
 for(const kind of ["chat","assistant","music"])for(const field of ["account","room","meeting","location"]){await open(kind);await setPin(kind);await configure({[field]:`${field}-${kind}-next`});await expect(panel(kind)).toBeVisible();await expect(pin(kind)).toHaveAttribute("aria-pressed","false");await outside.click();await none();pass(`${kind}: ${field} boundary`);}
 await open("locations");await setPin("locations");await configure({location:"table"});await none();await open("locations");await expect(pin("locations")).toHaveAttribute("aria-pressed","false");await close("locations");pass("location navigation boundary closes old panel");
 // A busy location operation and an actual native dialog keep their existing priority.
 await open("locations");await configure({blocked:true});await expect(panel("locations").getByRole("button",{name:"Закрыть панель"})).toBeDisabled();await outside.click();await page.keyboard.press("Escape");await expect(panel("locations")).toBeVisible();await configure({blocked:false});await close("locations");pass("busy location guard");
 await open("chat");await panel("chat").getByRole("button",{name:"Open critical dialog"}).click();const critical=page.getByRole("dialog",{name:"Critical fixture"});await expect(critical).toBeVisible();await page.keyboard.press("Escape");await expect(critical).toBeHidden();await expect(panel("chat")).toBeVisible();await page.keyboard.press("Escape");await none();pass("native modal Escape priority");
 await open("music");await setPin("music");await panel("music").getByRole("button",{name:"Настройки музыки",exact:true}).click();const settings=panel("music").getByRole("dialog",{name:"Настройки музыки",exact:true});await expect(settings).toBeVisible();await page.keyboard.press("Escape");await expect(settings).toBeHidden();await expect(pin("music")).toHaveAttribute("aria-pressed","true");await page.keyboard.press("Escape");await none();pass("music settings Escape priority");
 // Actual panel widths and pin geometry in small host, CSS zoom and fullscreen.
 await open("chat");await setPin("chat");for(const zoom of [.8,1,1.4]){await configure({width:1000,zoom});await bounds("chat",396);await expect(pin("chat")).toHaveAttribute("aria-pressed","true");pass(`constrained host zoom ${zoom}`);}
 await configure({width:null,zoom:1});await page.setViewportSize({width:360,height:800});await bounds("chat",396);await expect(pin("chat")).toBeVisible();await panel("chat").screenshot({path:join(out,"chat-mobile.png")});await page.setViewportSize({width:1920,height:900});await expect(header).toHaveAttribute("data-nav-density","wide");await bounds("chat",396);
 await header.locator('[data-fullscreen-control=true]').click();await expect.poll(()=>page.evaluate(()=>document.fullscreenElement?.id)).toBe("fixture-shell");await bounds("chat",396);await expect(pin("chat")).toHaveAttribute("aria-pressed","true");await page.evaluate(()=>document.exitFullscreen());await expect.poll(()=>page.evaluate(()=>document.fullscreenElement===null)).toBe(true);await close("chat");pass("mobile clamp and DOM fullscreen");
 // Only width preferences are persistent; pin is a session-local state.
 const storage=await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith("sameplace:room-panel:")));assert.ok(storage.every(key=>/^sameplace:room-panel:v1:(activities|locations|friends|chat|assistant|music)$/.test(key)),JSON.stringify(storage));
 await open("chat");await setPin("chat");await page.reload();await expect(header).toHaveAttribute("data-nav-density","wide");await none();await open("chat");await expect(pin("chat")).toHaveAttribute("aria-pressed","false");await close("chat");pass("no stored pin after reload");
 assert.deepEqual(errors,[]);report.status="passed";console.log(`PASS UX03-C: ${report.cases.length} integrated panel checks (actual components, synthetic room owner)`);
}catch(error){report.status="failed";report.error=String(error.stack??error);if(page)await page.screenshot({path:join(out,"failure.png")}).catch(()=>{});throw error;}
finally{writeFileSync(join(out,"report.json"),JSON.stringify(report,null,2)+"\n");await browser.close();}
