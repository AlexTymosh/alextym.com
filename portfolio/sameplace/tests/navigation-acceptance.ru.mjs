// Actual room chrome, game menu, music toolbar and CSS in an isolated browser.
// The game parents are presentation-only fixtures, not mounted game engines.
import assert from "node:assert/strict";
import {readFileSync,mkdirSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {buildMusicBrowserFixture} from "./music-browser-bundle.mjs";
const root=fileURLToPath(new URL("../../../",import.meta.url)),host=createRequire(resolve(root,"frontend/package.json"));
const {chromium,expect}=host("@playwright/test"),postcss=host("postcss"),selectorParser=host("postcss-selector-parser");
const src=resolve(root,"portfolio/sameplace/frontend/src"),read=name=>readFileSync(join(src,name),"utf8");
const shared=["activities/game-chrome.module.css","music/winamp.module.css","design-system/navigation-chrome.module.css"].map(read).join("\n");
const parents={lounge:[],domino:["activities/domino-ui/domino.module.css"],preferans:["activities/preferans-ui/preferans-game.module.css","activities/activity-space.module.css"],oligarch:["activities/oligarch-ui/oligarch.module.css"]};
// Real CSS Modules have distinct namespaces. Namespace the game-parent local classes
// only so its unrelated .header/.drawer rules cannot accidentally style the SDK header.
function parentCSS(name){const ast=postcss.parse(read(name),{from:name});ast.walkRules(rule=>{rule.selector=selectorParser(selectors=>selectors.walkClasses(node=>{node.value=`fixtureHost_${node.value}`;})).processSync(rule.selector);});return ast.toString();}
const styles=Object.fromEntries(Object.entries(parents).map(([name,files])=>[name,files.map(parentCSS).join("\n")+"\n"+shared]));
const bundle=await buildMusicBrowserFixture("navigation");
const origin="http://127.0.0.1:8795",out=resolve(root,".tmp/sameplace-room-ux/UX02-C");mkdirSync(out,{recursive:true});
const report={cases:[],actions:[],status:"running"};
const browser=await chromium.launch({headless:true});
let page;
try{
 const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:"block"});
 await context.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();if(u.pathname==="/bundle.js")return r.fulfill({contentType:"application/javascript; charset=utf-8",body:bundle});if(u.pathname==="/mark.svg")return r.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#94c0d0"/></svg>'});if(u.pathname.endsWith(".css")){const key=u.pathname.slice(1,-4);return Object.hasOwn(styles,key)?r.fulfill({contentType:"text/css; charset=utf-8",body:styles[key]}):r.fulfill({status:404,body:""});}if(u.pathname!=="/")return r.fulfill({status:404,body:""});return r.fulfill({contentType:"text/html; charset=utf-8",body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link id="fixture-style" rel="stylesheet" href="/lounge.css"><style>*{box-sizing:border-box}body{margin:0;font:14px Arial,sans-serif}#root{position:relative;width:100%;min-height:100vh}.loungeFixture{width:100%;min-width:0}#fixture-stage{width:100%;min-width:0}#fixture-shell:fullscreen{width:100%!important;height:100%!important;zoom:1!important}</style><main id="root"></main><script src="/bundle.js"></script>'});});
 page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));await page.goto(origin+"/");
 const header=page.locator('[data-navigation-header="room"]'),shell=page.locator("#fixture-shell");await expect(header).toBeVisible();
 const density=w=>w>=1760?"wide":w>=1280?"medium":w>=900?"standard":w>=640?"compact":"narrow";
 async function configure(change){
  if(change.layout)await page.evaluate(async layout=>{const link=document.getElementById("fixture-style"),url=`/${layout}.css`;if(link.getAttribute("href")===url)return;await new Promise((ok,bad)=>{link.onload=ok;link.onerror=bad;link.href=url;});},change.layout);
  await page.evaluate(c=>window.roomAcceptance.configure(c),change);
  await expect.poll(()=>header.evaluate(el=>el.dataset.navDensity===((w)=>w>=1760?"wide":w>=1280?"medium":w>=900?"standard":w>=640?"compact":"narrow")(el.clientWidth))).toBe(true);
 }
 async function geometry(label,game){
  const measured=await header.evaluate(el=>{const h=el.getBoundingClientRect(),p=el.parentElement,b=p.getBoundingClientRect(),s=getComputedStyle(p),scale=b.width/p.offsetWidth||1;const left=b.left+parseFloat(s.borderLeftWidth)*scale,right=b.right-parseFloat(s.borderRightWidth)*scale;const center=el.querySelector('[data-nav-zone="context"]').getBoundingClientRect();const controls=[...el.querySelectorAll('button,summary,input')].filter(e=>e.checkVisibility()&&e.getClientRects().length).map(e=>({label:e.getAttribute("aria-label")||e.textContent.trim(),box:e.getBoundingClientRect().toJSON()}));return {density:el.dataset.navDensity,clientWidth:el.clientWidth,width:h.width,height:h.height,cssHeight:el.offsetHeight,leftError:Math.abs(h.left-left),rightError:Math.abs(h.right-right),centerError:Math.abs((center.left+center.right-h.left-h.right)/2),outside:controls.filter(({box:x})=>x.left<h.left-1.5||x.right>h.right+1.5||x.top<h.top-1.5||x.bottom>h.bottom+1.5).map(x=>x.label),collisions:controls.flatMap((a,i)=>controls.slice(i+1).filter(c=>Math.min(a.box.right,c.box.right)-Math.max(a.box.left,c.box.left)>1.5&&Math.min(a.box.bottom,c.box.bottom)-Math.max(a.box.top,c.box.top)>1.5).map(c=>[a.label,c.label])),overflow:document.documentElement.scrollWidth-innerWidth,contextVisible:center.width>0};});
  if(game){const layout=await header.evaluate(el=>{const context=el.querySelector('[data-nav-zone="context"]'),identity=el.querySelector('[data-nav-zone="identity"]'),labels=[...context.querySelectorAll('[data-game-label]')];return {secondRow:context.getBoundingClientRect().top>=identity.getBoundingClientRect().bottom-1,labels:labels.length>0&&labels.every(n=>n.checkVisibility()),trigger:context.querySelector('.compactTrigger')?.checkVisibility()};});assert.equal(layout.trigger,false,label);if(["narrow","compact","standard"].includes(measured.density))assert.equal(layout.secondRow,true,label);if(measured.density!=="narrow")assert.equal(layout.labels,true,label);}
  report.cases.push({label,...measured});
  assert.equal(measured.density,density(measured.clientWidth),label);
  assert.ok(measured.leftError<=2&&measured.rightError<=2&&!measured.outside.length&&!measured.collisions.length&&measured.overflow<=2&&measured.cssHeight<=(game&&["narrow","compact","standard"].includes(measured.density)?105:70)&&(!game||measured.contextVisible&&measured.centerError<=2),JSON.stringify({label,measured}));
 }
 async function material(label,opaque=false){
  const result=await header.evaluate(el=>{const cs=getComputedStyle(el),layer=getComputedStyle(el,"::before"),theme=window.fixtureTheme,parse=value=>{const canvas=document.createElement("canvas");canvas.width=canvas.height=1;const ctx=canvas.getContext("2d");ctx.clearRect(0,0,1,1);ctx.fillStyle=value;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data];};return {theme:theme.id,source:theme.source,ink:parse(cs.color),expectedInk:parse(theme.tokens.ink),surface:parse(cs.getPropertyValue("--nav-bg").trim()),expectedSurface:parse(theme.tokens.surface),background:parse(cs.backgroundColor),layer:parse(layer.backgroundColor),layerDisplay:layer.display,filter:layer.backdropFilter,headerFilter:cs.backdropFilter};});
  report.cases.push({label,...result});assert.deepEqual(result.ink,result.expectedInk,label);assert.deepEqual(result.surface,result.expectedSurface,label);assert.equal(result.headerFilter,"none",label);
  if(opaque){assert.equal(result.background[3],255,label);assert.equal(result.filter,"none",label);}else{assert.equal(result.background[3],0,label);assert.ok(Math.abs(result.layer[3]-Math.round(255*.77))<=2&&result.filter==="blur(22px)",JSON.stringify({label,result}));}
 }
 // Every known scene and two site selections: verify computed colors, not just model tokens.
 const scenes=await page.evaluate(()=>window.roomAcceptance.scenes);
 for(const width of [360,1440]){await page.setViewportSize({width,height:900});for(const scene of scenes){for(const site of ["warm","cool"]){await configure({layout:"lounge",scene,site,overlay:width===1440});await material(`${scene}/${site}/${width}`);}await geometry(`lounge/${scene}/${width}`,false);}}
 await configure({overlay:false});
 await configure({scene:"unknown",site:"cool"});await material("unknown scene uses site palette");
 for(const layout of ["domino","preferans","oligarch"]){
  for(const width of [360,639,640,768,899,900,1279,1280,1440,1759,1760,1920]){await page.setViewportSize({width,height:900});await configure({layout,site:"blue",width:null,zoom:100});await geometry(`${layout}/${width}`,true);}
  // Constrained host and physical CSS zoom: use the actual parent, not viewport assumptions.
  await page.setViewportSize({width:1920,height:900});for(const zoom of [80,100,140]){await configure({layout,width:1000,zoom});await geometry(`${layout}/host1000/zoom${zoom}`,true);}
  await configure({width:null,zoom:100});await material(`${layout}/computed palette`);
  await header.screenshot({path:join(out,`${layout}-1920.png`)});
 }
 await configure({layout:"domino",presentation:"recovery"});await material("domino recovery");
 await configure({layout:"preferans",presentation:"waiting"});await material("preferans waiting");
 await configure({layout:"lounge",presentation:"blocked",scene:"gazebo_v19",site:"neutral"});await material("blocked uses site");
 await configure({presentation:null,scene:"gazebo_v19",reduced:true});await material("user reduced effects",true);
 await configure({reduced:false});
 // Media accessibility modes via Chromium CDP. No operating-system changes.
 const cdp=await context.newCDPSession(page);await cdp.send("Emulation.setEmulatedMedia",{features:[{name:"prefers-contrast",value:"more"}]});assert.equal(await page.evaluate(()=>matchMedia("(prefers-contrast: more)").matches),true);await material("OS more contrast",true);await cdp.send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-transparency",value:"reduce"}]});
 assert.equal(await page.evaluate(()=>matchMedia("(prefers-reduced-transparency: reduce)").matches),true);await material("OS reduced transparency",true);await cdp.send("Emulation.setEmulatedMedia",{features:[{name:"forced-colors",value:"active"}]});const forced=await header.evaluate(el=>({active:matchMedia("(forced-colors: active)").matches,filter:getComputedStyle(el,"::before").backdropFilter,display:getComputedStyle(el,"::before").display}));assert.deepEqual(forced,{active:true,filter:"none",display:"none"});report.cases.push({label:"forced colors",...forced});await cdp.send("Emulation.setEmulatedMedia",{features:[]});await material("glass restored");await cdp.detach();
 // Real controls: compact menu, nested game drawer, music and volume remain actionable.
 await page.setViewportSize({width:768,height:900});await configure({layout:"domino",width:null,zoom:100});const game=header.locator('[data-compact-group="context"]');
 await expect(game.locator(".compactTrigger")).toBeHidden();await expect(game.locator(".compactContent")).toBeVisible();await game.getByRole("button",{name:"Настройки игровой области",exact:true}).click();await game.getByRole("button",{name:"Настройки",exact:true}).click();await page.keyboard.press("Escape");await expect(game.locator("[data-game-drawer]")).toHaveCount(0);
 await header.locator('[data-compact-group="tools"] .compactTrigger').click();await header.locator('[data-room-action="chat.open"]').click();
 const music=header.locator('[data-room-music-toolbar] button[data-music-playing]');await music.click();await expect(music).toHaveAttribute("aria-expanded","true");
 await page.setViewportSize({width:1440,height:900});await configure({});await expect(music).toHaveAttribute("aria-expanded","true");await expect(music).toHaveAttribute("data-music-playing","true");const slider=header.locator('[data-room-music-toolbar] input');await slider.focus();await slider.press("End");await expect(slider).toHaveValue("100");
 // UX04-B: one shared clef, no independent dot, no dependence on local audio settings.
 const glyph=music.locator('[data-music-clef=true]');await expect(glyph).toHaveCount(1);
 const measureIndicator=()=>music.evaluate(el=>{const svg=el.querySelector("svg"),path=svg.querySelector("[data-music-clef]"),s=getComputedStyle(svg);return {playing:el.dataset.musicPlaying,stroke:getComputedStyle(path).stroke,animation:s.animationName,duration:s.animationDuration,halo:getComputedStyle(el).animationName,haloDuration:getComputedStyle(el).animationDuration,filter:s.filter,dot:getComputedStyle(el,"::after").content,description:el.getAttribute("aria-description"),box:el.getBoundingClientRect().toJSON()};});
 const active=await measureIndicator();assert.equal(active.playing,"true");assert.equal(active.stroke,await page.evaluate(()=>{const c=document.createElement("canvas").getContext("2d");c.fillStyle=window.fixtureTheme.tokens.accent;c.fillRect(0,0,1,1);return `rgb(${[...c.getImageData(0,0,1,1).data].slice(0,3).join(", ")})`;}));assert.equal(active.animation,"roomClefGlow");assert.equal(active.duration,"3.2s");assert.equal(active.halo,"roomPlaybackHalo");assert.equal(active.haloDuration,"2.2s");assert.equal(active.dot,"none");assert.ok(active.description.includes("воспроизводится"));
 const localMute=header.locator('[data-room-music-toolbar]>button[aria-pressed]');
 await localMute.click();await expect(localMute).toHaveAttribute("aria-pressed","true");await slider.focus();await slider.press("Home");await expect(slider).toHaveValue("0");
 const muted=await measureIndicator();assert.equal(muted.playing,"true");assert.equal(muted.stroke,active.stroke);assert.equal(muted.animation,active.animation);assert.deepEqual(muted.box,active.box);
 await localMute.click();await slider.focus();await slider.press("End");
 await page.emulateMedia({reducedMotion:"reduce"});const reducedMotion=await measureIndicator();assert.equal(reducedMotion.animation,"none");assert.equal(reducedMotion.halo,"none");assert.equal(reducedMotion.filter,"none");assert.equal(reducedMotion.stroke,active.stroke);
 await page.emulateMedia({reducedMotion:"no-preference"});await configure({reduced:true});const reducedUser=await measureIndicator();assert.equal(reducedUser.animation,"none");assert.equal(reducedUser.stroke,active.stroke);await configure({reduced:false});
 await page.emulateMedia({forcedColors:"active"});const forcedIndicator=await measureIndicator();assert.equal(forcedIndicator.animation,"none");assert.equal(forcedIndicator.filter,"none");assert.equal(forcedIndicator.playing,"true");await page.emulateMedia({forcedColors:"none"});
 const fixtureToggle=page.getByRole("button",{name:"Toggle fixture music",exact:true});await fixtureToggle.click();await expect(music).toHaveAttribute("data-music-playing","false");const stopped=await measureIndicator();assert.equal(stopped.animation,"none");assert.equal(stopped.halo,"none");assert.equal(stopped.filter,"none");assert.equal(stopped.dot,"none");assert.notEqual(stopped.stroke,active.stroke);assert.ok(stopped.description.includes("не воспроизводится"));assert.deepEqual(stopped.box,active.box);
 await fixtureToggle.click();await expect(music).toHaveAttribute("data-music-playing","true");const resumed=await measureIndicator();assert.equal(resumed.animation,active.animation);assert.equal(resumed.stroke,active.stroke);
 report.musicIndicator={active,muted,reducedMotion,reducedUser,forcedColors:forcedIndicator,stopped,resumed};
 console.log("PASS UX04-B: shared clef, authoritative playing indicator, mute/volume independence, reduced effects, no dot or geometry shift");
 await header.locator("[data-fullscreen-control=true]").click();await expect.poll(()=>page.evaluate(()=>document.fullscreenElement?.id)).toBe("fixture-shell");await configure({});await geometry("fullscreen",true);await page.evaluate(()=>document.exitFullscreen());await expect.poll(()=>page.evaluate(()=>document.fullscreenElement===null)).toBe(true);
 await header.locator('[data-room-action="room.exit"]').click();report.actions=await page.evaluate(()=>window.roomAcceptance.actions);for(const action of ["settings","chat","music","fullscreen","exit"])assert.ok(report.actions.includes(action),action);
 assert.deepEqual(errors,[]);report.status="passed";console.log(`PASS UX02-C: ${report.cases.length} computed palette/geometry cases, real SDK controls, accessibility and DOM fullscreen (synthetic host).`);
} catch(error){report.status="failed";report.error=String(error.stack??error);if(page)await page.screenshot({path:join(out,"failure.png"),fullPage:false}).catch(()=>{});throw error;}
finally{writeFileSync(join(out,"report.json"),JSON.stringify(report,null,2)+"\n");await browser.close();}
