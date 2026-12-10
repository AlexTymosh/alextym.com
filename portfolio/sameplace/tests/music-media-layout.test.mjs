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
const out=mkdtempSync(join(tmpdir(),"sameplace-music-layout-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const src=resolve(root,"portfolio/sameplace/frontend/src/media");
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ES2020,DOM,DOM.Iterable","--module","commonjs","--skipLibCheck","--outDir",out,resolve(src,"mesh.ts")],{stdio:"inherit"});
const req=createRequire(join(out,"entry.cjs"));
const {parseMedia,mediaJoinFrame,descriptionMids,bindTrackRoles,peerLayout,layoutRoles}=req("./types.js");
const {MeshProvider}=req("./mesh.js");
const id=c=>c.repeat(32),meeting=id("a"),peer=id("b"),pair=id("c");
const legacy={id:peer,pair,offerer:false,muted:false,microphone:true,camera:true};
const extended={...legacy,track_layout_version:2};
const state=(spec=legacy,extra={})=>({type:"media.state",meeting_id:meeting,scope_revision:1,mode:"location",joined:true,occupied:false,muted:false,peers:[spec],ice_servers:[],...extra});
const sdp=(kinds=["audio","video","audio"],mids=kinds.map((_,i)=>String(i)))=>"v=0\r\n"+kinds.map((kind,i)=>`m=${kind} 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:${mids[i]}\r\na=sendrecv\r\n`).join("");

test("legacy state remains compatible; only exact v2 capability opts in",()=>{
 assert.ok(parseMedia(state(),meeting));assert.deepEqual(mediaJoinFrame(state(),2),{type:"media.join",scope_protocol:2});
 for(const max of [1,3,99]){const v=state(legacy,{track_layout_max:max});assert.ok(parseMedia(v,meeting));assert.equal(mediaJoinFrame(v,2).track_layout_version,undefined);}
 assert.deepEqual(mediaJoinFrame(state(extended,{track_layout_max:2}),2),{type:"media.join",scope_protocol:2,track_layout_version:2});
 assert.ok(parseMedia(state(extended,{track_layout_max:2}),meeting));
 assert.ok(parseMedia(state({...legacy,track_layout_version:1}),meeting));
});
test("invalid version declarations do not authorize music",()=>{
 for(const x of [null,"2",true,0,1.5,NaN])assert.equal(parseMedia(state(legacy,{track_layout_max:x}),meeting),null);
 for(const x of [null,"2",true,0,3])assert.equal(parseMedia(state({...legacy,track_layout_version:x},{track_layout_max:2}),meeting),null);
 assert.equal(parseMedia(state(extended),meeting),null);
 assert.equal(parseMedia(state(extended,{track_layout_max:3}),meeting),null);
 assert.throws(()=>peerLayout({...legacy,track_layout_version:3}));
});
test("SDP order, count, unique MIDs and rejected sections are validated",()=>{
 assert.deepEqual(descriptionMids(sdp(),2),["0","1","2"]);assert.deepEqual(descriptionMids(sdp(["audio","video"]),1),["0","1"]);
 for(const invalid of [sdp(["audio","audio","video"]),sdp(["audio","video"]),sdp(["audio","video","audio"],["0","1","1"]),sdp().replace("m=audio 9","m=audio 0"),sdp().replace("a=sendrecv","a=inactive"),sdp().replace("a=mid:2","a=mid:bad space"),sdp().replace("a=mid:2","a=mid:2\r\na=mid:3")])assert.throws(()=>descriptionMids(invalid,2));
 assert.throws(()=>descriptionMids(sdp(),1));
});
class Track{constructor(kind){this.kind=kind;this.readyState="live";}stop(){this.readyState="ended";}}
class Stream{constructor(tracks=[]){this.tracks=[...tracks];}getTracks(){return [...this.tracks];}addTrack(t){this.tracks.push(t);}}
const stats=(...values)=>new Map(values.map((v,i)=>[String(i),v]));
class PC{
 constructor(){this.ts=[];this.connectionState="new";this.localDescription=null;this.remoteDescription=null;this.report=stats();}
 addTransceiver(kind){const t={mid:null,direction:"sendrecv",receiver:{track:new Track(kind),report:stats(),async getStats(){return this.report;}},sender:{track:null,report:stats(),async replaceTrack(track){this.track=track;},async getStats(){return this.report;},getParameters(){return {encodings:[]};}}};this.ts.push(t);return t;}
 getTransceivers(){return this.ts;}
 async createOffer(){return {type:"offer",sdp:sdp(this.ts.map(t=>t.receiver.track.kind))};}
 async createAnswer(){return {type:"answer",sdp:this.remoteDescription.sdp};}
 async setLocalDescription(desc){this.localDescription=desc;this.ts.forEach((t,i)=>{t.mid=String(i);});}
 async setRemoteDescription(desc){this.remoteDescription=desc;const mids=[...desc.sdp.matchAll(/^a=mid:(.+)\r?$/gm)].map(m=>m[1]);if(!this.ts.length)for(const kind of desc.sdp.matchAll(/^m=(audio|video) /gm))this.addTransceiver(kind[1]);this.ts.forEach((t,i)=>{t.mid=mids[i].trim();this.ontrack?.({transceiver:t,track:t.receiver.track});});if(this.beforeRemoteComplete)await this.beforeRemoteComplete();}
 async addIceCandidate(){} async getStats(){return this.report;} close(){this.connectionState="closed";}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(spec=extended,extra={track_layout_max:2}){
 const original={pc:globalThis.RTCPeerConnection,stream:globalThis.MediaStream};globalThis.RTCPeerConnection=PC;globalThis.MediaStream=Stream;
 let view;const frames=[];const provider=new MeshProvider(v=>{view=v;});provider.transport(f=>{frames.push(f);return true;});
 provider.applyRoomScope({protocol:2,location_id:"lounge",revision:1,peers:[peer]},meeting,1);provider.receive(state(spec,extra));
 return {provider,frames,get view(){return view;},get link(){return provider.links.get(peer);},signal:(kind,body=sdp())=>provider.receive({type:"media.signal",from:peer,pair:spec.pair,signal:{kind,sdp:body}}),close(){provider.dispose();globalThis.RTCPeerConnection=original.pc;globalThis.MediaStream=original.stream;}};
}
test("actual transceiver identity and negotiated MID are bound to roles",()=>{
 const pc=new PC();for(const kind of ["audio","video","audio"])pc.addTransceiver(kind);
 assert.deepEqual([...bindTrackRoles(pc.ts,2).values()],layoutRoles(2));
 pc.ts.forEach((t,i)=>{t.mid=String(i);});assert.deepEqual([...bindTrackRoles(pc.ts,2,["0","1","2"]).values()],layoutRoles(2));
 assert.throws(()=>bindTrackRoles([pc.ts[2],pc.ts[1],pc.ts[0]],2,["0","1","2"]));
 assert.throws(()=>bindTrackRoles([pc.ts[0],pc.ts[1],pc.ts[0]],2));
});
test("answerer queues early events then separates music from AV, no capture or publication",async()=>{
 const f=fixture();try{let release;f.link.pc.beforeRemoteComplete=()=>new Promise(ok=>{release=ok;});f.signal("offer");await tick();
 assert.deepEqual(f.view.remote,{});assert.deepEqual(f.view.remoteMusic,{});assert.equal(f.link.earlyTracks.length,3);
 release();await f.link.queue;assert.deepEqual(f.view.remote[peer].getTracks().map(t=>t.kind),["audio","video"]);assert.equal(f.view.remoteMusic[peer].getTracks()[0],f.link.pc.ts[2].receiver.track);assert.equal(f.link.pc.ts[2].sender.track,null);assert.equal(f.view.local,null);assert.ok(f.frames.some(x=>x.signal?.kind==="answer"));
 }finally{f.close();}
});
test("offerer negotiates a third role but never copies its microphone into music",async()=>{
 const f=fixture({...extended,offerer:true});try{await f.link.queue;assert.equal(f.link.pc.ts.length,3);const microphone=new Track("audio");f.provider.tracks.set("audio",microphone);await f.provider.attach(f.link);assert.equal(f.link.pc.ts[0].sender.track,microphone);assert.equal(f.link.pc.ts[2].sender.track,null);f.signal("answer");await f.link.queue;assert.equal(f.view.remoteMusic[peer].getTracks().length,1);assert.equal(f.view.remote[peer].getTracks().length,2);}finally{f.close();}
});
test("legacy pair remains two-track, rejects a third m-line before applying SDP",async()=>{
 const f=fixture(legacy,{});try{f.signal("offer",sdp(["audio","video"]));await f.link.queue;assert.equal(f.view.remote[peer].getTracks().length,2);assert.deepEqual(f.view.remoteMusic,{});}finally{f.close();}
 const g=fixture(legacy,{});try{g.signal("offer");await g.link.queue;assert.equal(g.link.closed,true);assert.equal(g.link.pc.remoteDescription,null);assert.deepEqual(g.view.remote,{});}finally{g.close();}
});
test("same token with changed layout fails closed; a fresh pair may reconnect",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;const old=f.link;f.provider.receive(state({...legacy,track_layout_version:1}));assert.ok(old.closed);assert.deepEqual(f.view.remoteMusic,{});assert.equal(f.link,old);
 f.provider.receive(state({...legacy,pair:id("d")}));assert.notEqual(f.link,old);assert.equal(f.link.layout,1);
 }finally{f.close();}
});
test("scope loss during negotiation discards pending tracks and stale continuation",async()=>{
 const f=fixture();try{let release;f.link.pc.beforeRemoteComplete=()=>new Promise(ok=>{release=ok;});const old=f.link;f.signal("offer");await tick();f.provider.applyRoomScope({protocol:2,location_id:"table",revision:2,peers:[]},meeting,2);assert.ok(old.closed);assert.ok(old.pc.ts.every(t=>t.receiver.track.readyState==="ended"));release();await old.queue;assert.deepEqual(f.view.remote,{});assert.deepEqual(f.view.remoteMusic,{});assert.ok(!f.frames.some(x=>x.signal?.kind==="answer"));}finally{f.close();}
});
test("music RTP cannot trigger speaking while voice RTP can",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;const loud={type:"inbound-rtp",kind:"audio",audioLevel:0.8,bytesReceived:1200,timestamp:100};f.link.pc.report=stats(loud,{type:"media-source",kind:"audio",audioLevel:0.9});f.link.pc.ts[2].receiver.report=stats(loud);await f.provider.sample();assert.equal(f.view.speaking,false);
 f.link.pc.ts[0].receiver.report=stats(loud);await f.provider.sample();assert.equal(f.view.speaking,true);f.link.pc.ts[0].receiver.report=stats();f.link.pc.ts[0].sender.report=stats({type:"media-source",kind:"audio",audioLevel:0.9});await f.provider.sample();assert.equal(f.view.speaking,false);
 }finally{f.close();}
});
test("MeshProvider sends legacy or negotiated join only for a current scope",()=>{
 const f=fixture(legacy,{joined:false,peers:[],track_layout_max:2});try{f.provider.join();assert.deepEqual(f.frames.at(-1),{type:"media.join",scope_protocol:2,track_layout_version:2});
 f.provider.applyRoomScope({protocol:2,location_id:"table",revision:2,peers:[]},meeting,2);const count=f.frames.length;f.provider.join();assert.equal(f.frames.length,count);
 f.provider.receive(state(legacy,{joined:false,peers:[],scope_revision:2}));f.provider.join();assert.deepEqual(f.frames.at(-1),{type:"media.join",scope_protocol:2});}finally{f.close();}
});
