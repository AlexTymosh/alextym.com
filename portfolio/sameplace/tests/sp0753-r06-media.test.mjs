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
const source=compile("mesh.ts").replace('"./types"',JSON.stringify(types)).replace('"./effects"',JSON.stringify(effects)).replace('"./video-policy"',JSON.stringify(url(compile("video-policy.ts")))).replace('"./scope-fence"',JSON.stringify(url(compile("scope-fence.ts")))).replace('"./music-quality"',JSON.stringify(url(compile("music-quality.ts"))));
const {MeshProvider}=await import(url(source));
const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
const raw=[];
class Track{constructor(kind){this.kind=kind;this.stopped=false;}stop(){this.stopped=true;}}
class Stream{constructor(tracks=[]){this.tracks=tracks;}getTracks(){return this.tracks;}}
const meeting="f".repeat(32),child="a".repeat(32);
let revision=1;
const state=(joined)=>({type:"media.state",meeting_id:meeting,scope_revision:revision,joined,occupied:false,muted:false,mode:"location",peers:[],ice_servers:[]});
const scope=(provider,location_id)=>provider.applyRoomScope({protocol:2,location_id,revision:++revision,peers:[]},meeting,revision);
test("media restore waits for scope and processed camera, and explicit leave cancels",async()=>{
 const restore=[];const original={navigator:Object.getOwnPropertyDescriptor(globalThis,"navigator"),MediaStream:globalThis.MediaStream,RTCPeerConnection:globalThis.RTCPeerConnection};
 Object.defineProperty(globalThis,"navigator",{configurable:true,value:{mediaDevices:{getUserMedia:async c=>{const track=new Track(c.video?"video":"audio");raw.push(track);return new Stream([track]);}}}});
 globalThis.MediaStream=Stream;globalThis.RTCPeerConnection=class{};
 globalThis.__r06Effect=async()=>({track:new Track("video"),dispose(){this.track.stop();}});
 let last;const provider=new MeshProvider(v=>{last=v;restore.push(v);});let frames=[];
 try{
  provider.transport(f=>{frames.push(f);return true;});scope(provider,child);provider.receive(state(true));
  await provider.toggle("audio","mic");await provider.toggle("video","cam");await provider.setBackground("blur");assert.equal(last.effect,"blur");
  provider.transport(null);assert.ok(raw.every(t=>t.stopped));assert.equal(last.camera,false);
  frames=[];provider.transport(f=>{frames.push(f);return true;});scope(provider,"lounge");provider.receive(state(false));assert.equal(frames.filter(f=>f.type==="media.join").length,0);
  scope(provider,child);provider.receive(state(false));assert.equal(frames.filter(f=>f.type==="media.join").length,1);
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
  provider.leave();provider.transport(null);frames=[];provider.transport(f=>{frames.push(f);return true;});scope(provider,child);provider.receive(state(false));assert.equal(frames.filter(f=>f.type==="media.join").length,0);
 }finally{provider.dispose();delete globalThis.__r06Effect;if(original.navigator)Object.defineProperty(globalThis,"navigator",original.navigator);else delete globalThis.navigator;globalThis.MediaStream=original.MediaStream;globalThis.RTCPeerConnection=original.RTCPeerConnection;}
});


test("Gazebo sender removes background before publication and requires fallback consent",async()=>{
 const original={navigator:Object.getOwnPropertyDescriptor(globalThis,"navigator"),MediaStream:globalThis.MediaStream,RTCPeerConnection:globalThis.RTCPeerConnection};
 const captures=[];Object.defineProperty(globalThis,"navigator",{configurable:true,value:{mediaDevices:{getUserMedia:async()=>{const track=new Track("video");captures.push(track);return new Stream([track]);}}}});
 globalThis.MediaStream=Stream;globalThis.RTCPeerConnection=class{};
 const views=[],frames=[];let last;const provider=new MeshProvider(v=>{last=v;views.push(v);});
 try{
  provider.configureRoomVideo({mode:"inherit",fallback:"ask",gazebo:true});provider.transport(f=>{frames.push(f);return true;});scope(provider,"lounge");provider.receive(state(true));
  globalThis.__r06Effect=async(_raw,mode)=>{assert.equal(mode,"remove");return {track:new Track("video"),dispose(){this.track.stop();}};};
  await provider.toggle("video");assert.equal(last.effect,"remove");assert.equal(last.camera,true);assert.ok(views.every(v=>!v.local?.getTracks().includes(captures[0])));assert.ok(frames.some(f=>f.type==="media.tracks"&&f.video_format==="chroma"));
  await provider.toggle("video");globalThis.__r06Effect=async()=>{throw new Error("unsupported");};await provider.toggle("video");assert.equal(last.camera,false);assert.ok(captures.at(-1).stopped);assert.equal(last.allowOriginalFallback,true);
  await provider.useOriginalOnce();assert.equal(last.camera,true);assert.ok(frames.some(f=>f.type==="media.tracks"&&f.video_format==="fallback"));
  await provider.toggle("video");provider.configureRoomVideo({mode:"remove",fallback:"off",gazebo:true});await provider.toggle("video");assert.equal(last.camera,false);assert.equal(last.allowOriginalFallback,false);
  provider.configureRoomVideo({mode:"remove",fallback:"original",gazebo:true});await provider.toggle("video");assert.equal(last.camera,true);assert.equal(frames.at(-1).video_format,"fallback");
 }finally{provider.dispose();delete globalThis.__r06Effect;if(original.navigator)Object.defineProperty(globalThis,"navigator",original.navigator);else delete globalThis.navigator;globalThis.MediaStream=original.MediaStream;globalThis.RTCPeerConnection=original.RTCPeerConnection;}
});
