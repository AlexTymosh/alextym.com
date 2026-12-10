// Offline catalogue atlas. Reuse the existing procedural artwork, not live room
// components or a second set of approximated illustrations. No network or user data.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {gzipSync} from "node:zlib";
const [repo,ref,out]=process.argv.slice(2);
assert.ok(repo&&ref&&out,"Usage: node generate-preview-art.mjs <repo> <git-ref> <output-json>");
const root=resolve(repo),host=createRequire(resolve(root,"frontend/package.json"));
const ts=host("typescript"),React=host("react"),{renderToStaticMarkup}=host("react-dom/server");
const prefix="portfolio/sameplace/frontend/src/";
const read=path=>execFileSync("git",["show",`${ref}:${path}`],{cwd:root,encoding:"utf8",maxBuffer:4*1024*1024});
function compile(source,filename,deps={}){
 const result=ts.transpileModule(source,{fileName:filename,compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});
 assert.ok(!result.diagnostics?.some(d=>d.category===ts.DiagnosticCategory.Error),`Invalid source: ${filename}`);
 const mod={exports:{}};
 const requireTrusted=name=>{
   if(name==="react"||name==="react/jsx-runtime")return host(name);
   assert.ok(Object.hasOwn(deps,name),`Unexpected dependency: ${filename}: ${name}`);
   return deps[name];
 };
 new Function("module","exports","require",result.outputText)(mod,mod.exports,requireTrusted);
 return mod.exports;
}
const dictionary=JSON.parse(read(prefix+"i18n/messages.ru.json"));
const detail=compile(read(prefix+"experience/DetailedBackdrop.tsx"),"DetailedBackdrop.tsx");
// Extract just four pure drawing functions by AST. Deliberately exclude SceneCanvas
// (interaction handlers) and all TemplateStage / participant / media components.
const sceneSource=read(prefix+"decor/SceneCanvas.tsx");
const ast=ts.createSourceFile("SceneCanvas.tsx",sceneSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const names=["Background","Surface","ObjectShape","Stereo"];
const declarations=names.map(name=>{
 const matches=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);
 assert.equal(matches.length,1,`Missing reviewed drawing function: ${name}`);
 return matches[0].getText(ast).replace(/^export\s+/,"");
});
const drawing=compile('import {DetailedBackdrop} from "./detail"; import {name} from "./labels";\n'+declarations.join("\n")+`\nexport {${names.join(",")}};`,"drawing.tsx",{"./detail":detail,"./labels":{name:id=>dictionary[`decor.${id}`]??id}});
const ambience=compile(read(prefix+"decor/Ambience.tsx"),"Ambience.tsx",{"./SceneCanvas":{SceneCanvas:()=>{throw new Error("Unexpected procedural fallback");}},"./decor.module.css":{__esModule:true,default:{scene:""}}});
function fragment(markup){
 const found=markup.match(/^<svg\b[^>]*>([\s\S]*)<\/svg>$/);
 assert.ok(found,"Expected a single static SVG");
 const content=found[1];
 // Atlas must be self-contained; no image references, scripts, HTML, events or
 // remote paint servers. The runtime never uses arbitrary markup from the server.
 assert.ok(!/<(?:script|foreignObject|image|iframe|style|a)\b|\bon[a-z]+\s*=|\b(?:href|src)\s*=/i.test(content),"Unreviewed SVG content");
 for(const match of content.matchAll(/url\(([^)]*)\)/g))assert.match(match[1],/^#[a-zA-Z0-9_-]+$/);
 return content;
}
const svg=(component,props)=>fragment(renderToStaticMarkup(React.createElement("svg",{viewBox:"0 0 800 450"},React.createElement(component,props))));
// Load both trusted modules from the requested Git ref, not from the working tree.
const modules={catalog:read("portfolio/sameplace/backend/src/sameplace/decor/catalog.py"),retirement:read("portfolio/sameplace/backend/src/sameplace/decor/retirement.py")};
const pythonSource=`import json,sys,types
sources=json.load(sys.stdin)
pkg=types.ModuleType("trusted_decor")
pkg.__path__=[]
sys.modules[pkg.__name__]=pkg
for name in ("retirement","catalog"):
    mod=types.ModuleType("trusted_decor."+name)
    mod.__package__=pkg.__name__
    sys.modules[mod.__name__]=mod
    exec(compile(sources[name], name+".py", "exec"), mod.__dict__)
cat=sys.modules["trusted_decor.catalog"]
retired=sys.modules["trusted_decor.retirement"].RETIRED_INTERIORS
print(json.dumps({key:cat.preset(key) for key in cat.BACKGROUNDS if key not in retired}))`;
const defaults=JSON.parse(execFileSync("python",["-c",pythonSource],{cwd:root,input:JSON.stringify(modules),encoding:"utf8"}));
const layered=new Set(["gazebo_v19","memory_wall_v11"]);
const themedArt=new Set(["window_house","bar_counter","matrix"]);
const atlas={backgrounds:{},surfaces:{},objects:{},stereo:{},ambience:{},defaults:{}};
for(const [asset,scene] of Object.entries(defaults)){
 if(layered.has(asset))continue;
 atlas.backgrounds[asset]=svg(drawing.Background,{id:asset});
 const objects=(scene.objects??[]).slice().sort((a,b)=>a.z-b.z||(a.id<b.id?-1:a.id>b.id?1:0)).map(({asset_id,x,y,scale,rotation,z})=>({asset_id,x,y,scale,rotation,z}));
 atlas.defaults[asset]={schema_version:1,lighting:scene.lighting,surface:scene.surface,skin:scene.skin,ambience:themedArt.has(asset)?"original":scene.ambience??"original",themed:!!scene.layout&&scene.layout!=="table",show_surface:scene.show_surface!==false,show_stereo:scene.show_stereo!==false,opacity:scene.opacity??25,background_color:scene.background_color??"#353d40",objects};
}
for(const asset of ["table_round","table_square","table_felt","mat_blue","mat_striped","boat_deck","boat_bench"])atlas.surfaces[asset]=svg(drawing.Surface,{asset});
for(const id of ["chair_wood","chair_metal","lamp","plant","bag","speaker_s50","cushion"])atlas.objects[id]=svg(drawing.ObjectShape,{id});
for(const skin of ["vesna_212s4","vega_122s_two_tier","mayak_233"])atlas.stereo[skin]=svg(drawing.Stereo,{skin});
for(const mood of ["cafe","train","terrace"])atlas.ambience[mood]=fragment(renderToStaticMarkup(React.createElement(ambience.Ambience,{scene:{background:"apartment",layout:"table",ambience:mood}})));
assert.equal(Object.keys(atlas.backgrounds).length,8);
const json=JSON.stringify(atlas,null,2).replace(/[\u0080-\uffff]/g,c=>`\\u${c.charCodeAt(0).toString(16).padStart(4,"0")}`)+"\n";
assert.ok(gzipSync(json).length<=25*1024,"Catalogue atlas gzip budget exceeded");
writeFileSync(out,json,"utf8");
console.log(`Catalogue artwork: 8 backgrounds, ${Buffer.byteLength(json)} bytes / ${gzipSync(json).length} gzip`);
