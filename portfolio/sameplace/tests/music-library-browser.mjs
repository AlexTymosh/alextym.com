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
 execFileSync(process.execPath,[host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","ES2020","--lib","ES2020,DOM,DOM.Iterable","--skipLibCheck","--outDir",temp,resolve(root,"portfolio/sameplace/frontend/src/music/library-store.ts")],{stdio:"inherit"});
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({serviceWorkers:"block"});
 await context.route("**/*",route=>{
   const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();
   if(u.pathname==="/")return route.fulfill({contentType:"text/html",body:"<!doctype html><html><body>Local library acceptance</body></html>"});
   const name=u.pathname.slice(1).replace(/\.js$/,"");
   if(!["library-store","library-model"].includes(name))return route.abort();
   return route.fulfill({contentType:"text/javascript",path:join(temp,name+".js")});
 });
 async function page(account){const p=await context.newPage();await p.goto(origin+"/");await bind(p,account);return p;}
 async function bind(p,account){await p.evaluate(async account=>{const {openPersonalLibrary}=await import("/library-store.js");window.library=await openPersonalLibrary(account);},account);}
 async function summary(p){return p.evaluate(async()=>{const r=await window.library.read();return {revision:r.revision,consent:r.publicationConsent,policy:r.missingPolicy,ids:r.tracks.map(t=>t.id).sort(),playlists:r.playlists};});}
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
 // OPFS is only a source of a native handle for this isolated test. Production
 // never creates or copies a music file into OPFS or IndexedDB.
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
   const bad={schema:99,marker:"never overwrite"};const db=await new Promise((ok,fail)=>{const req=indexedDB.open("sameplace.personal-music",1);req.onsuccess=()=>ok(req.result);req.onerror=fail;});
   await new Promise((ok,fail)=>{const tx=db.transaction("libraries","readwrite");tx.objectStore("libraries").put(bad,"account-B");tx.oncomplete=ok;tx.onabort=fail;});
   let result;try{await window.library.apply({kind:"add",tracks:[{id:"f".repeat(32),title:"Fixture",artist:"",durationMs:null}]});result="accepted";}catch(e){result=e.message;}
   const record=await new Promise((ok,fail)=>{const tx=db.transaction("libraries","readonly");const r=tx.objectStore("libraries").get("account-B");r.onsuccess=()=>ok(r.result);r.onerror=fail;});db.close();return {result,record};
 });assert.deepEqual(corruption,{result:"MUSIC_LIBRARY_INVALID",record:{schema:99,marker:"never overwrite"}});assert.deepEqual(await summary(a),saved);
 console.log("PASS: invalid stored data is never replaced or erased");
 for(const p of [a,b,other])await p.evaluate(()=>window.library.close());
 console.log("SamePlace M03A real IndexedDB acceptance: PASS (6 scenarios; Chromium, synthetic native handle)");
}finally{if(browser)await browser.close();rmSync(temp,{recursive:true,force:true});}
