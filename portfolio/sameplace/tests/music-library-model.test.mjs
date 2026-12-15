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
execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM,DOM.Iterable","--skipLibCheck","--outDir",out,resolve(root,"portfolio/sameplace/frontend/src/music/library-files.ts"),resolve(root,"portfolio/sameplace/frontend/src/music/library-view.ts")],{stdio:"inherit"});
const req=createRequire(join(out,"entry.cjs"));
const {emptyLibrary,validLibrary,validAccountKey,changeLibrary,LIBRARY_LIMITS,selectedQueueIds,roomQueueProjection}=req("./library-model.js");
const {openPersonalLibrary}=req("./library-store.js");
const id=n=>n.toString(16).padStart(32,"0");
const track=(n,extra={})=>({id:id(n),title:`Track ${n}`,artist:"",durationMs:null,...extra});
const add=(...tracks)=>({kind:"add",tracks});
const put=(n,trackIds,title="Cassette")=>({kind:"putPlaylist",playlist:{id:id(n),title,trackIds}});
const invalid=(state,cmd)=>assert.throws(()=>changeLibrary(state,cmd),/MUSIC_LIBRARY_INVALID/);

test("defaults never grant publication, missing policy is remove",()=>{
 const s=emptyLibrary();assert.deepEqual(s,{schema:1,revision:0,publicationConsent:false,missingPolicy:"remove",tracks:[],playlists:[]});assert.ok(validLibrary(s));assert.notEqual(emptyLibrary().tracks,s.tracks);
});
test("M14 selected playlist removal and undo preserve the library and consent boundaries",()=>{
 let s=changeLibrary(emptyLibrary(),{kind:"add",tracks:[track(1),track(2),track(3)],rememberQueue:true});
 s=changeLibrary(s,{kind:"putPlaylist",playlist:{id:id(10),title:"Cassette",trackIds:[id(1),id(2)]}});
 s=changeLibrary(s,{kind:"consent",allowed:true});
 const removed=changeLibrary(s,{kind:"forgetQueue",id:id(2)});assert.deepEqual(selectedQueueIds(removed),[id(1),id(3)]);assert.deepEqual(removed.tracks,s.tracks);assert.deepEqual(removed.playlists,s.playlists);
 assert.deepEqual(roomQueueProjection(removed).tracks.map(t=>t.id),[id(1),id(3)]);
 const restored=changeLibrary(removed,{kind:"restoreQueue",id:id(2),index:1});assert.deepEqual(restored.queueIds,s.queueIds);
 assert.throws(()=>changeLibrary(restored,{kind:"restoreQueue",id:id(2),index:1}),/MUSIC_LIBRARY_INVALID/);
 const legacy={...s,queueIds:undefined};assert.deepEqual(selectedQueueIds(legacy),s.queueIds);
 const withdrawn=changeLibrary(legacy,{kind:"consent",allowed:false});assert.deepEqual(selectedQueueIds(withdrawn),[]);assert.equal(roomQueueProjection(withdrawn).publicationConsent,false);
 const privateOnly=changeLibrary(emptyLibrary(),{kind:"add",tracks:[track(4)]});assert.deepEqual(roomQueueProjection(privateOnly).tracks,[]);assert.equal(roomQueueProjection(privateOnly).publicationConsent,false);
});
test("M12 persistent queue selection is explicit, bounded, and survives reload",()=>{
 let s=changeLibrary(emptyLibrary(),add(track(1),track(2),track(3)));
 assert.equal(s.queueIds,undefined);s=changeLibrary(s,{kind:"rememberQueue",ids:[id(2),id(1),id(2)]});
 assert.deepEqual(s.queueIds,[id(2),id(1)]);assert.equal(s.publicationConsent,false);assert.ok(validLibrary(JSON.parse(JSON.stringify(s))));
 assert.equal(validLibrary({...s,queueIds:[id(99)]}),false);assert.equal(validLibrary({...s,queueIds:[id(1),id(1)]}),false);
 invalid(s,{kind:"rememberQueue",ids:[id(99)]});
 const previous=s;s=changeLibrary(s,{kind:"remove",id:id(2)});assert.deepEqual(s.queueIds,[id(1)]);
 s=changeLibrary(s,{kind:"restore",track:previous.tracks[1],playlists:[],queueIndex:0});assert.deepEqual(s.queueIds,[id(2),id(1)]);
 s=changeLibrary(s,{kind:"consent",allowed:false});assert.deepEqual(s.queueIds,[]);assert.equal(s.tracks.length,3);
 s=changeLibrary(s,put(11,[id(1),id(2)]));s=changeLibrary(s,{kind:"removeAll"});assert.deepEqual(s.tracks,[]);assert.deepEqual(s.queueIds,[]);assert.deepEqual(s.playlists[0].trackIds,[]);
});
test("M13 exact fingerprints reject duplicate writes and reconcile legacy IDs",()=>{
 const hash="a".repeat(64),a=track(1,{fingerprint:hash}),b=track(2,{fingerprint:hash}),c=track(3,{fingerprint:"b".repeat(64)});
 const initial=changeLibrary(emptyLibrary(),add(a,c));
 assert.throws(()=>changeLibrary(initial,add(b)),/MUSIC_LIBRARY_DUPLICATE/);
 const old={...initial,tracks:[a,b,c],queueIds:[id(2),id(1),id(3)],playlists:[{id:id(10),title:"Cassette",trackIds:[id(2),id(3),id(1)]}]};
 const next=changeLibrary(old,{kind:"deduplicate"});
 assert.deepEqual(next.tracks.map(t=>t.id),[id(1),id(3)]);assert.deepEqual(next.queueIds,[id(1),id(3)]);assert.deepEqual(next.playlists[0].trackIds,[id(1),id(3),id(1)]);assert.equal(old.tracks.length,3);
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

const {supportedAudio,LibraryFiles,missingAction,removalUndo,captureDrop}=req("./library-files.js");
test("browser audio capability and extension are checked, not arbitrary MIME claims",()=>{
 const file=name=>({name,type:"application/octet-stream",size:10});
 for(const name of ["a.MP3","a.wav","a.flac","a.aac","a.m4a","a.ogg","a.opus"])assert.ok(supportedAudio(file(name),()=>true));
 for(const name of ["a.exe","a.mp3.exe","file"])assert.equal(supportedAudio(file(name),()=>true),false);
 assert.equal(supportedAudio({...file("a.mp3"),size:0},()=>true),false);assert.equal(supportedAudio(file("a.flac"),()=>false),false);
});
test("missing policy never treats denial, offline/unknown or unconfirmed absence as deletion",()=>{
 for(const policy of ["remove","keep","ask"])for(const status of ["permission","relink","unreadable","unsupported","ready"])assert.equal(missingAction(policy,status,true),"keep");
 assert.equal(missingAction("remove","missing-unconfirmed",false),"keep");
 for(const policy of ["remove","keep","ask"])assert.equal(missingAction(policy,"missing-unconfirmed",true),policy);
});
test("undo restores original playlist positions including duplicates and refuses incompatible playlist",()=>{
 let s=changeLibrary(emptyLibrary(),add(track(1),track(2)));s=changeLibrary(s,put(11,[id(1),id(2),id(1)]));
 const removed=changeLibrary(s,{kind:"remove",id:id(1)}),undo=removalUndo(s,id(1),removed);
 const restored=changeLibrary(removed,undo.command);assert.deepEqual(restored.playlists,s.playlists);assert.deepEqual(restored.tracks.map(t=>t.id).sort(),s.tracks.map(t=>t.id).sort());
 assert.throws(()=>changeLibrary(changeLibrary(removed,put(11,[])),undo.command),/MUSIC_LIBRARY_INVALID/);
});
function fakeStore(){let current=emptyLibrary(),active=true;return {async read(){return current;},async apply(cmd,revision){if(!active)throw Error("MUSIC_LIBRARY_CLOSED");if(revision!==current.revision)throw Error("MUSIC_LIBRARY_CONFLICT");current=changeLibrary(current,cmd);return current;},close(){active=false;}};}
test("fallback files stay in account session only; reload requires relink",async()=>{
 const store=fakeStore(),files=new LibraryFiles(store,()=>true),file=new File(["synthetic"],"song.mp3");
 const result=await files.importSources([file,new File(["x"],"bad.exe")],await store.read());assert.equal(result.added,1);assert.equal(result.skipped,1);const t=result.record.tracks[0];assert.deepEqual(Object.keys(t).sort(),["artist","durationMs","fingerprint","id","title"]);assert.match(t.fingerprint,/^[a-f0-9]{64}$/);assert.equal((await files.access(t)).file,file);
 const restarted=new LibraryFiles(store,()=>true);assert.deepEqual(await restarted.access(t),{state:"relink"});
 await restarted.relink(t,file,result.record.revision);assert.equal((await restarted.access(t)).file,file);files.close();await assert.rejects(files.access(t),/MUSIC_LIBRARY_CLOSED/);
});
test("drop acquires native handle synchronously and falls back when denied",async()=>{
 let called=false;const file=new File(["x"],"a.mp3");const promise=captureDrop({items:[{kind:"file",getAsFile:()=>file,getAsFileSystemHandle(){called=true;return Promise.reject(new Error("Denied"));}}],files:[]});assert.ok(called);assert.deepEqual(await promise,[file]);
});
test("import is bounded and uses current revisions across batches",async()=>{
 const store=fakeStore(),files=new LibraryFiles(store,()=>true),sources=Array.from({length:101},(_,i)=>new File([String(i)],`${i}.mp3`));const result=await files.importSources(sources,await store.read());assert.equal(result.record.revision,2);assert.equal(result.added,101);assert.equal(result.record.tracks.length,101);files.close();
});

const {libraryPage,playlistChange,appendPlaylist,consentPreview}=req("./library-view.js");
test("library view paginates, filters and retains distinct tracks in a cassette",()=>{
 let s={...emptyLibrary(),tracks:Array.from({length:60},(_,i)=>track(i))};s=changeLibrary(s,put(100,[id(2),id(2),id(3)]));
 assert.equal(libraryPage(s,"","",0).tracks.length,25);assert.equal(libraryPage(s,"","",99).tracks.length,10);assert.equal(libraryPage(s,id(100),"",0).total,2);assert.equal(libraryPage(s,"","TRACK 59",0).total,1);
});
test("cassette order can move and remove individual repeated entries",()=>{
 const p={id:id(100),title:"P",trackIds:[id(1),id(2),id(1)]};assert.deepEqual(playlistChange(p,1,"up").trackIds,[id(2),id(1),id(1)]);assert.deepEqual(playlistChange(p,2,"remove").trackIds,[id(1),id(2)]);assert.deepEqual(appendPlaylist(p,id(2)).trackIds,[id(1),id(2),id(1),id(2)]);assert.throws(()=>playlistChange(p,0,"up"));
});
test("consent preview never contains handles, paths, IDs or file bytes",()=>{
 const s=changeLibrary(changeLibrary(emptyLibrary(),add(track(1))),put(10,[id(1)]));assert.deepEqual(consentPreview(s),{tracks:[{title:"Track 1",artist:"",durationMs:null}],playlists:[{title:"Cassette",count:1}]});
});

test("add can append new tracks atomically to one existing cassette",()=>{
 let s=changeLibrary(emptyLibrary(),add(track(1)));s=changeLibrary(s,put(10,[id(1)]));s=changeLibrary(s,put(11,[id(1)]));
 const next=changeLibrary(s,{kind:"add",tracks:[track(2),track(3)],playlistId:id(10)});assert.deepEqual(next.playlists[0].trackIds,[id(1),id(2),id(3)]);assert.deepEqual(next.playlists[1].trackIds,[id(1)]);assert.equal(next.revision,s.revision+1);invalid(s,{kind:"add",tracks:[track(2)],playlistId:id(99)});
});
