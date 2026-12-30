#!/usr/bin/env node
// Local isolated Chromium acceptance; no actual personal file, server or network.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const host=createRequire(resolve(root,"frontend/package.json"));
const {chromium}=host("@playwright/test");
const temp=mkdtempSync(join(tmpdir(),"sameplace-music-library-"));
const origin="http://127.0.0.1:8765";
const id=n=>n.toString(16).padStart(32,"0");
const track=n=>({id:id(n),title:`Fixture ${n}`,artist:"",durationMs:null});
let browser;
try{
 execFileSync(process.execPath,[host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","ES2020","--lib","ES2020,DOM,DOM.Iterable","--skipLibCheck","--outDir",temp,resolve(root,"portfolio/sameplace/frontend/src/music/library-files.ts")],{stdio:"inherit"});
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({serviceWorkers:"block"});
 await context.route("**/*",route=>{
   const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();
   if(u.pathname==="/")return route.fulfill({contentType:"text/html",body:"<!doctype html><html><body>Local library acceptance</body></html>"});
   const name=u.pathname.slice(1).replace(/\.js$/,"");
   if(!["library-store","library-model","library-files"].includes(name))return route.abort();
   return route.fulfill({contentType:"text/javascript",path:join(temp,name+".js")});
 });
 async function page(account){const p=await context.newPage();await p.goto(origin+"/");await bind(p,account);return p;}
 async function bind(p,account){await p.evaluate(async account=>{const {openPersonalLibrary}=await import("/library-store.js");window.library=await openPersonalLibrary(account);},account);}
 async function summary(p){return p.evaluate(async()=>{const r=await window.library.read();return {revision:r.revision,consent:r.publicationConsent,policy:r.missingPolicy,ids:r.tracks.map(t=>t.id).sort(),playlists:r.playlists};});}
 const legacyPage=await context.newPage();await legacyPage.goto(origin+"/");
 await legacyPage.evaluate(async()=>{const db=await new Promise((ok,fail)=>{const req=indexedDB.open("sameplace.personal-music",1);req.onupgradeneeded=()=>req.result.createObjectStore("libraries");req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);});await new Promise((ok,fail)=>{const tx=db.transaction("libraries","readwrite");tx.objectStore("libraries").put({schema:1,revision:7,publicationConsent:false,missingPolicy:"keep",tracks:[],playlists:[]},"legacy-account");tx.oncomplete=ok;tx.onerror=fail;});db.close();});
 await bind(legacyPage,"legacy-account");assert.equal((await summary(legacyPage)).revision,7);await legacyPage.evaluate(()=>window.library.close());await legacyPage.close();
 const a=await page("account-A"),b=await page("account-A"),other=await page("account-B");
 assert.deepEqual(await summary(a),{revision:0,consent:false,policy:"remove",ids:[],playlists:[]});
 const concurrent=await Promise.all([a.evaluate(t=>window.library.apply({kind:"add",tracks:[t]}),track(1)),b.evaluate(t=>window.library.apply({kind:"add",tracks:[t]}),track(2))]);
 assert.deepEqual(concurrent.map(r=>r.revision).sort(),[1,2]);assert.deepEqual((await summary(a)).ids,[id(1),id(2)]);assert.deepEqual((await summary(other)).ids,[]);
 console.log("PASS: real IndexedDB concurrent tabs and account isolation");
 await a.evaluate(async playlist=>{const r=await window.library.read();await window.library.apply({kind:"putPlaylist",playlist},r.revision);},{id:id(10),title:"Cassette",trackIds:[id(1),id(2),id(1)]});
 await b.evaluate(async()=>{const r=await window.library.read();await window.library.apply({kind:"consent",allowed:true},r.revision);});
 await a.evaluate(async()=>{const r=await window.library.read();await window.library.apply({kind:"missingPolicy",policy:"ask"},r.revision);});
 const before=await summary(a);assert.equal(before.consent,true);assert.equal(before.policy,"ask");assert.equal((await summary(other)).consent,false);
 assert.equal(await b.evaluate(async revision=>{try{await window.library.apply({kind:"consent",allowed:false},revision);return "accepted";}catch(e){return e.message;}},before.revision-1),"MUSIC_LIBRARY_CONFLICT");
 assert.deepEqual(await summary(a),before);
 console.log("PASS: consent, playlist and stale-revision conflict");
 // OPFS is only a source of a native handle for this isolated legacy-mode test.
 // The M13 production-mode case below checks the separate IndexedDB copy store.
 const native=await a.evaluate(async t=>{const dir=await navigator.storage.getDirectory();const h=await dir.getFileHandle("fixture.bin",{create:true});const w=await h.createWritable();await w.write("synthetic fixture");await w.close();await window.library.apply({kind:"add",tracks:[{...t,handle:h}]});return h.kind;},track(3));assert.equal(native,"file");
 await a.evaluate(()=>window.library.close());await a.reload();await bind(a,"account-A");
 const reloaded=await a.evaluate(async id=>{const r=await window.library.read();const t=r.tracks.find(t=>t.id===id);return {native:t.handle instanceof FileSystemFileHandle,text:await (await t.handle.getFile()).text(),keys:Object.keys(t).sort()};},id(3));
 assert.deepEqual(reloaded,{native:true,text:"synthetic fixture",keys:["artist","durationMs","handle","id","title"]});
 assert.equal((await summary(a)).consent,true);assert.deepEqual((await summary(a)).playlists,before.playlists);
 console.log("PASS: native handle, settings and playlists survive page reload");
 const removal=await a.evaluate(async id=>{const r=await window.library.read();const h=r.tracks.find(t=>t.id===id).handle;await window.library.apply({kind:"remove",id},r.revision);return await (await h.getFile()).text();},id(3));assert.equal(removal,"synthetic fixture");
 assert.ok(!(await summary(a)).ids.includes(id(3)));
 console.log("PASS: removing a reference leaves the source untouched");
 const saved=await summary(b);
 const cancelled=await b.evaluate(async t=>{const pending=window.library.apply({kind:"add",tracks:[t]});window.library.close();try{await pending;return "accepted";}catch(e){return e.message;}},track(4));assert.equal(cancelled,"MUSIC_LIBRARY_CLOSED");await bind(b,"account-A");assert.deepEqual(await summary(b),saved);
 console.log("PASS: account close aborts pending transactions");
 const corruption=await other.evaluate(async()=>{
   const bad={schema:99,marker:"never overwrite"};const db=await new Promise((ok,fail)=>{const req=indexedDB.open("sameplace.personal-music");req.onsuccess=()=>ok(req.result);req.onerror=fail;});
   await new Promise((ok,fail)=>{const tx=db.transaction("libraries","readwrite");tx.objectStore("libraries").put(bad,"account-B");tx.oncomplete=ok;tx.onabort=fail;});
   let result;try{await window.library.apply({kind:"add",tracks:[{id:"f".repeat(32),title:"Fixture",artist:"",durationMs:null}]});result="accepted";}catch(e){result=e.message;}
   const record=await new Promise((ok,fail)=>{const tx=db.transaction("libraries","readonly");const r=tx.objectStore("libraries").get("account-B");r.onsuccess=()=>ok(r.result);r.onerror=fail;});db.close();return {result,record};
 });assert.deepEqual(corruption,{result:"MUSIC_LIBRARY_INVALID",record:{schema:99,marker:"never overwrite"}});assert.deepEqual(await summary(a),saved);
 console.log("PASS: invalid stored data is never replaced or erased");
 // Real native directory and file handles with synthetic OPFS audio fixtures.
 const fileGate=await page("file-account");
 const fileEvidence=await fileGate.evaluate(async()=>{
   const {LibraryFiles,removalUndo,readAudioTags,audioFingerprint}=await import("/library-files.js");
   const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle("audio-fixture",{create:true});
   const h=await dir.getFileHandle("fixture.wav",{create:true});
   const bytes=new Uint8Array(44+16000),v=new DataView(bytes.buffer),ascii=(offset,text)=>Array.from(text).forEach((c,i)=>bytes[offset+i]=c.charCodeAt(0));
   ascii(0,"RIFF");v.setUint32(4,bytes.length-8,true);ascii(8,"WAVE");ascii(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);ascii(36,"data");v.setUint32(40,16000,true);
   const w=await h.createWritable();await w.write(bytes);await w.close();
   const files=new LibraryFiles(window.library);window.files=files;
   const different=bytes.slice();different[44]=1;
   const result=await files.importSources([dir,new File([different],"fallback.wav",{type:"audio/wav"}),new File([bytes],"renamed.wav",{type:"audio/wav"}),new File(["x"],"invalid.exe")],await window.library.read());
   if(result.duplicates!==1||result.record.tracks.filter(t=>t.fingerprint).length!==2||result.record.tracks.filter(t=>t.fingerprint).some(t=>t.durationMs!==1000))throw Error("Duplicate import or duration regression");
   const tag=new Uint8Array(128);tag.set(new TextEncoder().encode("TAG"));tag.set(new TextEncoder().encode("Song title"),3);tag.set(new TextEncoder().encode("Artist name"),33);
   const parsed=await readAudioTags(new Blob([tag]));if(parsed.title!=="Song title"||parsed.artist!=="Artist name")throw Error("ID3v1 metadata regression");
   if(await audioFingerprint(new Blob([bytes]),new AbortController().signal)===await audioFingerprint(new Blob([different]),new AbortController().signal))throw Error("Distinct audio fingerprint collision");
   const native=result.record.tracks.find(t=>t.handle),fallback=result.record.tracks.find(t=>!t.handle);
   const probe=await files.inspect(native),session=await files.access(fallback);
   const playlist={id:"f".repeat(32),title:"Fixture cassette",trackIds:[native.id,fallback.id,native.id]};
   const before=await window.library.apply({kind:"putPlaylist",playlist},result.record.revision);
   const removed=await window.library.apply({kind:"remove",id:native.id},before.revision),undo=removalUndo(before,native.id,removed);
   const restored=await window.library.apply(undo.command,undo.revision);
   return {added:result.added,skipped:result.skipped,probe,session:session.state,nativeId:native.id,fallbackId:fallback.id,undo:JSON.stringify(restored.playlists[0])===JSON.stringify(playlist),sourceSize:(await h.getFile()).size};
 });
 assert.equal(fileEvidence.added,2);assert.equal(fileEvidence.skipped,1);assert.deepEqual(fileEvidence.probe,{state:"ready",durationMs:1000});assert.equal(fileEvidence.session,"ready");assert.equal(fileEvidence.undo,true);assert.equal(fileEvidence.sourceSize,16044);
 console.log("PASS: native folder import, fallback files, metadata probe and playlist undo");
 await fileGate.evaluate(()=>window.files.close());await fileGate.reload();await bind(fileGate,"file-account");
 const reloadEvidence=await fileGate.evaluate(async({nativeId,fallbackId})=>{
   const {LibraryFiles}=await import("/library-files.js");const files=new LibraryFiles(window.library);const record=await window.library.read(),native=record.tracks.find(t=>t.id===nativeId),fallback=record.tracks.find(t=>t.id===fallbackId);
   const before=await files.access(fallback),persistent=await files.inspect(native);
   // A relink to an already registered file must fail without changing the library.
   let rejected=false;try{await files.relink(fallback,native.handle,record.revision);}catch(error){if(error.message!=="MUSIC_LIBRARY_DUPLICATE")throw error;rejected=true;}
   const unchanged=await window.library.read();if(!rejected||unchanged.revision!==record.revision||unchanged.tracks.find(t=>t.id===fallbackId).fingerprint!==fallback.fingerprint||(await files.access(fallback)).state!=="relink")throw Error("Duplicate relink must leave the original reference intact");
   // Recreate the exact distinct fallback bytes from the earlier import fixture.
   const different=new Uint8Array(await (await native.handle.getFile()).arrayBuffer());different[44]=1;
   const handle=await (await navigator.storage.getDirectory()).getFileHandle("restored-fallback.wav",{create:true});const writer=await handle.createWritable();await writer.write(different);await writer.close();
   await files.relink(fallback,handle,record.revision);const next=await window.library.read(),restored=next.tracks.find(t=>t.id===fallbackId),after=await files.inspect(restored);
   if(restored.fingerprint!==fallback.fingerprint||restored.id!==fallback.id||restored.fingerprint===native.fingerprint||next.revision!==record.revision+1||next.tracks.length!==record.tracks.length||JSON.stringify(next.playlists)!==JSON.stringify(record.playlists))throw Error("Relink must preserve the distinct reference and cassette membership");
   files.close();return {before:before.state,persistent,after};
 },fileEvidence);
 assert.deepEqual(reloadEvidence,{before:"relink",persistent:{state:"ready",durationMs:1000},after:{state:"ready",durationMs:1000}});
 console.log("PASS: native references persist; session fallback requires explicit relink after reload");
 const remembered=await a.evaluate(async()=>{const r=await window.library.read(),next=await window.library.apply({kind:"rememberQueue",ids:r.tracks.slice(0,2).map(t=>t.id)},r.revision);return next.queueIds;});
 await a.evaluate(()=>window.library.close());await a.reload();await bind(a,"account-A");
 assert.deepEqual(await a.evaluate(async()=> (await window.library.read()).queueIds),remembered);
 assert.deepEqual(await b.evaluate(async()=> (await window.library.read()).queueIds),remembered);
 const isolated=await page("m12-isolated-account");assert.equal(await isolated.evaluate(async()=> (await window.library.read()).queueIds),undefined);await isolated.evaluate(()=>window.library.close());
 await a.evaluate(async()=>{const r=await window.library.read();await window.library.apply({kind:"consent",allowed:false},r.revision);});
 assert.deepEqual(await b.evaluate(async()=> (await window.library.read()).queueIds),[]);
 console.log("PASS: remembered queue persists across reload and tabs, account isolation and withdrawal");
 // Production durable mode: actual File bytes, atomic metadata, account fences.
 const durable=await page("m13-durable"),isolatedAudio=await page("m13-other");
 const durableSaved=await durable.evaluate(async()=>{const {LibraryFiles}=await import("/library-files.js");const files=new LibraryFiles(window.library,()=>true,true);const blob=new File(["durable-test"],"song.mp3",{type:"audio/mpeg"});const result=await files.importSources([blob],await window.library.read(),undefined,true);const track=result.record.tracks[0];if(result.record.queueIds[0]!==track.id)throw Error("Selection not atomic");return {id:track.id,revision:result.record.revision};});
 await durable.evaluate(()=>window.library.close());await durable.reload();await bind(durable,"m13-durable");
 assert.equal(await durable.evaluate(async id=>(await window.library.readAudio(id)).text(),durableSaved.id),"durable-test");
 assert.equal(await isolatedAudio.evaluate(id=>window.library.readAudio(id),durableSaved.id),null);
 const result=await durable.evaluate(async id=>{const {LibraryFiles,removalUndo}=await import("/library-files.js");const files=new LibraryFiles(window.library,()=>true,true);const before=await window.library.read(),repeat=await files.importSources([new File(["durable-test"],"renamed.mp3")],before);if(repeat.added!==0||repeat.duplicates!==1||repeat.record.tracks.length!==1)throw Error("Duplicate persisted copy");const file=await window.library.readAudio(id),removed=await window.library.apply({kind:"remove",id},repeat.record.revision);if(await window.library.readAudio(id))throw Error("Copy not deleted");const undo=removalUndo(repeat.record,id,removed);await window.library.apply(undo.command,undo.revision,[{id,file}]);return {text:await (await window.library.readAudio(id)).text(),ids:(await window.library.read()).queueIds};},durableSaved.id);
 assert.deepEqual(result,{text:"durable-test",ids:[durableSaved.id]});
 const raceA=await page("m13-concurrent"),raceB=await page("m13-concurrent");
 const writes=await Promise.all([raceA.evaluate(async()=>{try{await window.library.apply({kind:"add",tracks:[{id:"1".repeat(32),title:"A",artist:"",durationMs:null,fingerprint:"a".repeat(64)}]});return "ok";}catch(e){return e.message;}}),raceB.evaluate(async()=>{try{await window.library.apply({kind:"add",tracks:[{id:"2".repeat(32),title:"B",artist:"",durationMs:null,fingerprint:"a".repeat(64)}]});return "ok";}catch(e){return e.message;}})]);
 assert.deepEqual(writes.sort(),["MUSIC_LIBRARY_DUPLICATE","ok"]);assert.equal(await raceA.evaluate(async()=> (await window.library.read()).tracks.length),1);
 await raceA.evaluate(()=>window.library.close());await raceB.evaluate(()=>window.library.close());
 await durable.evaluate(async()=>{const r=await window.library.read();await window.library.apply({kind:"removeAll"},r.revision);});assert.equal(await durable.evaluate(id=>window.library.readAudio(id),durableSaved.id),null);
 await durable.evaluate(()=>window.library.close());await isolatedAudio.evaluate(()=>window.library.close());console.log("PASS: M13 durable import, reload, duplicate, account isolation, undo and bulk removal");
 for(const p of [a,b,other])await p.evaluate(()=>window.library.close());
 console.log("SamePlace M03B local library acceptance: PASS (8 scenarios; Chromium, synthetic native handles and files)");
}finally{if(browser)await browser.close();rmSync(temp,{recursive:true,force:true});}
