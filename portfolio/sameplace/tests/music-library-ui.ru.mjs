#!/usr/bin/env node
// Real React component + local IndexedDB in isolated Chromium; no authenticated host or WebRTC.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {join,resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const host=createRequire(resolve(root,"frontend/package.json"));
const {chromium,expect}=host("@playwright/test"),ts=host("typescript");
const source=resolve(root,"portfolio/sameplace/frontend/src/music");
// Bundle only the explicitly allowed production React CJS modules and source under test.
// No new dependency, dev server or arbitrary filesystem access from the page.
const modules={};
const packages=[['react','react','react.production.js'],['react/jsx-runtime','react','react-jsx-runtime.production.js'],['react-dom','react-dom','react-dom.production.js'],['react-dom/client','react-dom','react-dom-client.production.js']];
for(const [key,pkg,file] of packages)modules[key]=readFileSync(join(dirname(host.resolve(`${pkg}/package.json`)),"cjs",file),"utf8");
const domRequire=createRequire(host.resolve("react-dom/client"));modules.scheduler=readFileSync(join(dirname(domRequire.resolve("scheduler/package.json")),"cjs","scheduler.production.js"),"utf8");
for(const file of ["library-model.ts","library-store.ts","library-files.ts","library-view.ts","MusicLibrary.ru.tsx"]){
 const result=ts.transpileModule(readFileSync(join(source,file),"utf8"),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});
 assert.equal(result.diagnostics.length,0,`Transpile ${file}`);modules["./"+file.replace(/\.tsx?$/,"")]=result.outputText;
}
const factories=Object.entries(modules).map(([id,code])=>`${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n");
const bundle=`(()=>{const process={env:{NODE_ENV:"production"}},factories={${factories}},cache={};function require(id){if(cache[id])return cache[id].exports;if(!Object.hasOwn(factories,id))throw Error("Unexpected test module: "+id);const module={exports:{}};cache[id]=module;factories[id](module,module.exports,require);return module.exports;}const React=require("react"),root=require("react-dom/client").createRoot(document.getElementById("root")),Panel=require("./MusicLibrary.ru").MusicLibraryPanel;window.switchAccount=account=>require("react-dom").flushSync(()=>root.render(React.createElement(Panel,{key:account,account})));window.readLibrary=async account=>{const store=await require("./library-store").openPersonalLibrary(account);try{return await store.read();}finally{store.close();}};window.switchAccount("fixture-A");})();`;
const browser=await chromium.launch({headless:true});
try{
 const context=await browser.newContext({serviceWorkers:"block",viewport:{width:390,height:800}}),origin="http://127.0.0.1:8765";
 await context.route("**/*",route=>{const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();if(u.pathname==="/")return route.fulfill({contentType:"text/html; charset=utf-8",body:'<!doctype html><html><head><meta charset="utf-8"></head><body><main id="root"></main><script src="/bundle.js"></script></body></html>'});if(u.pathname==="/bundle.js")return route.fulfill({contentType:"application/javascript; charset=utf-8",body:Buffer.from(bundle,"utf8")});return route.abort();});
 const page=await context.newPage();page.on("dialog",d=>void d.accept());const errors=[];page.on("pageerror",e=>errors.push(e.message));await page.goto(origin+"/");assert.equal(await page.evaluate(()=>document.characterSet),"UTF-8");
 const button=(name,p=page)=>p.getByRole("button",{name,exact:true});
 const open=async(p=page)=>{await button("Моя музыкальная библиотека",p).click();await expect(p.getByText("Публикация коллекции: выключена",{exact:true})).toBeVisible();};
 await open();
 const wav=Buffer.alloc(16044);wav.write("RIFF",0);wav.writeUInt32LE(wav.length-8,4);wav.write("WAVEfmt ",8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write("data",36);wav.writeUInt32LE(16000,40);
 await page.locator('input[type=file][multiple]').first().setInputFiles([{name:"fixture-a.wav",mimeType:"audio/wav",buffer:wav},{name:"fixture-b.wav",mimeType:"audio/wav",buffer:wav}]);
 await expect(page.getByText("Добавлено: 2. Пропущено: 0.",{exact:true})).toBeVisible();
 await page.getByLabel("Поиск",{exact:true}).fill("fixture-a");await expect(page.getByRole("article")).toHaveCount(1);
 await button("Проверить доступ").click();await expect(page.getByText(/1 с · Доступен/)).toBeVisible();
 await page.getByLabel("Поиск",{exact:true}).fill("");await expect(page.getByRole("article")).toHaveCount(2);
 console.log("PASS: actual React import, search and local metadata inspection");
 await page.getByLabel("Название новой кассеты").fill("Fixture cassette");await button("Создать кассету").click();await expect(page.getByLabel("Кассета",{exact:true}).locator("option")).toHaveCount(2);
 const cassette=(await page.evaluate(()=>window.readLibrary("fixture-A"))).playlists[0].id;
 await page.getByLabel("Добавить fixture-a в кассету").selectOption(cassette);await expect.poll(async()=> (await page.evaluate(()=>window.readLibrary("fixture-A"))).playlists[0].trackIds.length).toBe(1);
 await page.getByLabel("Добавить fixture-b в кассету").selectOption(cassette);await expect.poll(async()=> (await page.evaluate(()=>window.readLibrary("fixture-A"))).playlists[0].trackIds.length).toBe(2);
 await page.getByLabel("Кассета",{exact:true}).selectOption(cassette);await button("Переместить позицию 2 выше").click();await expect(page.getByText("1. fixture-b",{exact:true})).toBeVisible();
 const article=page.getByRole("article").filter({hasText:"fixture-a"});await article.getByRole("button",{name:"Удалить ссылку",exact:true}).click();await expect(page.getByRole("article")).toHaveCount(1);await button("Отменить удаление ссылки").click();await expect(page.getByRole("article")).toHaveCount(2);await expect(page.getByText("2. fixture-a",{exact:true})).toBeVisible();
 console.log("PASS: cassette creation, ordered entries, reference removal and undo");
 const tab=await context.newPage();await tab.goto(origin+"/");await open(tab);
 await button("Просмотреть метаданные").click();await expect(page.getByText("fixture-a",{exact:true}).first()).toBeVisible();await button("Разрешить публикацию").click();await expect(tab.getByText("Публикация коллекции: разрешена",{exact:true})).toBeVisible();
 await button("Отозвать согласие",tab).click();await expect(page.getByText("Публикация коллекции: выключена",{exact:true})).toBeVisible();
 console.log("PASS: explicit consent preview and cross-tab revocation");
 await page.evaluate(()=>window.switchAccount("fixture-B"));await open();await expect(page.getByText("Нет композиций.",{exact:true})).toBeVisible();await page.evaluate(()=>window.switchAccount("fixture-A"));await open();await expect(page.getByRole("article")).toHaveCount(2);
 await page.reload();await open();await expect(page.getByRole("article")).toHaveCount(2);await page.getByRole("article").first().getByRole("button",{name:"Проверить доступ",exact:true}).click();await expect(page.getByText(/Нужно заново выбрать файл/)).toBeVisible();
 assert.deepEqual(errors,[]);console.log("PASS: authenticated-key lifecycle fixture, reload and session-only relink");
 console.log("SamePlace M03C React library acceptance: PASS (4 scenarios; isolated Chromium, no hosted authentication)");
}finally{await browser.close();}
