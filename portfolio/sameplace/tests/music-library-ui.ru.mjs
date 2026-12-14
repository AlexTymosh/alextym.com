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
for(const file of ["library-model.ts","library-store.ts","library-files.ts","library-view.ts","publication-plan.ts","publication-transaction.ts","publication-runtime.ts","queue-local.ts","MusicLibrary.ru.tsx"]){
 const result=ts.transpileModule(readFileSync(join(source,file),"utf8"),{fileName:file,compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});
 assert.equal(result.diagnostics.length,0,`Transpile ${file}`);modules["./"+file.replace(/\.tsx?$/,"")]=result.outputText;
}
const factories=Object.entries(modules).map(([id,code])=>`${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n");
const bundle=`(()=>{const process={env:{NODE_ENV:"production"}},factories={${factories}},cache={};function require(id){if(cache[id])return cache[id].exports;if(!Object.hasOwn(factories,id))throw Error("Unexpected test module: "+id);const module={exports:{}};cache[id]=module;factories[id](module,module.exports,require);return module.exports;}const React=require("react"),root=require("react-dom/client").createRoot(document.getElementById("root")),Panel=require("./MusicLibrary.ru").MusicLibraryPanel;window.switchAccount=account=>require("react-dom").flushSync(()=>root.render(React.createElement(Panel,{key:account,account})));window.readLibrary=async account=>{const store=await require("./library-store").openPersonalLibrary(account);try{return await store.read();}finally{store.close();}};const sid=n=>n.toString(16).padStart(32,"0"),stamp="a".repeat(64),states=new Map();let counter=500;window.publicationLog=[];const send=async(target,read,body,signal)=>{if(signal.aborted)throw Error("aborted");window.publicationLog.push({key:target.key,body});let state=states.get(target.key);if(!state){state={consent:null,generation:null,stage:null,tracks:[],playlists:[]};states.set(target.key,state);}if(body.op==="view")return {membership_id:target.proof.membership_id,can_publish:true,catalogue_version:stamp,consent:state.consent,publishers:state.generation?[{publisher_id:target.publisherId,generation:state.generation,track_count:state.tracks.length,playlist_count:state.playlists.length}]:[]};if(read)throw Error("write on read");if(body.op==="consent"){if(body.expected!==(state.consent?.generation??null))throw Error("stale consent");state.consent={generation:sid(++counter),allowed:body.allowed};if(!body.allowed){state.generation=null;state.stage=null;state.tracks=[];state.playlists=[];}return {generation:state.consent.generation};}if(!state.consent?.allowed||body.consent_generation!==state.consent.generation)throw Error("invalid consent");if(body.op==="begin"){if(body.expected!==state.generation||state.stage)throw Error("invalid begin");state.stage={generation:sid(++counter),tracks:[],playlists:[],index:0};return {generation:state.stage.generation};}if(!state.stage||body.generation!==state.stage.generation)throw Error("invalid stage");if(body.op==="append"){if(body.index!==state.stage.index)throw Error("invalid index");state.stage[body.kind].push(...body.items);return {next_index:++state.stage.index};}if(body.op==="commit"){state.generation=state.stage.generation;state.tracks=state.stage.tracks;state.playlists=state.stage.playlists;state.stage=null;return {generation:state.generation};}if(body.op==="abort"){state.stage=null;return {ok:true};}throw Error("unknown op");};window.publicationStates=()=>Array.from(states.values());window.mountPublication=(account,membership,withImport=false)=>{const target=require("./publication-runtime").publicationTarget({slug:"friday",scope:{meetingId:sid(101),connectionId:sid(102),membershipId:sid(membership),locationId:"lounge"},hint:{protocol:1,catalogue_version:stamp},self:sid(104),media:{meeting_id:sid(101),joined:true,occupied:false,track_layout_max:2}});require("react-dom").flushSync(()=>root.render(React.createElement(Panel,{key:account,account,publication:{target,send},renderLayout:withImport?(settings,importZone)=>React.createElement(React.Fragment,null,settings,React.createElement("div",{id:"import-host"},importZone)):undefined,activePlaylist:withImport?sid(3):null})));};window.seedPublication=async bytes=>{const dir=await navigator.storage.getDirectory(),handle=await dir.getFileHandle("native-fixture.wav",{create:true}),writer=await handle.createWritable();await writer.write(new Uint8Array(bytes));await writer.close();const store=await require("./library-store").openPersonalLibrary("fixture-C");try{let record=await store.read();record=await store.apply({kind:"add",tracks:[{id:sid(1),title:"Native fixture",artist:"",durationMs:1000,handle},{id:sid(2),title:"Unavailable fixture",artist:"",durationMs:null}]},record.revision);record=await store.apply({kind:"putPlaylist",playlist:{id:sid(3),title:"Fixture cassette",trackIds:[sid(1),sid(2),sid(1)]}},record.revision);await store.apply({kind:"consent",allowed:true},record.revision);}finally{store.close();}};window.switchAccount("fixture-A");})();`;
const browser=await chromium.launch({headless:true});
try{
 const context=await browser.newContext({serviceWorkers:"block",viewport:{width:390,height:800}}),origin="http://127.0.0.1:8765";
 await context.route("**/*",route=>{const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();if(u.pathname==="/")return route.fulfill({contentType:"text/html; charset=utf-8",body:'<!doctype html><html><head><meta charset="utf-8"></head><body><main id="root"></main><script src="/bundle.js"></script></body></html>'});if(u.pathname==="/bundle.js")return route.fulfill({contentType:"application/javascript; charset=utf-8",body:Buffer.from(bundle,"utf8")});return route.abort();});
 const page=await context.newPage();page.on("dialog",d=>void d.accept());const errors=[];page.on("pageerror",e=>errors.push(e.message));await page.goto(origin+"/");assert.equal(await page.evaluate(()=>document.characterSet),"UTF-8");
 const button=(name,p=page)=>p.getByRole("button",{name,exact:true});
 const open=async(p=page)=>{await button("Моя музыкальная библиотека",p).click();await expect(p.getByText("Публикация коллекции: выключена",{exact:true})).toBeVisible();};
 await open();
 const wav=Buffer.alloc(16044);wav.write("RIFF",0);wav.writeUInt32LE(wav.length-8,4);wav.write("WAVEfmt ",8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write("data",36);wav.writeUInt32LE(16000,40);
 const wavB=Buffer.from(wav);wavB[44]=1;const wavDrop=Buffer.from(wav);wavDrop[44]=2;const wavPortal=Buffer.from(wav);wavPortal[44]=3;
 await page.locator('input[type=file][multiple]').first().setInputFiles([{name:"fixture-a.wav",mimeType:"audio/wav",buffer:wav},{name:"fixture-b.wav",mimeType:"audio/wav",buffer:wavB}]);
 await expect(page.getByText(/Добавлено: 2\. Пропущено: 0\./)).toBeVisible();
 await page.locator('input[type=file][multiple]').first().setInputFiles([{name:"renamed.wav",mimeType:"audio/wav",buffer:wav}]);
 await expect(page.getByText(/Композиция уже есть в списке/).first()).toBeVisible();
 await expect(page.getByRole("article")).toHaveCount(2);
 await page.getByLabel("Поиск",{exact:true}).fill("fixture-a");await expect(page.getByRole("article")).toHaveCount(1);
 await page.getByRole("article").first().locator("summary").click();await button("Проверить доступ").click();await expect(page.getByText(/1 с · Доступен/)).toBeVisible();
 await page.getByLabel("Поиск",{exact:true}).fill("");await expect(page.getByRole("article")).toHaveCount(2);
 await expect(button("Добавить на одну сессию")).toHaveCount(0);await expect(button("Папка на одну сессию")).toHaveCount(0);await expect(page.locator("[data-library-track-head] [data-library-icon]")).toHaveCount(4);
 console.log("PASS: actual React import, compact icon rows, search and local metadata inspection");
 await page.getByLabel("Название новой кассеты").fill("Fixture cassette");await button("Создать кассету").click();await expect(page.getByLabel("Кассета",{exact:true}).locator("option")).toHaveCount(2);
 const cassette=(await page.evaluate(()=>window.readLibrary("fixture-A"))).playlists[0].id;
 if(await page.getByRole("article").filter({hasText:"fixture-a"}).locator("details:not([open]) summary").count())await page.getByRole("article").filter({hasText:"fixture-a"}).locator("summary").click();await page.getByLabel("Добавить fixture-a в кассету").selectOption(cassette);await expect.poll(async()=> (await page.evaluate(()=>window.readLibrary("fixture-A"))).playlists[0].trackIds.length).toBe(1);
 await page.getByRole("article").filter({hasText:"fixture-b"}).locator("summary").click();await page.getByLabel("Добавить fixture-b в кассету").selectOption(cassette);await expect.poll(async()=> (await page.evaluate(()=>window.readLibrary("fixture-A"))).playlists[0].trackIds.length).toBe(2);
 await page.getByLabel("Кассета",{exact:true}).selectOption(cassette);await button("Переместить позицию 2 выше").click();await expect(page.getByText("1. fixture-b",{exact:true})).toBeVisible();
 const article=page.getByRole("article").filter({hasText:"fixture-a"});await article.getByRole("button",{name:"Удалить ссылку",exact:true}).click();await expect(page.getByRole("article")).toHaveCount(1);await button("Отменить удаление ссылки").click();await expect(page.getByRole("article")).toHaveCount(2);await expect(page.getByText("2. fixture-a",{exact:true})).toBeVisible();
 console.log("PASS: cassette creation, ordered entries, reference removal and undo");
 const tab=await context.newPage();await tab.goto(origin+"/");await open(tab);
 await button("Просмотреть метаданные").click();await expect(page.getByText("fixture-a",{exact:true}).first()).toBeVisible();await button("Разрешить публикацию").click();await expect(tab.getByText("Публикация коллекции: разрешена",{exact:true})).toBeVisible();
 await button("Отозвать согласие",tab).click();await expect(page.getByText("Публикация коллекции: выключена",{exact:true})).toBeVisible();
 console.log("PASS: explicit consent preview and cross-tab revocation");
 await page.evaluate(()=>window.switchAccount("fixture-B"));await open();await expect(page.getByText("Нет композиций.",{exact:true})).toBeVisible();await page.evaluate(()=>window.switchAccount("fixture-A"));await open();await expect(page.getByRole("article")).toHaveCount(2);
 await page.reload();await open();await expect(page.getByRole("article")).toHaveCount(2);await page.getByRole("article").first().locator("summary").click();await page.getByRole("article").first().getByRole("button",{name:"Проверить доступ",exact:true}).click();await expect(page.getByText(/Нужно заново выбрать файл/)).toBeVisible();
 assert.deepEqual(errors,[]);console.log("PASS: authenticated-key lifecycle fixture, reload and session-only relink");
 await page.evaluate(bytes=>window.seedPublication(bytes),Array.from(wav));
 await page.evaluate(()=>window.mountPublication("fixture-C",103));
 await expect(button("Моя музыкальная библиотека")).toHaveAttribute("aria-expanded","false");
 await expect.poll(async()=>await page.evaluate(()=>window.publicationStates()[0]?.tracks.length??0)).toBe(1);
 const published=await page.evaluate(()=>window.publicationStates()[0]);assert.deepEqual(published.tracks.map(t=>t.title),["Native fixture"]);assert.equal(published.playlists[0].track_ids.length,2);assert.ok(!JSON.stringify(await page.evaluate(()=>window.publicationLog)).includes("native-fixture.wav"));
 console.log("PASS: automatic publication before editor opens, real persisted native file handle");
 await tab.evaluate(()=>window.switchAccount("fixture-C"));await button("Моя музыкальная библиотека",tab).click();await expect(tab.getByText("Публикация коллекции: разрешена",{exact:true})).toBeVisible();
 await button("Отозвать согласие",tab).click();await expect.poll(async()=>await page.evaluate(()=>window.publicationStates()[0]?.consent?.allowed)).toBe(false);assert.equal(await page.evaluate(()=>window.publicationStates()[0].generation),null);
 await button("Просмотреть метаданные",tab).click();tab.on("dialog",d=>void d.accept());await button("Разрешить публикацию",tab).click();await expect.poll(async()=>await page.evaluate(()=>window.publicationStates()[0]?.tracks.length??0)).toBe(1);
 await page.evaluate(()=>window.mountPublication("fixture-C",105));await expect.poll(async()=>await page.evaluate(()=>window.publicationStates()[1]?.tracks.length??0)).toBe(1);
 const history=await page.evaluate(()=>window.publicationLog);assert.equal(history.filter(x=>x.body.op==="commit"&&x.body.membership_id.endsWith("69")).length,1);
 assert.deepEqual(errors,[]);console.log("PASS: cross-tab withdrawal, explicit re-consent and fresh scope publication");
 console.log("SamePlace M04C1b React library acceptance: PASS (6 scenarios; isolated Chromium, synthetic server port)");
 await expect(button("Моя музыкальная библиотека")).toHaveAttribute("aria-expanded","false");
 // The catalogue contains only the readable track, but the local library keeps
 // BOTH seeded references, including the unavailable one. Do not confuse them.
 const localSnapshot=()=>page.evaluate(async()=>{const r=await window.readLibrary("fixture-C");return {tracks:r.tracks.map(t=>({id:t.id,title:t.title})),playlists:r.playlists,publicationConsent:r.publicationConsent};});
 const beforeDrop=await localSnapshot();
 assert.deepEqual(beforeDrop.tracks.map(t=>t.title).sort(),["Native fixture","Unavailable fixture"]);
 assert.equal(new Set(beforeDrop.tracks.map(t=>t.id)).size,2);
 const priorIds=new Set(beforeDrop.tracks.map(t=>t.id));
 await page.locator('[data-music-library="true"]').evaluate((element,bytes)=>{const dataTransfer=new DataTransfer();dataTransfer.items.add(new File([new Uint8Array(bytes)],"drop-fixture.wav",{type:"audio/wav"}));element.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer}));},Array.from(wavDrop));
 await expect(button("Моя музыкальная библиотека")).toHaveAttribute("aria-expanded","true");await expect(page.getByText(/Добавлено: 1\. Пропущено: 0\./)).toBeVisible();
 await expect.poll(async()=> (await localSnapshot()).tracks.length).toBe(beforeDrop.tracks.length+1);
 const afterDrop=await localSnapshot();
 assert.deepEqual(afterDrop.tracks.filter(t=>priorIds.has(t.id)),beforeDrop.tracks,"Existing local references must remain unchanged");
 const added=afterDrop.tracks.filter(t=>!priorIds.has(t.id));
 assert.equal(added.length,1);assert.equal(added[0].title,"drop-fixture");
 assert.equal(new Set(afterDrop.tracks.map(t=>t.id)).size,3);
 assert.deepEqual(afterDrop.playlists,beforeDrop.playlists,"Drop must preserve cassette entries");
 assert.equal(afterDrop.publicationConsent,beforeDrop.publicationConsent,"Drop must preserve consent");
 assert.deepEqual(errors,[]);console.log("PASS: drop audio directly onto collapsed account-bound library surface");console.log("SamePlace M05 room library drop: PASS (1 additional scenario)");
 await button("Моя музыкальная библиотека").click();await expect(button("Моя музыкальная библиотека")).toHaveAttribute("aria-expanded","false");
 await page.evaluate(()=>window.mountPublication("fixture-C",105,true));
 const portal=page.locator('#import-host [data-music-drop-zone="true"]');await expect(portal).toBeVisible();
 const beforePortal=await localSnapshot();
 await portal.evaluate((element,bytes)=>{const dataTransfer=new DataTransfer();dataTransfer.items.add(new File([new Uint8Array(bytes)],"portal-fixture.wav",{type:"audio/wav"}));element.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer}));},Array.from(wavPortal));
 await expect(portal.getByText(/В активную кассету: 1/)).toBeVisible();await expect(button("Моя музыкальная библиотека")).toHaveCount(0);await expect(button("Добавить файлы")).toBeVisible();await expect(page.locator("[data-library-track-list]")).toHaveCount(0);
 await button("Правила публикации").click();const rules=page.getByRole("dialog",{name:"Правила публикации",exact:true});await expect(rules).toBeVisible();await expect(rules.getByText(/Файлы остаются на этом устройстве/)).toBeVisible();await expect(rules.getByText(/Ссылки сохраняются на устройстве/)).toBeVisible();await expect(rules.getByRole("button",{name:"Вернуться в библиотеку"})).toBeFocused();await rules.getByRole("button",{name:"Вернуться в библиотеку"}).click();await expect(button("Правила публикации")).toBeFocused();
 await button("Управление ссылками").click();const links=page.getByRole("dialog",{name:"Управление ссылками",exact:true});await expect(links.locator("[data-library-track-list]")).toBeVisible();await expect(links.getByRole("button",{name:"Создать кассету"})).toBeVisible();await page.keyboard.press("Escape");await expect(links).toHaveCount(0);await expect(button("Управление ссылками")).toBeFocused();await expect(page.locator("[data-library-track-list]")).toHaveCount(0);console.log("PASS: compact settings, publication rules, link management and focus return");
 const afterPortal=await localSnapshot();const portalTrack=afterPortal.tracks.find(t=>t.title==="portal-fixture");assert.ok(portalTrack);assert.deepEqual(afterPortal.playlists[0].trackIds,[...beforePortal.playlists[0].trackIds,portalTrack.id]);
 await expect.poll(async()=>await page.evaluate(id=>window.publicationStates()[1]?.playlists[0]?.track_ids.includes(id)??false,portalTrack.id)).toBe(true);
 assert.deepEqual(errors,[]);console.log("PASS: composed main drawer drop appends to active cassette without opening library settings");
}finally{await browser.close();}
