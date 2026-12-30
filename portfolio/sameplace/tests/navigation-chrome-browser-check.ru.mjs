#!/usr/bin/env node
// Actual React component and owned stylesheet. No authenticated app, game engine, network or media.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {join,resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const host=createRequire(resolve(root,"frontend/package.json"));
const {chromium,expect}=host("@playwright/test"),ts=host("typescript"),source=resolve(root,"portfolio/sameplace/frontend/src");
const modules={};
for(const [key,pkg,file] of [['react','react','react.production.js'],['react/jsx-runtime','react','react-jsx-runtime.production.js'],['react-dom','react-dom','react-dom.production.js'],['react-dom/client','react-dom','react-dom-client.production.js']])modules[key]=readFileSync(join(dirname(host.resolve(`${pkg}/package.json`)),"cjs",file),"utf8");
const domRequire=createRequire(host.resolve("react-dom/client"));modules.scheduler=readFileSync(join(dirname(domRequire.resolve("scheduler/package.json")),"cjs","scheduler.production.js"),"utf8");
for(const file of ["design-system/NavigationChrome.ru.tsx","design-system/RoomSidePanel.ru.tsx","design-system/room-panel-geometry.ts","social/RoomIcon.tsx"]){const result=ts.transpileModule(readFileSync(join(source,file),"utf8"),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});assert.equal(result.diagnostics.length,0,file);modules[file.replace(/\.tsx?$/,"")]=result.outputText;}
modules["design-system/navigation-chrome.module.css"]="exports.default=new Proxy({}, {get:(_o,n)=>n});";
modules["next/image"]='exports.default=({src,...props})=>require("react").createElement("img",{...props,src:"/mark.svg"});';
modules["next/link"]='exports.default=props=>require("react").createElement("a",props);';
modules["room-transport"]='exports.ROOM_ROOT="/portfolio/sameplace";';
modules["social/helpers"]='exports.t=key=>({"retro.home":"Home","retro.navigation":"Navigation","retro.places":"Локации","retro.friends":"Друзья","retro.games":"Игры","retro.calendar":"Календарь","foundation.motto":"Место встречи изменить нельзя","company.zoom_out":"Уменьшить","company.zoom_in":"Увеличить","company.zoom_reset":"Сбросить","ui.account_settings":"Профиль Same Place","auth.logout":"Выйти из аккаунта","retro.fullscreen":"Полный экран","ui.exit_room":"Выйти из комнаты"}[key]||key);';
const factories=Object.entries(modules).map(([id,code])=>`${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n");
const bundle=`(()=>{const process={env:{NODE_ENV:"production"}},factories={${factories}},cache={};function load(id,from=""){if(id.startsWith(".")){const parts=from.split("/").slice(0,-1);for(const p of id.split("/")){if(p==="..")parts.pop();else if(p!==".")parts.push(p);}id=parts.join("/");}if(cache[id])return cache[id].exports;if(!Object.hasOwn(factories,id))throw Error("Unexpected module: "+id);const module={exports:{}};cache[id]=module;factories[id](module,module.exports,dep=>load(dep,id));return module.exports;}const React=load("react"),h=React.createElement,root=load("react-dom/client").createRoot(document.getElementById("root")),{PlatformHeader,RoomHeader,RoomScaleControls}=load("design-system/NavigationChrome.ru"),{RoomSidePanel,useRoomPanelGeometry}=load("design-system/RoomSidePanel.ru");let theme="blue",scale=100,page="places",room=false,panelOpen=false;window.actions=[];function action(name){window.actions.push(name);}function RoomFixture({header}){const shell=React.useRef(null),main=React.useRef(null);useRoomPanelGeometry(shell,main);return h("div",{ref:shell,style:{position:"relative",height:"80vh",background:"#798779",display:"flex",flexDirection:"column"}},header,h("div",{ref:main,"data-room-panel-host":"true",style:{position:"relative",flex:1}},h("div",{id:"scene",style:{height:"100%",background:"#849483"}},"Room fixture"),h(RoomSidePanel,{kind:"chat",title:"Chat fixture",open:panelOpen,onClose:()=>{panelOpen=false;render();},conversation:true},h("section",{style:{display:"flex",flexDirection:"column",height:"100%"}},h("div",{style:{flex:"1",overflow:"auto",minHeight:0}},"History"),h("textarea",{"aria-label":"Draft"})))));}function render(){const header=room?h(RoomHeader,{theme,social:false,title:"ДОМИНО · версия «Испания-2023»",context:h("button",{className:"control","aria-label":"Game context"},"⚙"),locations:h("button",{className:"control","aria-label":"Locations",onClick:()=>action("locations")},"⌖"),activities:{run:()=>action("activities")},assistant:{run:()=>action("assistant")},chat:{run:()=>{action("chat");panelOpen=true;render();}},preferences:h(RoomScaleControls,{scale,onScale:v=>{scale=v;render();},onFullscreen:()=>action("fullscreen")}),music:h("button",{className:"control","aria-label":"Music",onClick:()=>action("music")},"♫"),exit:()=>action("exit")}):h(PlatformHeader,{theme,signedIn:true,page,onNavigate:p=>{page=p;action(p);render();},appearance:h("details",null,h("summary",{"aria-label":"Palette"},"◈"),h("div",{style:{position:"absolute",background:"white"}},"Theme fixture")),scale,onScale:v=>{scale=v;render();},onFullscreen:()=>action("fullscreen"),accountName:"Owner Long Name",busy:false,onLogout:e=>{e.preventDefault();action("logout");},notifications:h("button",{onClick:()=>action("notifications"),"aria-label":"Notifications"},"◉")});load("react-dom").flushSync(()=>root.render(room?h(RoomFixture,{header}):header));}window.setTheme=t=>{theme=t;render();};window.setRoom=v=>{room=v;render();};render();})();`;
const css=readFileSync(join(source,"design-system/navigation-chrome.module.css"),"utf8");
const browser=await chromium.launch({headless:true});
try{
 const context=await browser.newContext({viewport:{width:1440,height:800},serviceWorkers:"block"});const origin="http://127.0.0.1:8794";
 await context.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();if(u.pathname==="/bundle.js")return r.fulfill({contentType:"application/javascript; charset=utf-8",body:bundle});if(u.pathname==="/style.css")return r.fulfill({contentType:"text/css",body:css});if(u.pathname==="/mark.svg")return r.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#94c0d0"/></svg>'});return r.fulfill({contentType:"text/html; charset=utf-8",body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>body{margin:0;background:white;font:14px system-ui}*{box-sizing:border-box}#root{position:relative;height:80vh}</style><main id="root"></main><script src="/bundle.js"></script>'});});
 const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));await page.goto(origin+"/");
 const header=page.locator('[data-navigation-header="platform"]');await expect(header).toBeVisible();
 await expect(header.locator('[data-nav-notifications=true]')).toBeVisible();
 await header.locator('[data-nav-notifications=true] button').click();assert.ok((await page.evaluate(()=>window.actions)).includes("notifications"));
 await header.locator("[data-fullscreen-control=true]").click();assert.ok((await page.evaluate(()=>window.actions)).includes("fullscreen"));
 await header.getByRole("link",{name:"Друзья",exact:true}).click();await expect(header.getByRole("link",{name:"Друзья",exact:true})).toHaveAttribute("aria-current","page");
 await header.locator(".zoomDesktop").getByRole("button",{name:"Увеличить",exact:true}).click();await expect(header.locator(".zoomDesktop").getByRole("button",{name:"Сбросить",exact:true})).toHaveText("110%");
 await header.locator(".account summary").click();await expect(header.getByRole("link",{name:"Вернуться на ALEXTYM.COM",exact:true})).toBeVisible();await expect(header.getByRole("link",{name:"Профиль Same Place",exact:true})).toBeVisible();await header.getByRole("button",{name:"Выйти из ALEXTYM.COM",exact:true}).click();assert.ok((await page.evaluate(()=>window.actions)).includes("logout"));await header.locator(".account summary").click();
 const themes=["warm","cool","dark","neutral","green","blue","turquoise","lime"];
 let count=0;
 for(const width of [320,360,390,768,900,1024,1199,1200,1366,1920])for(const theme of themes){
   await page.setViewportSize({width,height:800});await page.evaluate(t=>window.setTheme(t),theme);
   const g=await header.evaluate(el=>{const b=el.getBoundingClientRect(),zones=[...el.children].map(e=>e.getBoundingClientRect()),controls=[...el.querySelectorAll('a,button,summary')].filter(e=>e.getClientRects().length&&e.checkVisibility());return {width:b.width,height:b.height,overflow:document.documentElement.scrollWidth-innerWidth,overlap:zones.some((r,i)=>i&&zones[i-1].right>r.left+1),controls:controls.every(e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1;}),rows:controls.filter(e=>!e.closest('.popup')).every(e=>{const r=e.getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.bottom+1;})};});
   assert.ok(g.overflow<=1&&!g.overlap&&g.controls&&g.rows&&g.height<=60,JSON.stringify({width,theme,g}));count++;
 }
 await page.setViewportSize({width:390,height:844});await header.locator(".zoomCompact summary").click();await header.locator(".zoomCompact").getByRole("button",{name:"Увеличить",exact:true}).click();await expect(header.locator(".zoomCompact").getByRole("button",{name:"Сбросить",exact:true})).toHaveText("120%");
 await page.evaluate(()=>window.setRoom(true));const room=page.locator('[data-navigation-header="room"]');await expect(room).toBeVisible();await expect(header).toHaveCount(0);
 const sizes=[[320,"narrow"],[360,"narrow"],[390,"narrow"],[640,"compact"],[768,"compact"],[900,"standard"],[1024,"standard"],[1280,"medium"],[1440,"medium"],[1760,"wide"],[1920,"wide"]];
 for(const [width,density] of sizes){
   await page.setViewportSize({width,height:800});await expect(room).toHaveAttribute("data-nav-density",density);
   const geometry=await room.evaluate(el=>{
     const h=el.getBoundingClientRect(),host=el.parentElement.getBoundingClientRect(),zones=[...el.children].map(x=>x.getBoundingClientRect());
     const center=zones[1],common=zones[2],identity=zones[0];
     const controls=[...el.querySelectorAll("button,summary")].filter(x=>x.getClientRects().length&&x.checkVisibility());
     const inside=controls.every(x=>{const b=x.getBoundingClientRect();return b.left>=h.left-1&&b.right<=h.right+1&&b.top>=h.top-1&&b.bottom<=h.bottom+1;});
     return {width:h.width,host:host.width,centerError:Math.abs((center.left+center.right-h.left-h.right)/2),inside,overlap:identity.right>common.left+1||center.top<common.bottom-1&&(center.right>common.left+1||center.left<identity.right-1),scroll:document.documentElement.scrollWidth-innerWidth};
   });
   assert.ok(Math.abs(geometry.width-geometry.host)<=1&&geometry.centerError<=1.5&&geometry.inside&&!geometry.overlap&&geometry.scroll<=1,JSON.stringify({width,density,geometry}));
 }
 // A wide viewport with a narrow host must choose compact controls from host width.
 await page.locator("#root").evaluate(el=>{el.style.width="768px";});await expect(room).toHaveAttribute("data-nav-density","compact");
 await page.locator("#root").evaluate(el=>{el.style.width="";});await expect(room).toHaveAttribute("data-nav-density","wide");
 await page.setViewportSize({width:390,height:844});await expect(room).toHaveAttribute("data-nav-density","narrow");
 console.log("PASS UX02-B: 11 actual React header widths and constrained host, centered context and no collisions");

 const expected=["locations.open","activities.open","assistant.open","chat.open","memories.open","music.controls","room.exit"];assert.deepEqual(await room.locator("[data-room-action]").evaluateAll(els=>els.map(e=>e.dataset.roomAction)),expected);
 await room.locator('[data-compact-group="tools"] > button').click();await room.locator('[data-room-action="chat.open"]').click();
 const side=page.locator('[data-room-side-panel=chat]');await expect(side).toBeVisible();
 await page.setViewportSize({width:1440,height:800});await expect.poll(async()=>{const a=await room.boundingBox(),b=await side.boundingBox();return !!a&&!!b&&b.y>=a.y+a.height&&Math.abs(b.width-396)<2;}).toBe(true);
 await side.getByRole("textbox",{name:"Draft"}).fill("retained draft");const before=await page.locator("#scene").boundingBox();await side.getByRole("button",{name:"Расширить панель"}).click();await expect.poll(async()=>Math.round((await side.boundingBox()).width)).toBe(640);assert.deepEqual(await page.locator("#scene").boundingBox(),before);await expect(side.getByRole("textbox",{name:"Draft"})).toHaveValue("retained draft");
 // UX03-A: measure the actual panel against its stage, not the viewport alone.
 async function panelFits(width){
   await expect.poll(()=>side.evaluate((el,w)=>{const p=el.getBoundingClientRect(),stage=el.closest('[data-room-panel-host=true]'),s=stage.getBoundingClientRect(),h=document.querySelector('[data-navigation-header=room]').getBoundingClientRect(),z=s.width/stage.offsetWidth||1,top=Math.max(0,s.top,h.bottom),bottom=Math.min(innerHeight,s.bottom),right=Math.min(innerWidth,s.right),available=right-Math.max(0,s.left);return Math.abs(p.top-top)<=2&&Math.abs(p.bottom-bottom)<=2&&Math.abs(p.right-right)<=2&&Math.abs(p.width-Math.min(w*z,available))<=2&&getComputedStyle(el).borderRadius==="0px";},width)).toBe(true);
 }
 await panelFits(640);
 await side.getByRole("button",{name:"Сузить панель"}).click();await panelFits(396);
 for(const zoom of [0.8,1,1.4]){await page.locator("#root").evaluate((el,z)=>{el.style.width="1000px";el.style.zoom=String(z);},zoom);await panelFits(396);}
 await page.locator("#root").evaluate(el=>{el.style.width="";el.style.zoom="";});await page.setViewportSize({width:360,height:800});await panelFits(396);
 await page.setViewportSize({width:1440,height:800});await panelFits(396);
 const fixtureShell=room.locator("..");await fixtureShell.evaluate(el=>{el.dataset.roomThemeSource="interior";for(const [k,v] of Object.entries({surface:"#34251a",ink:"#fff8ed",muted:"#e7e0d5",border:"#c5a16e",accent:"#f4ce91"}))el.style.setProperty(`--room-theme-${k}`,v);el.dataset.roomReduced="true";});
 await expect.poll(()=>side.evaluate(el=>({background:getComputedStyle(el).backgroundColor,ink:getComputedStyle(el).color,filter:getComputedStyle(el,"::before").backdropFilter}))).toEqual({background:"rgb(52, 37, 26)",ink:"rgb(255, 248, 237)",filter:"none"});
 await fixtureShell.evaluate(el=>{delete el.dataset.roomThemeSource;delete el.dataset.roomReduced;});
 await expect(side.getByRole("textbox",{name:"Draft"})).toHaveValue("retained draft");
 console.log("PASS UX03-A: flush panel, 396/640 widths, mobile clamp, CSS zoom, themed opaque fallback and retained draft");
 const pin=side.locator('[data-room-panel-pin]');
 await expect(pin).toHaveAttribute("aria-pressed","false");await pin.click();await expect(side).toHaveAttribute("data-pinned","true");
 const pinnedScene=await page.locator("#scene").boundingBox();
 await page.locator("#scene").click({position:{x:15,y:100}});await expect(side).toBeVisible();assert.deepEqual(await page.locator("#scene").boundingBox(),pinnedScene);
 await side.getByRole("button",{name:"Закрыть панель"}).click();await expect(side).toBeHidden();
 await room.locator('[data-compact-group="tools"] > button').click();await room.locator('[data-room-action="chat.open"]').click();
 await expect(pin).toHaveAttribute("aria-pressed","false");await expect(side.getByRole("textbox",{name:"Draft"})).toHaveValue("retained draft");
 await pin.click();await pin.click();await page.locator("#scene").click({position:{x:15,y:100}});await expect(side).toBeHidden();
 await room.locator('[data-compact-group="tools"] > button').click();await room.locator('[data-room-action="chat.open"]').click();
 await pin.click();await page.keyboard.press("Escape");await expect(side).toBeHidden();
 await room.locator('[data-compact-group="tools"] > button').click();await room.locator('[data-room-action="chat.open"]').click();
 await expect(pin).toHaveAttribute("aria-pressed","false");
 console.log("PASS UX03-B: chat pin protects outside click, does not resize scene, resets on close, supports unpin and Escape");
 await side.getByRole("button",{name:"Закрыть панель"}).click();await expect(side).toBeHidden();await room.locator('[data-compact-group="tools"] > button').click();await room.locator('[data-room-action="chat.open"]').click();await expect(side.getByRole("textbox",{name:"Draft"})).toHaveValue("retained draft");await page.keyboard.press("Escape");await expect(side).toBeHidden();
 await room.locator('[data-room-home=true]').click();await room.locator('[data-room-action="room.exit"]').click();assert.deepEqual((await page.evaluate(()=>window.actions)).slice(-2),["exit","exit"]);await expect(room.locator('[data-room-action="memories.open"]')).toHaveAttribute("aria-disabled","true");
 assert.deepEqual(errors,[]);console.log(`NAV02 navigation component and panel: ${count} responsive platform combinations; room presentation action order and callbacks passed (synthetic host).`);
}finally{await browser.close();}
