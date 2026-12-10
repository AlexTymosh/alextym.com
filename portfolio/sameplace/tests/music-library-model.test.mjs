import assert from "node:assert/strict";
import {test,after} from "node:test";
import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const host=createRequire(resolve(root,"frontend/package.json"));
const out=mkdtempSync(join(tmpdir(),"sameplace-music-model-"));
after(()=>rmSync(out,{recursive:true,force:true}));
execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM,DOM.Iterable","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/music/library-store.ts")],{stdio:"inherit"});
const req=createRequire(join(out,"entry.cjs"));
const {emptyLibrary,validLibrary,validAccountKey,changeLibrary,LIBRARY_LIMITS}=req("./library-model.js");
const {openPersonalLibrary}=req("./library-store.js");
const id=n=>n.toString(16).padStart(32,"0");
const track=(n,extra={})=>({id:id(n),title:`Track ${n}`,artist:"",durationMs:null,...extra});
const add=(...tracks)=>({kind:"add",tracks});
const put=(n,trackIds,title="Cassette")=>({kind:"putPlaylist",playlist:{id:id(n),title,trackIds}});
const invalid=(state,cmd)=>assert.throws(()=>changeLibrary(state,cmd),/MUSIC_LIBRARY_INVALID/);

test("defaults never grant publication, missing policy is remove",()=>{
 const s=emptyLibrary();assert.deepEqual(s,{schema:1,revision:0,publicationConsent:false,missingPolicy:"remove",tracks:[],playlists:[]});assert.ok(validLibrary(s));assert.notEqual(emptyLibrary().tracks,s.tracks);
});
test("account keys are opaque and case-sensitive, not normalized",()=>{
 for(const value of [null,undefined,""," a","a ","a\n", "a".repeat(257),2])assert.equal(validAccountKey(value),false);assert.equal(validAccountKey("account-A"),true);
});
test("tracks are shared by playlists using references, not copied file data",()=>{
 let s=changeLibrary(emptyLibrary(),add(track(1),track(2)));const base=s;
 s=changeLibrary(s,put(11,[id(1),id(2),id(1)]));s=changeLibrary(s,put(12,[id(1)]));
 assert.equal(s.tracks.length,2);assert.equal(s.playlists.length,2);assert.equal(s.revision,3);assert.deepEqual(base.playlists,[]);
});
test("edit and relink retain identity and playlist references",()=>{
 let s=changeLibrary(emptyLibrary(),add(track(1)));s=changeLibrary(s,put(11,[id(1)]));s=changeLibrary(s,{kind:"edit",id:id(1),title:"New title",artist:"Artist",durationMs:12345});s=changeLibrary(s,{kind:"relink",id:id(1)});
 assert.deepEqual(s.tracks,[track(1,{title:"New title",artist:"Artist",durationMs:12345})]);assert.deepEqual(s.playlists[0].trackIds,[id(1)]);
});
test("explicit reference removal removes all playlist occurrences, not the other tracks",()=>{
 let s=changeLibrary(emptyLibrary(),add(track(1),track(2)));s=changeLibrary(s,put(11,[id(1),id(2),id(1)]));s=changeLibrary(s,put(12,[id(1)]));const old=s;
 s=changeLibrary(s,{kind:"remove",id:id(1)});assert.deepEqual(s.tracks,[track(2)]);assert.deepEqual(s.playlists.map(p=>p.trackIds),[[id(2)],[]]);assert.equal(old.tracks.length,2);
 s=changeLibrary(s,{kind:"removePlaylist",id:id(11)});assert.deepEqual(s.tracks,[track(2)]);assert.equal(s.playlists.length,1);
});
test("consent and missing policy are independent and explicit",()=>{
 let s=changeLibrary(emptyLibrary(),{kind:"consent",allowed:true});s=changeLibrary(s,{kind:"missingPolicy",policy:"keep"});s=changeLibrary(s,{kind:"consent",allowed:false});assert.equal(s.publicationConsent,false);assert.equal(s.missingPolicy,"keep");
 invalid(s,{kind:"consent",allowed:1});invalid(s,{kind:"missingPolicy",policy:"delete-file"});
});
test("reject raw bytes, file objects, arbitrary path fields and spoofed handles",()=>{
 for(const extra of [{path:"C:/secret/music.mp3"},{file:new Blob(["fixture"])},{bytes:new Uint8Array(2)},{handle:{kind:"file",name:"fake"}},{url:"blob:fixture"}])invalid(emptyLibrary(),add(track(1,extra)));
});
test("reject invalid metadata and unknown schemas without replacing records",()=>{
 for(const extra of [{title:" "},{title:"x".repeat(257)},{artist:"x".repeat(129)},{title:"a\n"},{durationMs:-1},{durationMs:1.5},{durationMs:3600001},{id:"bad"}])invalid(emptyLibrary(),add(track(1,extra)));
 assert.equal(validLibrary({...emptyLibrary(),schema:2}),false);assert.equal(validLibrary({...emptyLibrary(),tracks:Array(1)}),false);invalid({...emptyLibrary(),revision:Number.MAX_SAFE_INTEGER},add(track(1)));
});
test("reject duplicate tracks and dangling playlist references atomically",()=>{
 const s=changeLibrary(emptyLibrary(),add(track(1)));invalid(s,add(track(2),track(1)));invalid(s,put(11,[id(2)]));invalid(s,{kind:"remove",id:id(2)});assert.equal(s.tracks.length,1);assert.equal(s.revision,1);
});
test("batch, track, playlist and entry limits are enforced",()=>{
 invalid(emptyLibrary(),add(...Array.from({length:101},(_,i)=>track(i))));
 let s={...emptyLibrary(),tracks:Array.from({length:LIBRARY_LIMITS.tracks},(_,i)=>track(i))};assert.ok(validLibrary(s));invalid(s,add(track(6000)));
 s={...emptyLibrary(),tracks:[track(1)],playlists:Array.from({length:50},(_,i)=>({id:id(i),title:"P",trackIds:[id(1)]}))};assert.ok(validLibrary(s));invalid(s,put(51,[]));invalid(s,put(1,Array(1001).fill(id(1))));
});
test("missing IndexedDB fails explicitly, never claims persistence",async()=>{
 await assert.rejects(openPersonalLibrary("account"),/MUSIC_LIBRARY_STORAGE_UNAVAILABLE/);await assert.rejects(openPersonalLibrary(""),/MUSIC_LIBRARY_INVALID/);
});
