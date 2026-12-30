import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc");
const out=mkdtempSync(join(tmpdir(),"sameplace-radio-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const src=resolve(root,"portfolio/sameplace/frontend/src");
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,resolve(src,"decor/location-radio.ts"),resolve(src,"room-transport.ts"),resolve(src,"activities/realtime-channel.ts")],{stdio:"inherit"});
const req=createRequire(join(out,"entry.cjs"));
const {radioScope,radioPage,RadioOutput}=req("./decor/location-radio.js");
const {roomOperation}=req("./room-transport.js");
const id=c=>c.repeat(32);
const snapshot=(location="lounge",membership=id("a"),radioRevision=1)=>({meeting_id:id("b"),sequence:10,media_scope:{protocol:2,location_id:location,revision:10,peers:[]},local_chat:{location_id:location,membership_id:membership,connection_id:id("c"),revision:8},local_radio_revision:radioRevision});
const raw=(membership=id("a"),revision=1,source_id="test_disco")=>({membership_id:membership,state:{revision,source_id,playback:"playing",position_ms:0,started_at_ms:1000,changed_by:null},sources:{test_disco:{id:"test_disco",available:true,mode:"recorded",duration_ms:8000},test_retro:{id:"test_retro",available:true,mode:"recorded",duration_ms:8000}},can_dj:true,server_now_ms:1000});
function fixture(){const log=[],pending=[];let blocked=0;const node={paused:true,readyState:1,currentTime:0,volume:1,muted:false,src:"",loop:false,pause(){log.push("pause");this.paused=true;},removeAttribute(){log.push("detach");this.src="";},load(){log.push("load");},play(){log.push(`play:${this.src}`);this.paused=false;return new Promise((resolve,reject)=>pending.push({resolve,reject}));}};const controller=new RadioOutput(node,id=>`blob:${id}`,u=>log.push(`release:${u}`),()=>blocked++,()=>1000);return {node,controller,log,pending,blocked:()=>blocked};}
function livePage(membership=id("a"),url="https://example.invalid/live",playback="playing"){
 const page=raw(membership,1,"radio_roks");page.state.playback=playback;
 page.sources.radio_roks={id:"radio_roks",mode:"live_radio",available:true,duration_ms:null,url};return page;
}
test("public live decoder parks silently and resumes only after a fresh same-station page",()=>{
 const f=fixture();f.controller.set("A",livePage());f.controller.enable();const before=f.log.filter(x=>x==="load").length;
 f.controller.park();assert.equal(f.node.paused,true);assert.equal(f.node.src,"https://example.invalid/live");
 f.controller.set("B",null,true);f.controller.sync();assert.equal(f.node.paused,true);assert.equal(f.pending.length,1);
 f.controller.set("B",livePage(id("d")));assert.equal(f.node.paused,false);assert.equal(f.pending.length,2);assert.equal(f.log.filter(x=>x==="load").length,before);f.controller.dispose();assert.equal(f.node.src,"");
});
test("different station URL, explicit stop, or absent confirmation cannot resume parked audio",()=>{
 for(const page of [livePage(id("d"),"https://example.invalid/different"),livePage(id("d"),undefined,"stopped"),null]){
  const f=fixture();f.controller.set("A",livePage());f.controller.enable();const before=f.log.filter(x=>x==="load").length;f.controller.park();f.controller.set("B",page);
  assert.ok(f.log.filter(x=>x==="load").length>before);if(!page||page.state.playback==="stopped")assert.equal(f.node.paused,true);f.controller.dispose();
 }
});
test("recorded audio is never parked; an old play rejection cannot revoke the new live selection",async()=>{
 const f=fixture();f.controller.set("A",raw());f.controller.enable();f.controller.park();assert.equal(f.node.src,"");assert.ok(f.log.includes("release:blob:test_disco"));
 f.controller.set("B",livePage());f.controller.park();f.controller.set("C",livePage(id("d")));f.pending[1].reject(Error("old"));await Promise.resolve();assert.equal(f.blocked(),0);f.controller.dispose();
});
test("parked radio is released by maintenance after the existing view deadline",()=>{
 let now=1000;const f=fixture();const output=new RadioOutput(f.node,id=>`blob:${id}`,()=>{},()=>{},()=>now);
 output.set("A",livePage());output.enable();output.park();now+=15000;output.sync();assert.equal(f.node.src,"");assert.equal(f.node.paused,true);output.dispose();
});
test("scope is checked against authoritative location and membership; chat revision is independent",()=>{
 const s=radioScope(snapshot());assert.ok(s);assert.equal(s.radioRevision,1);
 assert.equal(radioScope({...snapshot(),local_radio_revision:-1}),null);
 assert.equal(radioScope({...snapshot(),local_chat:{...snapshot().local_chat,location_id:"gossip"}}),null);
 assert.notEqual(radioScope(snapshot("lounge",id("d"))).key,s.key);
 assert.equal(radioScope({...snapshot(),local_chat:{...snapshot().local_chat,revision:20}}).key,s.key);
});
test("pages reject stale memberships, revisions and unapproved source shapes",()=>{
 const s=radioScope(snapshot());assert.ok(radioPage(raw(),s));
 assert.equal(radioPage(raw(id("d")),s),null);assert.equal(radioPage(raw(id("a"),0),s),null);
 const invalid=raw();invalid.sources.test_disco.url="https://example.invalid/track";assert.equal(radioPage(invalid,s),null);
 const radio=raw(id("a"),1,"radio_roks");radio.sources.radio_roks={id:"radio_roks",mode:"live_radio",available:true,duration_ms:null,url:"https://user:password@example.invalid/"};assert.equal(radioPage(radio,s),null);
});
test("old output is detached before new scope even when source is the same",()=>{
 const f=fixture();f.controller.set("A",raw());f.controller.enable();assert.equal(f.node.src,"blob:test_disco");
 f.controller.set("B",null);assert.equal(f.node.src,"");assert.equal(f.node.paused,true);assert.ok(f.log.includes("release:blob:test_disco"));
 f.controller.set("B",raw(id("d")));assert.equal(f.node.src,"blob:test_disco");assert.equal(f.pending.length,2);f.controller.dispose();assert.equal(f.node.src,"");
});
test("late play rejection cannot disable a new scope",async()=>{
 const f=fixture();f.controller.set("A",raw());f.controller.enable();f.controller.set("B",raw(id("d"),1,"test_retro"));f.pending[0].reject(Error("old"));await Promise.resolve();assert.equal(f.blocked(),0);
 f.pending[1].reject(Error("current"));await Promise.resolve();assert.equal(f.blocked(),1);f.controller.dispose();
});
test("same scope and source retain node during rematch or revision updates",()=>{
 const f=fixture();f.controller.set("A",raw());const count=f.log.length;f.controller.set("A",raw(id("a"),2));assert.equal(f.log.length,count);f.controller.gain(0);assert.equal(f.node.muted,true);f.controller.gain(.4);assert.equal(f.node.volume,.4);assert.equal(f.node.muted,false);
});
test("only explicit new routes are exposed",()=>{
 for(const action of ["local_music","local_music_page"]){assert.equal(roomOperation("POST",["rooms","friday","decor",action]),`rooms/friday/decor/${action}`);assert.equal(roomOperation("GET",["rooms","friday","decor",action]),null);}
 assert.equal(roomOperation("POST",["rooms","../bad","decor","local_music"]),null);
});
// The Room SDK owns radio, while the activity channel owns steering.
// Exercise the actual two client models using the same room snapshots.
test("radio updates during Captains keep the live game and input sequence",()=>{
 const {RealtimeChannel,scopeFromRoom}=req("./activities/realtime-channel.js");
 const f=fixture(),sent=[];let now=0;
 const channel=new RealtimeChannel(value=>{sent.push(value);return true;},()=>{},()=>now);
 const child=id("d"),activity=id("e");
 const room={...snapshot(child),type:"room.snapshot",room_id:id("f"),room_revision:1,activity_runtime:{spaces:true,connection_id:id("c"),revision:4,space:{state:"joined",id:child,activity_id:activity}}};
 const frame={type:"activity.realtime.snapshot",activity_id:activity,epoch:"epoch",tick:3,phase:"running",role:"player",seat:0,generation:1,ack:-1,projection:{boats:[]}};
 channel.setScope(scopeFromRoom(room));assert.equal(channel.attach(),true);channel.receive(frame);assert.equal(channel.state.phase,"live");
 const original=channel.state.snapshot;
 assert.equal(channel.input({heading:4}),true);assert.equal(sent.at(-1).seq,0);
 const scope=radioScope(room);assert.ok(scope);f.controller.set(scope.key,radioPage(raw(),scope));f.controller.enable();
 const updates={...room,sequence:11,media_scope:{...room.media_scope,revision:11},local_radio_revision:2};
 channel.setScope(scopeFromRoom(updates));const next=radioScope(updates);assert.equal(next.key,scope.key);assert.equal(channel.state.snapshot,original);
 f.controller.set(next.key,radioPage(raw(id("a"),2,"test_retro"),next));assert.equal(f.node.src,"blob:test_retro");assert.ok(f.log.includes("release:blob:test_disco"));
 now+=40;assert.equal(channel.input({heading:8}),true);assert.equal(sent.at(-1).seq,1);
 f.controller.dispose();channel.dispose();
});

