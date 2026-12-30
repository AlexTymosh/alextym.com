// Synthetic DOM using production CSS Modules; not an authenticated gameplay screenshot.
// Optional baseline: SAMEPLACE_DESIGN_BASE=<git ref> compares shared shell CSS with current.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const src="portfolio/sameplace/frontend/src/";
const host=createRequire(resolve(root,"frontend/package.json"));
const postcss=host("postcss");
const {chromium}=host("@playwright/test");
const shared=[["rooms/rooms.module.css","r"],["design-system/design.module.css","d"],["design-system/hub.module.css","h"],["design-system/platform.module.css","p"],["design-system/room-dialog.module.css","q"]];
const game=[["activities/domino-ui/domino.module.css","dm"],["activities/preferans-ui/preferans-table.module.css","pr"],["activities/game-chrome.module.css","g"]];
function sheet([file,prefix],ref){
  const path=src+file;
  let css;
  if(ref){
    // platform.module.css was introduced by this modernization; absence is expected only for it.
    try{css=execFileSync("git",["show",`${ref}:${path}`],{cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"]});}
    catch(error){if(file==="design-system/platform.module.css"&&!execFileSync("git",["ls-tree","--full-tree",ref,"--",path],{cwd:root,encoding:"utf8"}).trim())return "";throw error;}
  }else css=readFileSync(join(root,path),"utf8");
  const tree=postcss.parse(css);
  tree.walkRules(rule=>{rule.selector=rule.selector.replace(/\.([A-Za-z_][\w-]*)/g,(_,name)=>`.${prefix}_${name}`);});
  // Textures are outside the purpose of this shell test; avoid loading any file/network URL.
  tree.walkDecls(decl=>{decl.value=decl.value.replace(/url\([^)]*\)/g,"none");});
  return tree.toString();
}
const css=shared.map(f=>sheet(f)).join("\n"),gameCss=game.map(f=>sheet(f)).join("\n");
const base=process.env.SAMEPLACE_DESIGN_BASE;
const baseline=base?shared.map(f=>sheet(f,base)).join("\n"):null;
const control=(label,variant="outline")=>`<button type="button" class="p_button" data-platform-control="true" data-variant="${variant}">${label}</button>`;
const picker=`<details class="d_palettePicker" data-platform-picker="true" open><summary aria-label="Appearance">Palette</summary><div class="d_palettePopup"><div class="h_appearanceOptions"><strong>Appearance</strong><div class="h_appearanceChoices" data-choices="schemes">${["Green","Blue","Turquoise","Lime"].map(v=>`<button type="button">${v}</button>`).join("")}</div><button type="button" data-platform-control="true" class="p_switch" role="switch" aria-checked="true"><span>Reduced effects</span><span class="p_track"><span></span></span></button></div></div></details>`;
const header=`<header class="r_topbar"><a class="r_brand">SITE</a><a class="r_wordmark"><div class="r_wordmarkText"><h1>Same Place</h1><small>Meeting place</small></div></a><div class="h_headerCenter"><form class="h_headerSearch"><input aria-label="Search" value="Search"></form><button type="button">Bell</button></div><div class="r_account">${picker}<div class="r_zoom"><button>-</button><button>100%</button><button>+</button></div><button>Full</button><a class="r_accountLink"><span class="r_accountAvatar">AB</span><span class="r_accountName">Owner</span></a><form><button>Exit</button></form></div></header>`;
const platform=(scheme,mode,reduced)=>`<section class="r_shell h_hub" data-palette="warm" data-social-hub="true" data-hub-scheme="${scheme}" data-hub-mode="${mode}" data-reduced-effects="${reduced}">${header}<div class="r_content"><div class="p_panel" data-material="glass">${control("Primary","primary")}${control("Outline")}<label class="p_field">Input<input class="p_control" data-platform-control="true" value="Sample"></label></div></div></section>`;
const protectedHeader=`<header class="r_topbar"><a class="r_brand">SITE</a><a class="r_wordmark">Same Place</a><nav><button>Rooms</button><button>Games</button></nav><div class="r_account"><details class="d_palettePicker"><summary>Palette</summary><div class="d_palettePopup">Room palette</div></details><button>100%</button><button>Exit</button></div></header>`;
const gameMenu=`<div class="g_menu"><button class="g_button" type="button">Game menu</button><button class="g_button" type="button">Settings</button></div>`;
const domino=`<section class="dm_scene" style="--opponents:2">${gameMenu}<div class="dm_opponents"><div class="dm_avatar"><div class="dm_video">Player A</div></div><div class="dm_avatar" data-turn="true"><div class="dm_video">Player B</div></div></div><div class="dm_table"><div class="dm_boardHead">Board</div><div class="dm_boardScroll">1:1</div></div><div class="dm_bottom"><div class="dm_paper">Score 15</div><div class="dm_hand"><button class="dm_tileButton">2:2</button></div></div></section>`;
const preferans=`<div class="pr_roomLayout"><aside class="pr_projectMenu">${gameMenu}<button>Rules</button></aside><div class="pr_sceneColumn"><section class="pr_table"><div class="pr_tableTop"><div class="pr_seat pr_left"><div class="pr_avatar pr_activeAvatar"></div>Player A</div><div class="pr_center"><div class="pr_trickField">Trick</div></div><div class="pr_seat pr_right"><div class="pr_avatar"></div>Player B</div></div><div class="pr_seat pr_bottom"><button>Play card</button></div></section></div></div>`;
const protectedRoom=(palette,gameMarkup)=>`<section id="protected" class="r_shell r_roomShell" data-palette="${palette}">${protectedHeader}${gameMarkup}</section>`;
const html=(styles,body)=>`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}${styles}</style>${body}`;
const browser=await chromium.launch({headless:true});
let checks=0;
try{
  const page=await browser.newPage({viewport:{width:1366,height:900},deviceScaleFactor:1});
  await page.route("**/*",route=>route.abort());
  for(const width of [320,390,768,1024,1366,1920]){
    await page.setViewportSize({width,height:width===320?568:width===390?844:900});
    for(const scheme of ["green","blue","turquoise","lime"]){
      for(const [mode,os] of [["light","light"],["dark","dark"],["system","light"],["system","dark"]]){
        await page.emulateMedia({colorScheme:os,reducedMotion:"reduce"});
        for(const reduced of [false,true]){
          await page.setContent(html(css,platform(scheme,mode,reduced)));
          const result=await page.evaluate(()=>{
            const get=s=>document.querySelector(s),box=get(".d_palettePopup").getBoundingClientRect(),primary=get('.p_button[data-variant="primary"]'),style=getComputedStyle(primary),shell=getComputedStyle(get(".h_hub"));
            const norm=value=>{const node=document.createElement("span");node.style.color=value;document.body.append(node);const color=getComputedStyle(node).color;node.remove();return color;};
            return {left:box.left,right:box.right,overflow:document.documentElement.scrollWidth-innerWidth,primary:style.backgroundColor,accent:norm(shell.getPropertyValue("--hub-accent").trim()),ink:style.color,accentInk:norm(shell.getPropertyValue("--hub-accent-ink").trim()),blur:shell.getPropertyValue("--hub-blur").trim(),duration:shell.getPropertyValue("--hub-duration").trim()};
          });
          assert.ok(result.left>=-1&&result.right<=width+1&&result.overflow<=2,JSON.stringify({width,scheme,mode,os,reduced,result}));
          assert.equal(result.primary,result.accent);assert.equal(result.ink,result.accentInk);assert.equal(result.blur,reduced?"0px":"14px");assert.equal(result.duration,"0ms");checks++;
        }
      }
    }
  }
  // CSS scope: no platform tokens on the protected room; toggling a separate hub must not affect any pixels.
  for(const width of [390,1366])for(const palette of ["warm","cool","dark","neutral"])for(const markup of [domino,preferans]){
    await page.setViewportSize({width,height:900});await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
    const body=protectedRoom(palette,markup);
    await page.setContent(html(css+gameCss,body));
    const room=page.locator("#protected");
    assert.equal(await room.evaluate(node=>getComputedStyle(node).getPropertyValue("--hub-accent").trim()),"");
    const current=await room.screenshot({animations:"disabled",caret:"hide"});
    if(baseline!==null){await page.setContent(html(baseline+gameCss,body));const before=await room.screenshot({animations:"disabled",caret:"hide"});assert.ok(current.equals(before),`Shared shell pixels changed: ${width}/${palette}/${markup===domino?"domino":"preferans"}`);}
    await page.setContent(html(css+gameCss,body));
    const beforeSibling=await room.screenshot({animations:"disabled",caret:"hide"});
    const geometry=await room.boundingBox();
    await page.evaluate(markup=>{
      document.body.insertAdjacentHTML("beforeend",markup);
      const hub=document.body.lastElementChild;
      Object.assign(hub.style,{
        position:"fixed",
        top:"0",
        left:"calc(-100vw - 100px)",
        width:"100vw",
        pointerEvents:"none"
      });
    },platform("lime","dark",true));
    assert.deepEqual(await room.boundingBox(),geometry);
    assert.equal(await room.evaluate(node=>getComputedStyle(node).getPropertyValue("--hub-accent").trim()),"");
    assert.ok(await page.locator(".h_hub").evaluate(node=>getComputedStyle(node).getPropertyValue("--hub-accent").trim()));
    const after=await room.screenshot({animations:"disabled",caret:"hide"});
    assert.ok(beforeSibling.equals(after),`Sibling platform leaked styles: ${width}/${palette}`);checks++;
  }
  console.log(`Design CSS/geometry checks: ${checks} passed; baseline comparison ${baseline===null?"not requested":"passed"}. Synthetic fixtures only.`);
}finally{await browser.close();}
