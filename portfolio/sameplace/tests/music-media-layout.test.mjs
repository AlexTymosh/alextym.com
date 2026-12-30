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
const {parseMedia,mediaJoinFrame,descriptionMids,bindTrackRoles,peerLayout,layoutRoles,musicStereoDescription}=req("./types.js");
const {MeshProvider}=req("./mesh.js");
const id=c=>c.repeat(32),meeting=id("a"),peer=id("b"),pair=id("c");
const legacy={id:peer,pair,offerer:false,muted:false,microphone:true,camera:true};
const extended={...legacy,track_layout_version:2};
const state=(spec=legacy,extra={})=>({type:"media.state",meeting_id:meeting,scope_revision:1,mode:"location",joined:true,occupied:false,muted:false,peers:[spec],ice_servers:[],...extra});
const sdp=(kinds=["audio","video","audio"],mids=kinds.map((_,i)=>String(i)))=>"v=0\r\n"+kinds.map((kind,i)=>`m=${kind} 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:${mids[i]}\r\na=sendrecv\r\n${kind==="audio"?"a=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\n":""}`).join("");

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
class Track{constructor(kind){this.kind=kind;this.readyState="live";this.enabled=true;this.listeners=new Set();}stop(){this.readyState="ended";}clone(){const copy=new Track(this.kind);copy.enabled=this.enabled;return copy;}addEventListener(name,fn){if(name==="ended")this.listeners.add(fn);}removeEventListener(name,fn){if(name==="ended")this.listeners.delete(fn);}end(){this.stop();for(const fn of this.listeners)fn();}}
class Stream{constructor(tracks=[]){this.tracks=[...tracks];}getTracks(){return [...this.tracks];}addTrack(t){this.tracks.push(t);}}
const stats=(...values)=>new Map(values.map((v,i)=>[String(i),v]));
class PC{
 constructor(){this.ts=[];this.connectionState="new";this.localDescription=null;this.remoteDescription=null;this.report=stats();}
 addTransceiver(kind){const t={mid:null,direction:"sendrecv",receiver:{track:new Track(kind),report:stats(),async getStats(){return this.report;}},sender:{track:null,report:stats(),async replaceTrack(track){if(this.beforeReplace)await this.beforeReplace(track);this.track=track;},async getStats(){return this.report;},getParameters(){return {encodings:[]};},async setParameters(){}}};this.ts.push(t);return t;}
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


test("stereo parameters are added only to music SDP, preserving legacy descriptions",()=>{
 const original={type:"offer",sdp:sdp()};const changed=musicStereoDescription(original,2);
 const sections=original.sdp.split(/(?=^m=)/m),next=changed.sdp.split(/(?=^m=)/m);
 assert.deepEqual(next.slice(0,3),sections.slice(0,3));
 assert.match(next[3],/stereo=1;sprop-stereo=1;maxaveragebitrate=96000/);
 assert.match(next[3],/minptime=10;useinbandfec=1/);
 assert.equal(musicStereoDescription(changed,2).sdp,changed.sdp);
 assert.equal(musicStereoDescription(original,1),original);
 assert.throws(()=>musicStereoDescription({...original,sdp:original.sdp.replaceAll("opus/48000/2","PCMU/8000")},2));
});
test("only an explicit selected remote publisher may be audible, never the mic stream",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;const remote=f.view.remoteMusic[peer].getTracks()[0];
 assert.equal(remote.enabled,false);assert.equal(f.view.selectedMusic,undefined);
 const scope=f.provider.musicScope(),grant=f.provider.selectMusic(scope,peer);assert.ok(grant);assert.equal(remote.enabled,true);assert.equal(f.view.selectedMusic.stream,f.view.remoteMusic[peer]);
 assert.equal(f.provider.publishMusic(grant,new Track("audio")),false);
 f.provider.selectMusic(scope,null);assert.equal(remote.enabled,false);assert.equal(f.view.selectedMusic,undefined);assert.equal(f.view.remote[peer].getTracks()[0].enabled,true);
 }finally{f.close();}
});
test("publisher borrows a source and owns only a clone; stale grants and mic are rejected",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;
 const scope=f.provider.musicScope(),grant=f.provider.selectMusic(scope,"self"),source=new Track("audio"),mic=new Track("audio");f.provider.tracks.set("audio",mic);
 assert.equal(f.provider.publishMusic(grant,mic),false);assert.equal(f.provider.publishMusic({...grant},source),false);assert.equal(f.provider.publishMusic(grant,new Track("video")),false);
 assert.equal(f.provider.publishMusic(grant,source),true);await f.link.queue;const clone=f.link.pc.ts[2].sender.track;
 assert.ok(clone&&clone!==source);assert.equal(clone.readyState,"live");assert.equal(f.link.pc.ts[0].sender.track,null);assert.equal(f.view.local,null);
 assert.equal(f.provider.publishMusic(grant,new Track("audio")),false);
 const replacement=f.provider.selectMusic(scope,"self");assert.equal(clone.readyState,"ended");assert.equal(source.readyState,"live");assert.equal(f.provider.publishMusic(grant,source),false);
 f.provider.stopMusic(grant);assert.equal(f.provider.publishMusic(replacement,source),true);await f.link.queue;const clone2=f.link.pc.ts[2].sender.track;assert.notEqual(clone2,clone);f.provider.stopMusic(replacement);assert.equal(clone2.readyState,"ended");await f.link.queue;assert.equal(f.link.pc.ts[2].sender.track,null);assert.equal(source.readyState,"live");
 }finally{f.close();}
});
test("scope change revokes a clone even while replaceTrack is pending; A-B-A cannot reuse grants",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;const link=f.link,source=new Track("audio"),scope=f.provider.musicScope(),grant=f.provider.selectMusic(scope,"self");let release,queued;
 link.pc.ts[2].sender.beforeReplace=t=>{if(t){queued=t;return new Promise(ok=>{release=ok;});}};
 assert.equal(f.provider.publishMusic(grant,source),true);await tick();assert.ok(queued);assert.equal(queued.readyState,"live");
 f.provider.applyRoomScope({protocol:2,location_id:"table",revision:2,peers:[]},meeting,2);assert.equal(queued.readyState,"ended");assert.equal(source.readyState,"live");assert.ok(link.closed);release();await link.queue;
 f.provider.applyRoomScope({protocol:2,location_id:"lounge",revision:3,peers:[peer]},meeting,3);f.provider.receive(state({...extended,pair:id("d")},{scope_revision:3,track_layout_max:2}));assert.notEqual(f.provider.musicScope(),scope);assert.equal(f.provider.publishMusic(grant,source),false);assert.equal(f.provider.selectMusic(scope,"self"),null);
 }finally{f.close();}
});
test("same-location revision retains a grant; pair rotation and transport loss revoke it",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;const scope=f.provider.musicScope(),grant=f.provider.selectMusic(scope,"self"),source=new Track("audio");assert.ok(f.provider.publishMusic(grant,source));await f.link.queue;const clone=f.link.pc.ts[2].sender.track;
 f.provider.applyRoomScope({protocol:2,location_id:"lounge",revision:2,peers:[peer]},meeting,2);f.provider.receive(state(extended,{scope_revision:2,track_layout_max:2}));assert.equal(f.provider.musicScope(),scope);assert.equal(clone.readyState,"live");
 f.provider.receive(state({...extended,pair:id("d")},{scope_revision:2,track_layout_max:2}));assert.equal(clone.readyState,"ended");assert.equal(f.provider.publishMusic(grant,source),false);
 const fresh=f.provider.selectMusic(scope,"self");assert.ok(f.provider.publishMusic(fresh,source));f.provider.transport(null);assert.equal(f.provider.musicScope(),null);assert.equal(f.provider.publishMusic(fresh,source),false);assert.equal(source.readyState,"live");
 }finally{f.close();}
});
test("snapshot/state gap retains the exact existing sender grant but never creates a new one",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;const scope=f.provider.musicScope(),grant=f.provider.selectMusic(scope,"self"),source=new Track("audio");assert.ok(f.provider.publishMusic(grant,source));await f.link.queue;const clone=f.link.pc.ts[2].sender.track;
 f.provider.applyRoomScope({protocol:2,location_id:"lounge",revision:2,peers:[peer]},meeting,2);
 assert.equal(f.provider.musicScope(),scope);assert.equal(clone.readyState,"live");assert.equal(f.provider.selectMusic(scope,"self"),null);assert.equal(f.provider.publishMusic(grant,new Track("audio")),false);assert.equal(f.provider.publishMusic(grant,source),true);
 const gap=f.provider.musicScopeGap;assert.ok(gap);f.provider.applyRoomScope({protocol:2,location_id:"lounge",revision:3,peers:[peer]},meeting,3);assert.equal(f.provider.musicScopeGap,gap);
 f.provider.receive(state(extended,{scope_revision:2,track_layout_max:2}));assert.equal(f.provider.musicScopeGap,gap,"stale media.state cannot resolve the gap");
 f.provider.receive(state(extended,{scope_revision:3,track_layout_max:2}));await f.link.queue;assert.equal(f.provider.musicScopeGap,null);assert.equal(f.provider.musicScope(),scope);assert.equal(f.link.pc.ts[2].sender.track,clone);assert.equal(clone.readyState,"live");
 }finally{f.close();}
});
test("gap retains existing listener but immediately revokes on peer-set change",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;const scope=f.provider.musicScope(),grant=f.provider.selectMusic(scope,peer);assert.ok(grant);const selected=f.view.selectedMusic,remote=selected.stream.getTracks()[0];
 f.provider.applyRoomScope({protocol:2,location_id:"lounge",revision:2,peers:[peer]},meeting,2);assert.equal(f.provider.musicScope(),scope);assert.equal(f.view.selectedMusic.stream,selected.stream);assert.equal(remote.enabled,true);assert.equal(f.provider.selectMusic(scope,peer),null);
 f.provider.applyRoomScope({protocol:2,location_id:"lounge",revision:3,peers:[]},meeting,3);assert.equal(f.provider.musicScope(),null);assert.equal(f.view.selectedMusic,undefined);assert.equal(remote.readyState,"ended");assert.equal(f.provider.musicScopeGap,null);
 }finally{f.close();}
});
test("unmatched media state expires an existing grant; snapshots do not renew it",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;const scope=f.provider.musicScope(),grant=f.provider.selectMusic(scope,"self"),source=new Track("audio");assert.ok(f.provider.publishMusic(grant,source));await f.link.queue;const clone=f.link.pc.ts[2].sender.track;
 f.provider.applyRoomScope({protocol:2,location_id:"lounge",revision:2,peers:[peer]},meeting,2);assert.ok(f.provider.musicScopeGap);await new Promise(resolve=>setTimeout(resolve,1100));assert.equal(f.provider.musicScope(),null);assert.equal(clone.readyState,"ended");assert.equal(f.provider.publishMusic(grant,source),false);assert.equal(f.provider.musicScopeGap,null);
 f.provider.receive(state(extended,{scope_revision:2,track_layout_max:2}));assert.notEqual(f.provider.musicScope(),scope);assert.equal(f.provider.publishMusic(grant,source),false);
 }finally{f.close();}
});
test("gap without an already published source cannot authorize a new graph",()=>{
 const f=fixture();try{const scope=f.provider.musicScope(),grant=f.provider.selectMusic(scope,"self");assert.ok(grant);f.provider.applyRoomScope({protocol:2,location_id:"lounge",revision:2,peers:[peer]},meeting,2);assert.equal(f.provider.publishMusic(grant,new Track("audio")),false);assert.equal(f.provider.selectMusic(scope,"self"),null);f.provider.receive(state(extended,{scope_revision:2,track_layout_max:2}));assert.ok(f.provider.publishMusic(grant,new Track("audio")));
 }finally{f.close();}
});
test("source end, ICE loss and flag downgrade revoke music without changing AV capture",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;const scope=f.provider.musicScope(),grant=f.provider.selectMusic(scope,"self"),source=new Track("audio");f.provider.publishMusic(grant,source);await f.link.queue;const clone=f.link.pc.ts[2].sender.track;
 source.end();assert.equal(clone.readyState,"ended");await f.link.queue;assert.equal(f.link.pc.ts[2].sender.track,null);
 const remote=f.provider.selectMusic(scope,peer);assert.ok(remote);const track=f.view.selectedMusic.stream.getTracks()[0];f.link.pc.connectionState="disconnected";f.link.pc.onconnectionstatechange();assert.equal(track.enabled,false);assert.equal(f.view.selectedMusic,undefined);assert.equal(f.provider.selectMusic(scope,peer),null);
 f.link.pc.connectionState="connected";const next=f.provider.selectMusic(scope,"self"),fresh=new Track("audio");assert.ok(f.provider.publishMusic(next,fresh));await f.link.queue;const clone2=f.link.pc.ts[2].sender.track;f.provider.receive(state({...legacy,pair:id("e")}));assert.equal(clone2.readyState,"ended");assert.equal(f.provider.musicScope(),null);assert.equal(f.provider.publishMusic(next,fresh),false);
 }finally{f.close();}
});
test("legacy layout does not expose music grants",async()=>{
 const f=fixture(legacy,{});try{f.signal("offer",sdp(["audio","video"]));await f.link.queue;assert.equal(f.provider.musicScope(),null);assert.equal(f.provider.selectMusic(null,"self"),null);assert.equal(f.view.selectedMusic,undefined);assert.equal(f.link.pc.ts.length,2);}finally{f.close();}
});

