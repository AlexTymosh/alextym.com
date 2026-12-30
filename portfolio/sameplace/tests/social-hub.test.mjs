import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const src=resolve(root,"portfolio/sameplace/frontend/src");
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const out=mkdtempSync(join(tmpdir(),"sameplace-social-hub-"));
let model,theme;
try{
  execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"rooms/catalogue/selectors.ts"),join(src,"design-system/hub-theme.ts")],{stdio:"pipe"});
  const load=createRequire(join(out,"loader.cjs"));model=load("./rooms/catalogue/selectors.js");theme=load("./design-system/hub-theme.js");
}finally{rmSync(out,{recursive:true,force:true});}
const rows=[
 {id:"a",name:"\u041b\u0451\u0442\u043e",status:"active",capacity:6,is_owner:true,people:[],interior:"gazebo"},
 {id:"b",name:"Room 10",status:"active",capacity:8,is_owner:false,people:[{},{}],interior:"gallery"},
 {id:"c",name:"Room 2",status:"active",capacity:4,is_owner:false,people:[{},{}],interior:"gallery"},
 {id:"d",name:"Archived",status:"archived",capacity:10,is_owner:true,people:[{},{},{}]},
 {id:"e",name:"Unknown",status:"active",capacity:2,is_owner:false},
];
const select=overrides=>model.selectRooms(rows,{filter:"all",query:"",sort:"activity",favourites:["c","d","unknown"],recent:["b","d","a","unknown"],interiorLabel:r=>r.interior??"",...overrides}).map(r=>r.id);
test("activity and deterministic ordering never expose archived or absent records",()=>{
 const activity=select({});assert.deepEqual(activity.slice(0,2),["c","b"]);assert.deepEqual(activity.slice(2).sort(),["a","e"]);
 assert.deepEqual(select({sort:"capacity"}),["b","a","c","e"]);
 const reversed=model.selectRooms([...rows].reverse(),{filter:"all",query:"",sort:"name",favourites:[],recent:[],interiorLabel:()=>""}).map(r=>r.id);
 assert.deepEqual(select({sort:"name"}),reversed);
});
test("filter only current authorised active summaries",()=>{
 assert.deepEqual(select({filter:"favourites"}),["c"]);
 assert.deepEqual(select({filter:"recent"}),["b","a"]);
 assert.deepEqual(select({filter:"own"}),["a"]);
 assert.deepEqual(select({filter:"active"}),["c","b"]);
 assert.deepEqual(select({filter:"accessible",sort:"capacity"}),["b","c","e"]);
});
test("search handles Cyrillic case, yo normalization, and interior labels",()=>{
 assert.deepEqual(select({query:"\u041b\u0415\u0422\u041e"}),["a"]);
 assert.deepEqual(select({query:" GALLERY ",sort:"name"}),["c","b"]);
 assert.deepEqual(select({query:"missing"}),[]);
 assert.equal(model.normalizeSearch("  \u0401  "),"\u0435");
});
test("unknown presence is distinct from no visible participants",()=>{
 assert.equal(model.visiblePresence(rows[0]),0);assert.equal(model.visiblePresence(rows[1]),2);assert.equal(model.visiblePresence(rows[4]),null);
});
test("view and theme preferences validate unknown storage and retain defaults",()=>{
 for(const invalid of [null,undefined,"bad",false,{}, {sort:"invalid",view:"other",scheme:"other",mode:"bad"}]){
   assert.deepEqual(model.normalizeLibraryPreferences(invalid),{view:"grid",sort:"activity"});
   assert.deepEqual(theme.normalizeHubAppearance(invalid),{scheme:"blue",mode:"system",reduced_effects:false});
 }
 assert.deepEqual(model.normalizeLibraryPreferences({view:"list",sort:"recent"}),{view:"list",sort:"recent"});
 for(const scheme of theme.hubSchemes)for(const mode of theme.hubModes)assert.deepEqual(theme.normalizeHubAppearance({scheme,mode}),{scheme,mode,reduced_effects:false});
});
test("new visual primitives remain scoped and no catalogue network polling is introduced",()=>{
 const css=readFileSync(join(src,"design-system/hub.module.css"),"utf8");assert.match(css,/\.hub\[data-social-hub\]/);assert.match(css,/prefers-color-scheme:dark/);assert.doesNotMatch(css,/:global\s*(?:\(|\{)|@import\b/);
 for(const name of ["SocialHubShell.tsx","RoomLibrary.tsx"]){const source=readFileSync(join(src,"rooms/catalogue",name),"utf8");assert.doesNotMatch(source,/setInterval\s*\(|new WebSocket\s*\(|getUserMedia\s*\(|["']social\/me["']/);}
 const library=readFileSync(join(src,"rooms/catalogue/RoomLibrary.tsx"),"utf8");assert.match(library,/prefetch=\{false\}/);assert.match(library,/rooms\/\$\{room\.slug\}\/favourite/);
});

test("migrates old scheme names without changing room preferences",()=>{
  assert.deepEqual(theme.normalizeHubAppearance({scheme:"vor",mode:"dark"}),{scheme:"green",mode:"dark",reduced_effects:false});
  assert.deepEqual(theme.normalizeHubAppearance({scheme:"social",mode:"light"}),{scheme:"blue",mode:"light",reduced_effects:false});
  assert.equal(theme.normalizeAppearanceRecord({revision:-1}).revision,0);
  assert.equal(theme.normalizeAppearanceRecord({revision:"10"}).revision,0);
  const current=theme.normalizeAppearanceRecord({scheme:"lime",mode:"dark",revision:2,reduced_effects:true});
  const stale=theme.normalizeAppearanceRecord({scheme:"green",revision:1});
  assert.deepEqual(theme.acceptAppearance(current,stale),current);
  assert.deepEqual(theme.acceptAppearance(stale,current),current);
});
