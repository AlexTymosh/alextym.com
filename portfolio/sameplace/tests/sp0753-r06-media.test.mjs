import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
const url=s=>"data:text/javascript;base64,"+Buffer.from(s).toString("base64");
function compile(path){const source=readFileSync(new URL(`../frontend/src/media/${path}`,import.meta.url),"utf8");return ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ESNext}}).outputText;}
const types=url(compile("types.ts"));
const effects=url('export const processBackground=(...args)=>globalThis.__r06Effect(...args);');
const source=compile("mesh.ts").replace('"./types"',JSON.stringify(types)).replace('"./effects"',JSON.stringify(effects));
const {MeshProvider}=await import(url(source));
const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
const raw=[];
class Track{constructor(kind){this.kind=kind;this.stopped=false;}stop(){this.stopped=true;}}
class Stream{constructor(tracks=[]){this.tracks=tracks;}getTracks(){return this.tracks;}}
const state=(joined,meeting="m")=>({type:"media.state",meeting_id:meeting,joined,occupied:false,muted:false,mode:"room",peers:[],ice_servers:[]});
const self=[{id:"self",self:true,location:"table"}];
test("media restore waits for scope and processed camera, and explicit leave cancels",async()=>{
 const restore=[];const original={navigator:Object.getOwnPropertyDescriptor(globalThis,"navigator"),MediaStream:globalThis.MediaStream,RTCPeerConnection:globalThis.RTCPeerConnection};
 Object.defineProperty(globalThis,"navigator",{configurable:true,value:{mediaDevices:{getUserMedia:async c=>{const track=new Track(c.video?"video":"audio");raw.push(track);return new Stream([track]);}}}});
 globalThis.MediaStream=Stream;globalThis.RTCPeerConnection=class{};
 globalThis.__r06Effect=async()=>({track:new Track("video"),dispose(){this.track.stop();}});
 let last;const provider=new MeshProvider(v=>{last=v;restore.push(v);});let frames=[];
 try{
  provider.transport(f=>{frames.push(f);return true;});provider.restrictGossip(self,"activity:a");provider.receive(state(true));
  await provider.toggle("audio","mic");await provider.toggle("video","cam");await provider.setBackground("blur");assert.equal(last.effect,"blur");
  provider.transport(null);assert.ok(raw.every(t=>t.stopped));assert.equal(last.camera,false);
  frames=[];provider.transport(f=>{frames.push(f);return true;});provider.restrictGossip(self,"lounge");provider.receive(state(false));assert.equal(frames.filter(f=>f.type==="media.join").length,0);
  provider.restrictGossip(self,"activity:a");assert.equal(frames.filter(f=>f.type==="media.join").length,1);
  let finish;globalThis.__r06Effect=()=>new Promise(resolve=>{finish=()=>resolve({track:new Track("video"),dispose(){this.track.stop();}});});
  const start=restore.length;provider.receive(state(true));await settle();await settle();assert.equal(last.camera,false);assert.equal(last.effectStatus,"loading");assert.ok(finish);finish();await settle();await settle();assert.equal(last.effect,"blur");assert.equal(last.camera,true);assert.ok(restore.slice(start).every(v=>!v.local?.getTracks().includes(raw.at(-1))));
  // A remote mute is acknowledged once its local audio track is stopped.
  const request="a".repeat(32),audioTrack=raw.findLast(track=>track.kind==="audio");
  provider.receive({...state(true),muted:true,mute_request:request});
  assert.equal(last.microphone,false);assert.ok(audioTrack.stopped);assert.equal(last.camera,true);
  assert.ok(frames.some(f=>f.type==="media.mute_ack"&&f.request_id===request));
  provider.receive(state(true));await provider.toggle("audio","mic");assert.equal(last.microphone,true);
  // An in-flight capture must not resurrect audio after receiving another mute.
  await provider.toggle("audio");let finishAudio;
  const capture=navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{finishAudio=()=>{const track=new Track("audio");raw.push(track);resolve(new Stream([track]));};});
  const pendingAudio=provider.toggle("audio","mic");
  provider.receive({...state(true),muted:true,mute_request:"b".repeat(32)});
  provider.receive(state(true));finishAudio();await pendingAudio;
  assert.equal(last.microphone,false);assert.ok(raw.at(-1).stopped);
  navigator.mediaDevices.getUserMedia=capture;
  await provider.toggle("audio","mic");assert.equal(last.microphone,true);
  provider.leave();provider.transport(null);frames=[];provider.transport(f=>{frames.push(f);return true;});provider.restrictGossip(self,"activity:a");provider.receive(state(false));assert.equal(frames.filter(f=>f.type==="media.join").length,0);
 }finally{provider.dispose();delete globalThis.__r06Effect;if(original.navigator)Object.defineProperty(globalThis,"navigator",original.navigator);else delete globalThis.navigator;globalThis.MediaStream=original.MediaStream;globalThis.RTCPeerConnection=original.RTCPeerConnection;}
});
