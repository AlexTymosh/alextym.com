import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url)),host=createRequire(resolve(root,"frontend/package.json"));
const src=resolve(root,"portfolio/sameplace/frontend/src"),out=mkdtempSync(join(tmpdir(),"room-theme-"));
let model;
try {
  execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES2020","--module","commonjs","--rootDir",src,"--outDir",out,join(src,"design-system/room-theme.ts")],{stdio:"inherit"});
  model=createRequire(join(out,"loader.cjs"))("./design-system/room-theme.js");
} finally {rmSync(out,{recursive:true,force:true});}
const {resolveRoomTheme,roomThemeStyle,roomPresentation,ROOM_THEME_SCENES}=model;
const scene=background=>({revision:1,scene:{schema_version:1,background,background_color:"#ff0000"}});
const decor={id:"room-a",scenes:{lounge:scene("gazebo_v19"),table:scene("card_club"),gossip:scene("matrix")}};
const pick=(presentation,extra={})=>resolveRoomTheme({site:"cool",roomId:"room-a",decor,presentation,...extra});
const siteNames=["warm","cool","dark","neutral","green","blue","turquoise","lime"];
test("site palette remains intact in unthemed, unknown and unsupported presentations",()=>{
  for(const site of siteNames){const result=pick("unknown",{site});assert.equal(result.id,`site:${site}`);assert.equal(result.source,"site");}
  for(const bad of [null,{},"__proto__","constructor","toString","invalid"]){assert.equal(pick("unknown",{site:bad}).id,"site:warm");assert.equal(pick("activity",{moduleId:bad}).id,"site:cool");}
});
test("each known interior is mapped to a bounded fixed material",()=>{
  assert.equal(ROOM_THEME_SCENES.length,16);assert.equal(new Set(ROOM_THEME_SCENES).size,16);
  for(const id of ROOM_THEME_SCENES){const result=pick("lounge",{decor:{id:"room-a",scenes:{lounge:scene(id)}}});assert.equal(result.id,`scene:${id}`);assert.equal(result.source,"interior");assert.equal(Object.isFrozen(result.tokens),true);assert.notEqual(result.tokens.surface,"#ff0000");}
});
test("location-local published scenes win over the site, not each other",()=>{
  assert.equal(pick("lounge").id,"scene:gazebo_v19");assert.equal(pick("table").id,"scene:card_club");assert.equal(pick("gossip").id,"scene:matrix");
  assert.deepEqual(pick("lounge",{site:"green"}),pick("lounge",{site:"neutral"}));
  assert.equal(pick("gossip",{decor:{id:"room-a",scenes:{lounge:scene("gazebo_v19")}}}).source,"site");
  assert.equal(pick("lounge",{roomId:"other"}).source,"site");
});
test("unknown scene identities, malformed records and unsupported schemas fail to site palette",()=>{
  for(const id of ["__proto__","constructor","url(javascript:bad)","#fff",null,{}])assert.equal(pick("lounge",{decor:{id:"room-a",scenes:{lounge:scene(id)}}}).source,"site");
  for(const bad of [null,[],{id:"room-a",scenes:null},{id:"room-a",scenes:{lounge:{scene:{schema_version:2,background:"matrix"}}}}])assert.equal(pick("lounge",{decor:bad}).source,"site");
});
test("domino uses amber glass and preferans its existing felt material",()=>{
  const domino=pick("activity",{moduleId:"domino"}),preferans=pick("activity",{moduleId:"preferans"});
  assert.equal(domino.id,"activity:domino");assert.equal(domino.tokens.surface,"#34251a");assert.equal(preferans.tokens.surface,"#192b27");
  assert.equal(pick("lounge",{moduleId:"domino"}).id,"scene:gazebo_v19");assert.equal(pick("activity",{moduleId:"new-game"}).source,"site");
});
const visible=extra=>roomPresentation({blocked:false,dominoRecovery:false,workspace:false,waiting:false,inLounge:false,locationId:"lounge",...extra});
test("visible presentation prioritizes recovery, game and lounge correctly",()=>{
  assert.equal(visible({blocked:true,workspace:true}),"unknown");assert.equal(visible({dominoRecovery:true}),"activity");assert.equal(visible({workspace:true,locationId:"child-id"}),"activity");assert.equal(visible({waiting:true}),"activity");
  assert.equal(visible({inLounge:true,locationId:"child-id"}),"lounge");assert.equal(visible({locationId:"gossip"}),"gossip");assert.equal(visible({locationId:"table"}),"table");assert.equal(visible({locationId:"child-id"}),"unknown");assert.equal(visible({locationId:undefined}),"unknown");
});
test("reduced effects and CSS token boundary are explicit",()=>{
  const a=pick("activity",{moduleId:"domino",reduced:true}),b=pick("activity",{moduleId:"domino"});assert.equal(a.tokens.glass,"100%");assert.equal(a.tokens.blur,"0px");assert.equal(b.tokens.glass,"77%");assert.equal(b.tokens.blur,"22px");assert.equal(a.tokens.ink,b.tokens.ink);
  const style=roomThemeStyle(a);assert.equal(Object.keys(style).length,11);assert.equal(style["--room-theme-surface"],a.tokens.surface);assert.ok(Object.keys(style).every(k=>k.startsWith("--room-theme-")||k.startsWith("--room-glass-")));assert.equal(style["--room-glass-opacity"],"100%");assert.equal(style["--room-glass-blur"],"0px");assert.equal(roomThemeStyle(b)["--room-glass-opacity"],"47%");assert.equal(roomThemeStyle(b)["--room-glass-blur"],"12px");
});
const rgb=s=>s.slice(1).match(/../g).map(x=>parseInt(x,16)/255);
const luminance=colors=>colors.map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
test("themed text contrast remains at least 4.5:1 even over white behind configured glass",()=>{
  const themes=[...ROOM_THEME_SCENES.map(id=>pick("lounge",{decor:{id:"room-a",scenes:{lounge:scene(id)}}})),pick("activity",{moduleId:"domino"}),pick("activity",{moduleId:"preferans"})];
  for(const {id,tokens:t} of themes){const alpha=parseFloat(t.glass)/100;const bg=rgb(t.surface).map(x=>x*alpha+1-alpha);for(const key of ["ink","muted","accent"])assert.ok(contrast(rgb(t[key]),bg)>=4.5,`${id} ${key}: ${contrast(rgb(t[key]),bg)}`);}
});
test("one meeting shell owns room tokens; platform and physical skins are not styled",()=>{
  const panel=readFileSync(join(src,"social/MeetingPanel.tsx"),"utf8"),css=readFileSync(join(src,"design-system/navigation-chrome.module.css"),"utf8");
  assert.match(panel,/roomTheme=resolveRoomTheme\(/);assert.match(panel,/decor:gossipDecor/);assert.match(panel,/data-room-theme-source=\{roomTheme.source\}/);assert.match(panel,/style=\{roomThemeStyle\(roomTheme\)/);
  assert.match(css,/\[data-room-theme-source="interior"\] \.header\[data-navigation-header=room\]/);assert.match(css,/--nav-bg:var\(--room-theme-surface\)/);assert.doesNotMatch(css,/data-room-theme-source[^\n]*data-navigation-header=platform/);
});