test("Captains rematch keeps radio source; actual departure fences both models",()=>{
 const {RealtimeChannel,scopeFromRoom}=req("./activities/realtime-channel.js");
 const f=fixture(),sent=[];const channel=new RealtimeChannel(value=>{sent.push(value);return true;});
 const child=id("d"),room={...snapshot(child),type:"room.snapshot",room_id:id("f"),room_revision:1,activity_runtime:{spaces:true,connection_id:id("c"),revision:4,space:{state:"joined",id:child,activity_id:"first"}}};
 const scope=radioScope(room);channel.setScope(scopeFromRoom(room));channel.attach();channel.receive({type:"activity.realtime.snapshot",activity_id:"first",epoch:"epoch",tick:3,phase:"running",role:"player",seat:0,generation:1,ack:-1,projection:{boats:[]}});
 const page=radioPage(raw(),scope);assert.ok(page);f.controller.set(scope.key,page);f.controller.enable();const before=f.log.length;
 const rematch={...room,sequence:11,media_scope:{...room.media_scope,revision:11},activity_runtime:{...room.activity_runtime,revision:5,space:{...room.activity_runtime.space,activity_id:"second"}}};
 channel.setScope(scopeFromRoom(rematch));assert.equal(channel.state.snapshot,null);assert.equal(channel.input({heading:4}),false);
 const next=radioScope(rematch);assert.equal(next.key,scope.key);f.controller.set(next.key,radioPage(raw(),next));assert.equal(f.log.length,before);
 const lounge={...rematch,sequence:12,media_scope:{...rematch.media_scope,revision:12,location_id:"lounge"},local_chat:{...room.local_chat,location_id:"lounge",membership_id:id("2")},local_radio_revision:0,activity_runtime:{...rematch.activity_runtime,revision:6,space:null}};
 channel.setScope(scopeFromRoom(lounge));assert.equal(channel.state.snapshot,null);assert.equal(channel.attach(),false);
 const departed=radioScope(lounge);assert.ok(departed);assert.notEqual(departed.key,scope.key);assert.equal(radioPage(raw(),departed),null);
 f.controller.set(departed.key,null);assert.equal(f.node.src,"");assert.equal(f.node.paused,true);assert.ok(f.log.includes("release:blob:test_disco"));
 f.controller.dispose();channel.dispose();
});
