// Test-only build adapter. Webpack resolves static imports; no hand-built JS factories.
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,readdirSync,rmSync} from "node:fs";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const here=dirname(fileURLToPath(import.meta.url));
const root=resolve(here,"../../..");
const host=createRequire(join(root,"frontend/package.json"));
const source=join(root,"portfolio/sameplace/frontend/src");
const fixtures=Object.freeze({
 session:"music-session-entry.ru.mjs",
 winamp:"music-winamp-entry.ru.mjs",
 navigation:"navigation-acceptance-entry.ru.mjs",
 panels:"panel-acceptance-entry.ru.mjs",
 captainsAdmin:"captains-admin-entry.mjs",
});

export async function buildMusicBrowserFixture(kind){
 assert.ok(Object.hasOwn(fixtures,kind),"Unknown browser fixture");
 // Use the webpack already supplied by the locked Next.js installation.
 // Older Next releases initialize the wrapper lazily; newer ones export directly.
 const adapter=host("next/dist/compiled/webpack/webpack");
 if(typeof adapter.init==="function")adapter.init();
 const webpack=adapter.webpack;
 assert.equal(typeof webpack,"function","Installed Next.js webpack adapter is unavailable");
 const react=dirname(host.resolve("react/package.json"));
 const reactDOM=dirname(host.resolve("react-dom/package.json"));
 const domRequire=createRequire(host.resolve("react-dom/client"));
 const scheduler=dirname(domRequire.resolve("scheduler/package.json"));
 const output=mkdtempSync(join(tmpdir(),"sameplace-music-browser-"));
 let compiler;
 try{
  const plugins=[];
  const navigationAliases={};
  if(kind==="navigation"||kind==="panels"){
   const ports=join(here,"navigation-acceptance-ports.mjs");
   navigationAliases["next/image$"]=ports;
   navigationAliases["next/link$"]=ports;
   plugins.push(new webpack.NormalModuleReplacementPlugin(/^\.\.\/social\/helpers$/,resource=>{
    if(resolve(resource.context)!==join(source,"design-system"))throw Error("Unexpected navigation port importer");
    resource.request=ports;
   }));
  }
  if(kind==="session"){
   // Replace only the two synthetic ports in the session fixture; production
   // components, React, the audio implementation and parsing are real modules.
   const music=join(source,"music");
   plugins.push(new webpack.NormalModuleReplacementPlugin(/^(\.\.\/rooms\/client|\.\/MusicControls\.ru)$/,resource=>{
    if(resolve(resource.context)!==music)throw Error("Unexpected fixture port importer");
    resource.request=join(here,resource.request==="../rooms/client"?"music-session-http.mjs":"music-session-controls.mjs");
   }));
  }
  compiler=webpack({
   mode:"production",target:"web",context:root,entry:join(here,fixtures[kind]),
   devtool:false,cache:false,output:{path:output,filename:"bundle.js"},
   resolve:{extensions:[".tsx",".ts",".mjs",".js",".json"],alias:{"@fixture-source":source,react,"react-dom":reactDOM,scheduler,...navigationAliases},modules:[join(root,"frontend/node_modules"),"node_modules"]},
   module:{rules:[
    {test:/\.tsx?$/,include:source,use:{loader:join(here,"music-browser-typescript.cjs"),options:{typescript:host.resolve("typescript")}}},
    {test:/\.module\.css$/,include:source,type:"javascript/auto",use:join(here,"music-browser-css.cjs")},
   ]},plugins,optimization:{minimize:false,splitChunks:false,runtimeChunk:false},performance:false,
  });
  const stats=await new Promise((ok,bad)=>compiler.run((error,result)=>error?bad(error):ok(result)));
  assert.ok(stats,"Missing webpack build result");
  if(stats.hasErrors())throw Error(stats.toString({all:false,errors:true,errorDetails:true}));
  // No chunks or arbitrary asset paths are accepted by the fixture server.
  assert.deepEqual(readdirSync(output).filter(name=>name.endsWith(".js")),["bundle.js"]);
  return readFileSync(join(output,"bundle.js"));
 }finally{
  try{if(compiler)await new Promise((ok,bad)=>compiler.close(error=>error?bad(error):ok()));}
  finally{rmSync(output,{recursive:true,force:true});}
 }
}
