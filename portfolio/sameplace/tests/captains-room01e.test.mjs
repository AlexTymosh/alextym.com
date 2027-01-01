import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url)),src=resolve(root,"portfolio/sameplace/frontend/src"),host=createRequire(resolve(root,"frontend/package.json")),out=mkdtempSync(join(tmpdir(),"captains-room01e-"));
const req=createRequire(import.meta.url);let proof,chat,radio,media,realtime;
try{
  execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"social/transition-proof.ts"),join(src,"decor/location-radio.ts"),join(src,"activities/realtime-channel.ts")]);
  proof=req(join(out,"social/transition-proof.js"));chat=req(join(out,"social/local-chat.js"));radio=req(join(out,"decor/location-radio.js"));media=req(join(out,"media/scope-fence.js"));realtime=req(join(out,"activities/realtime-channel.js"));
}finally{rmSync(out,{recursive:true,force:true});}
const id=x=>x.repeat(32),child=id("a"),room=id("b"),meeting=id("c"),connection=id("d"),peer=id("e"),request=id("f");
const snapshot=({location=child,member=id("1"),activity="first",sequence=1,rev=1,conn=connection,peers=[peer]}={})=>({type:"room.snapshot",room_id:room,meeting_id:meeting,sequence,room_revision:rev,media_scope:{protocol:2,location_id:location,revision:sequence,peers},local_chat:{location_id:location,membership_id:member,connection_id:conn,revision:0},local_radio_revision:0,activity_runtime:{spaces:true,connection_id:conn,revision:rev,space:location===child?{state:"joined",id:child,activity_id:activity}:null}});
const frame=(activity="first",epoch="old",gen=1)=>({type:"activity.realtime.snapshot",activity_id:activity,epoch,tick:3,phase:"running",role:"player",seat:0,generation:gen,ack:-1,projection:{}});
const radioPage=member=>({membership_id:member,state:{revision:0,source_id:"test_disco",playback:"playing",position_ms:0,started_at_ms:0,changed_by:null},sources:{test_disco:{id:"test_disco",available:true,mode:"recorded",duration_ms:8000}},can_dj:true,server_now_ms:0});
test("chat/radio snapshot changes do not alter transition source or reset live game",()=>{
  const a=snapshot(),b={...snapshot({sequence:2}),local_radio_revision:1,local_chat:{...a.local_chat,revision:1}};
  assert.deepEqual(proof.transitionProof(a,request),proof.transitionProof(b,request));assert.equal(radio.radioScope(a).key,radio.radioScope(b).key);
  const ch=new realtime.RealtimeChannel(()=>true);ch.setScope(realtime.scopeFromRoom(a));ch.attach();ch.receive(frame());const old=ch.state.snapshot;ch.setScope(realtime.scopeFromRoom(b));assert.equal(ch.state.snapshot,old);ch.dispose();
});
test("rematch invalidates game epoch, not location membership",()=>{
  const a=snapshot(),b=snapshot({activity:"second",rev:2,sequence:2});const ch=new realtime.RealtimeChannel(()=>true);
  ch.setScope(realtime.scopeFromRoom(a));ch.attach();ch.receive(frame());assert.equal(ch.input({heading:4}),true);
  ch.setScope(realtime.scopeFromRoom(b));assert.equal(ch.input({heading:4}),false);ch.attach();ch.receive(frame());assert.equal(ch.state.snapshot,null);ch.receive(frame("second","new"));assert.equal(ch.state.phase,"live");
  assert.deepEqual(proof.transitionProof(a,request),proof.transitionProof(b,request));assert.equal(radio.radioScope(a).key,radio.radioScope(b).key);ch.dispose();
});
test("leaving and returning to the same child changes membership and rejects stale chat/radio",()=>{
  const a=snapshot(),b=snapshot({location:"lounge",member:id("2"),sequence:2,rev:2,peers:[]}),c=snapshot({member:id("3"),sequence:3,rev:3});
  assert.equal(realtime.scopeFromRoom(b),null);assert.notEqual(proof.transitionProof(a,request).membership_id,proof.transitionProof(c,request).membership_id);
  assert.equal(chat.localChatPage({membership_id:id("1"),revision:0,messages:[]},chat.localChatScope(c)),null);assert.equal(radio.radioPage(radioPage(id("1")),radio.radioScope(c)),null);
  assert.ok(radio.radioPage(radioPage(id("3")),radio.radioScope(c)));
});
test("mismatched connection or stale media generation is fail-closed",()=>{
  const a=snapshot(),b=snapshot({member:id("2"),conn:id("4"),sequence:2,rev:2,peers:[]});
  assert.equal(proof.transitionProof({...b,local_chat:a.local_chat},request),null);assert.equal(proof.transitionProof(a,"short"),null);
  const fence=media.readScopeFence(b.media_scope,b.meeting_id,b.sequence);assert.equal(media.acceptsMediaState(fence,{meeting_id:meeting,scope_revision:1,mode:"location",peers:[{id:peer}]}),false);assert.equal(media.acceptsMediaState(fence,{meeting_id:meeting,scope_revision:2,mode:"location",peers:[]}),true);
  const links=new Map([[peer,{}]]),closed=[];media.prunePeers(links,fence.peers,p=>closed.push(p));assert.deepEqual(closed,[peer]);assert.equal(links.size,0);
});