test("on-demand quality reads only selected negotiated music receiver, not voice or camera",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;f.link.pc.connectionState="connected";
 const voice=f.link.pc.ts[0].receiver, camera=f.link.pc.ts[1].receiver, music=f.link.pc.ts[2].receiver;
 let reads=0;voice.getStats=camera.getStats=async()=>{throw Error("unexpected AV read");};music.getStats=async()=>{reads++;return music.report;};
 assert.equal(await f.provider.sampleMusicQuality(),null);assert.equal(reads,0);
 const scope=f.provider.musicScope();assert.ok(f.provider.selectMusic(scope,peer));
 music.report=stats({type:"inbound-rtp",kind:"audio",id:"local",ssrc:10,timestamp:1000,bytesReceived:1000,packetsReceived:10,packetsLost:0,jitter:0.003});
 assert.equal((await f.provider.sampleMusicQuality()).inbound.measured,0);
 music.report=stats({type:"inbound-rtp",kind:"audio",id:"local",ssrc:10,timestamp:2000,bytesReceived:13000,packetsReceived:109,packetsLost:1,jitter:0.004});
 assert.deepEqual((await f.provider.sampleMusicQuality()).inbound,{streams:1,measured:1,bitrateKbps:96,packetLossPercent:1,jitterMaxMs:4});
 f.provider.selectMusic(scope,null);assert.equal(await f.provider.sampleMusicQuality(),null);assert.equal(reads,2);
 }finally{f.close();}
});
test("on-demand publisher quality reads only the active clone and revokes in-flight results",async()=>{
 const f=fixture();try{f.signal("offer");await f.link.queue;f.link.pc.connectionState="connected";
 const scope=f.provider.musicScope(),grant=f.provider.selectMusic(scope,"self"),source=new Track("audio");assert.ok(f.provider.publishMusic(grant,source));await f.link.queue;
 const sender=f.link.pc.ts[2].sender;sender.report=stats({type:"outbound-rtp",kind:"audio",id:"local",ssrc:12,timestamp:1000,bytesSent:1000});assert.equal((await f.provider.sampleMusicQuality()).outbound.measured,0);
 sender.report=stats({type:"outbound-rtp",kind:"audio",id:"local",ssrc:12,timestamp:2000,bytesSent:13000});assert.equal((await f.provider.sampleMusicQuality()).outbound.bitrateKbps,96);
 let finish;sender.getStats=()=>new Promise(ok=>{finish=ok;});const pending=f.provider.sampleMusicQuality();await tick();f.provider.stopMusic(grant);finish(sender.report);assert.equal(await pending,null);assert.equal(source.readyState,"live");
 }finally{f.close();}
});
