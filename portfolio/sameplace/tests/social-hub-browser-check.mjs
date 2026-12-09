// Isolated CSS geometry contract, not authenticated React/browser integration.
import assert from "node:assert/strict";
import {readFileSync,mkdirSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {resolve,join} from "node:path";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const src=resolve(root,"portfolio/sameplace/frontend/src");
const requireHost=createRequire(resolve(root,"frontend/package.json"));
// Rename local class selectors just as CSS Modules does, to avoid accidental collision.
const sheet=(name,prefix)=>readFileSync(join(src,name),"utf8").replace(/\.([A-Za-z_][\w-]*)/g,(_,name)=>`.${prefix}_${name}`);
const css=sheet("rooms/rooms.module.css","r")+"\n"+sheet("design-system/hub.module.css","h");
const svg='<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3" fill="none" stroke="currentColor"/></svg>';
const iconButton=(label)=>`<button aria-label="${label}">${svg}</button>`;
const groups=[["All rooms","Favourites","Visible participants","Recent","My rooms","Available","Shared places"],["Friends","Notifications"],["Activities","Calendar","Statistics"],["Workshop"]];
const rooms=Array.from({length:10},(_,i)=>`<article class="h_card"><div class="h_preview"><svg viewBox="0 0 640 360"><rect width="640" height="360" fill="${i%2?"#a68d70":"#667b90"}"/><rect x="60" y="80" width="520" height="240" fill="#fff" opacity=".15"/></svg></div><div class="h_cardBody"><div class="h_cardHeading"><h3>${i===0?"LongRoomNameWithoutAnySpaces".repeat(4):"Room "+i}</h3><div class="h_cardTools"><button class="h_iconButton" aria-pressed="${i===0}">${svg}</button><details class="h_cardMenu"><summary>${svg}</summary><div class="h_menuPopup"><label>Room link<input value="/portfolio/sameplace/r/example"></label><button>Copy link</button></div></details></div></div><p class="h_meta">Interior · Up to 6 participants</p><p class="h_meta">Architect: Owner</p><div class="h_presence" data-present="${i===0}">${i===0?'<div class="h_people"><span>AB</span><span>CD</span><span>EF</span></div>3 visible participants':'No visible participants'}</div><a class="h_primary" href="#enter">${svg}Enter</a></div></article>`).join("");
const cases=[];
for(const width of [320,390,768,1024,1366,1920])for(const view of ["grid","list"])for(const scale of [80,100,140])cases.push({width,height:width<768?844:900,view,scale,scheme:["green","blue","turquoise","lime"][Math.floor(width/100)%4],mode:view==="grid"?"light":"dark",os:"light"});
for(const scheme of ["green","blue","turquoise","lime"])for(const mode of ["light","dark","system"])for(const os of ["light","dark"])cases.push({width:1366,height:900,view:"grid",scale:100,scheme,mode,os});
function html(c){return `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}*{box-sizing:border-box}${css}</style><section class="r_shell h_hub" data-palette="warm" data-social-hub="true" data-hub-scheme="${c.scheme}" data-hub-mode="${c.mode}"><header class="r_topbar"><a class="r_brand" href="/">${svg}<span>SITE</span></a><a class="r_wordmark" href="#places">${svg}<div class="r_wordmarkText"><h1>SamePlace</h1><small>Meeting place</small></div></a><form class="h_headerSearch">${iconButton("Search")}<input type="search" placeholder="Search rooms"></form><a class="r_platformAdminLink" href="#platform">${svg}<span>Platform</span></a><div class="r_account">${iconButton("Palette")}<div class="r_zoom"><button>-</button><button>${c.scale}%</button><button>+</button></div>${iconButton("Fullscreen")}<a class="r_accountLink"><span class="r_accountAvatar">AB</span><span class="r_accountName">Owner</span></a>${iconButton("Logout")}</div></header><div class="h_workspace" data-collapsed="false" data-mobile-open="false"><aside class="h_sidebar"><button class="h_collapse">${svg}<span>Menu</span></button><button class="h_mobileToggle">${svg}Menu</button><nav class="h_nav">${groups.map((items,i)=>`<section class="h_navGroup"><h3>Group ${i}</h3>${items.map((s,j)=>`<button ${i===0&&j===0?'aria-current="page"':''}>${svg}<span>${s}</span></button>`).join("")}</section>`).join("")}</nav></aside><div class="h_main"><div class="r_content" style="zoom:${c.scale/100}"><div class="h_catalogueHeading"><div><h2>Rooms</h2><p>Meeting place</p></div><div class="h_headingActions"><button>Refresh</button><button class="h_primary">Create room</button></div></div><section class="h_library"><div class="h_libraryToolbar"><span>10 rooms</span><label class="h_sort">Sort <select><option>Visible activity</option></select></label><div class="h_viewSwitch"><button aria-pressed="true">${svg}</button><button>${svg}</button></div></div><div class="h_roomCollection" data-view="${c.view}">${rooms}</div></section></div></div><nav class="h_mobileNav">${["Rooms","Friends","Activities","Calendar"].map(s=>`<button>${svg}<span>${s}</span></button>`).join("")}</nav></div></section>`;}
const evaluate=()=>{
 const q=s=>document.querySelector(s),all=s=>Array.from(document.querySelectorAll(s)),rect=e=>e.getBoundingClientRect();
 const shell=q(".r_shell"),style=getComputedStyle(shell),color=style.getPropertyValue("--hub-bg").trim();
 const shown=e=>getComputedStyle(e).display!=="none"&&rect(e).width>0;
 return {overflow:document.documentElement.scrollWidth-innerWidth,cards:all(".h_card").length,cta:all(".h_cardBody>.h_primary").every(e=>rect(e).width>0&&rect(e).right<=innerWidth+2),header:all(".r_topbar button,.r_topbar a").every(e=>!shown(e)||rect(e).right<=innerWidth+2),mobile:shown(q(".h_mobileNav")),color,scope:style.getPropertyValue("--hub-accent").trim()};
};
const check=(r,c)=>{
 assert.equal(r.cards,10);assert.ok(r.overflow<=2,JSON.stringify({c,r}));assert.ok(r.cta&&r.header,JSON.stringify({c,r}));assert.equal(r.mobile,c.width<=767);
 const dark=c.mode==="dark"||c.mode==="system"&&c.os==="dark";
 assert.equal(r.color,c.scheme==="green"?(dark?"#141e1a":"#f1f5f9"):(dark?"#13141b":"#f5f6fa"));
};
if(process.env.SAMEPLACE_HUB_FIXTURE_DIR){const dir=process.env.SAMEPLACE_HUB_FIXTURE_DIR;mkdirSync(dir,{recursive:true});writeFileSync(join(dir,"cases.json"),JSON.stringify(cases));writeFileSync(join(dir,"check.js"),`(${evaluate.toString()})`);cases.forEach((c,i)=>writeFileSync(join(dir,`case-${i}.html`),html(c)));}else{
 const {chromium}=requireHost("@playwright/test");const browser=await chromium.launch({headless:true});
 try{const page=await browser.newPage();for(const c of cases){await page.setViewportSize({width:c.width,height:c.height});await page.emulateMedia({colorScheme:c.os});await page.setContent(html(c));check(await page.evaluate(evaluate),c);}console.log(`Social Hub CSS fixture: ${cases.length}/${cases.length} passed`);}finally{await browser.close();}
}
