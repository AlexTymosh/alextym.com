import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url)),host=createRequire(resolve(root,"frontend/package.json")),out=mkdtempSync(join(tmpdir(),"sameplace-shared-music-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const source=resolve(root,"portfolio/sameplace/frontend/src/music");
execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",out,join(source,"shared-playback.ts"),join(source,"local-audio.ts")],{stdio:"inherit"});
const {parsePage,parseCatalogue,parseRadioMetadata,radioMetadataSupported,sharedTarget,position,radioProjection,PersonalPlayback,registerPlaybackCallback}=createRequire(join(out,"entry.cjs"))("./shared-playback.js");
const id=n=>n.toString(16).padStart(32,"0"),stamp="a".repeat(64),self=id(1),other=id(2),generation=id(3),epoch=id(4),track=id(5);
const target=sharedTarget("friday",{meetingId:id(10),connectionId:id(11),membershipId:id(12),locationId:"lounge"},{protocol:1,catalogue_version:stamp},self);
const pub={publisher_id:self,generation,track_count:1,playlist_count:1};
function fixture(overrides={}){return {membership_id:target.proof.membership_id,state:{revision:7,playback_epoch:epoch,source:{kind:"personal",publisher_id:self,generation,playlist_id:null,track_id:track,entry_index:0},desired:"playing",readiness:"preparing",position_ms:100,server_now_ms:1000,deadline_ms:31000,recovering:false,shuffle:false,repeat:"off",can_control:true,...overrides},sources:{test_disco:{id:"test_disco",mode:"recorded",available:true,duration_ms:8000}},publishers:[pub],catalogue_version:stamp,can_moderate:true,can_publish:true,consent:{generation:id(20),allowed:true}};}
const ready=(overrides={})=>fixture({readiness:"ready",deadline_ms:null,...overrides});
test("radio metadata is scoped, bounded, and never accepts unknown artwork",()=>{
 const raw={membership_id:target.proof.membership_id,playback_epoch:epoch,source_id:"radio_roks",supported:true,title:"Artist - Song",artwork_url:"https://static.radioroks.ua/art/cover.jpg"};
 const parse=value=>parseRadioMetadata(value,target.proof.membership_id,epoch,"radio_roks");
 assert.deepEqual(parse(raw),raw);assert.ok(parse({...raw,title:null,artwork_url:null}));
 for(const bad of [{...raw,membership_id:id(99)},{...raw,playback_epoch:id(99)},{...raw,source_id:"retro_radio"},{...raw,title:"x".repeat(257)},{...raw,title:"https://evil.test"},{...raw,artwork_url:"https://evil.test/a.jpg"},{...raw,artwork_url:"https://static.radioroks.ua/a.svg"},{...raw,supported:false},{...raw,extra:true}])assert.equal(parse(bad),null);
 assert.equal(radioMetadataSupported("https://online.radioroks.ua/RadioROKS"),true);assert.equal(radioMetadataSupported("https://online.radioroks.ua/RadioROKS?x=1"),false);
});
const tick=()=>new Promise(ok=>setImmediate(ok));
const deferred=()=>{let resolve;const promise=new Promise(ok=>resolve=ok);return {promise,resolve};};
function harness({access,prepare}={}){
 const calls=[],graphs=[],writes=[],scope={meetingId:target.proof.meeting_id,locationId:target.locationId};let token=scope,grant=null;
 const provider={musicScope:()=>token,selectMusic:(s,publisher)=>{assert.equal(s,token);calls.push(["select",publisher]);return grant={scope:s,publisher};},publishMusic:(g,t)=>{calls.push(["publish",g.publisher,t]);return g===grant;},stopMusic:g=>{calls.push(["stop",g.publisher]);if(grant===g)grant=null;}};
 const player=new PersonalPlayback(access??(async()=>({fixture:true})),(ended,failed)=>{const graph={track:{kind:"audio",fixture:true},prepare:prepare??(async()=>{}),play:async pos=>{calls.push(["play",pos]);},silence:()=>calls.push(["silence"]),gain:(v,o)=>calls.push(["gain",v,o]),close:()=>calls.push(["close"]),ended,failed};graphs.push(graph);return graph;},async(read,body,signal)=>{assert.equal(read,false);assert.equal(signal.aborted,false);writes.push(body);return {revision:body.revision===undefined?8:body.revision+1};},()=>id(99),()=>calls.push(["refresh"]),value=>calls.push(["status",value]),()=>1000);
 const observe=(page,extra={})=>player.observe({target,page,received:1000,provider,token,unlocked:true,pair:"pair-a",...extra});
 return {player,observe,calls,graphs,writes,provider,scope,rotate:()=>{token={...scope};grant=null;},lose:()=>{token=null;grant=null;},revoke:()=>{grant=null;}};
}
test("parent callback registration is synchronous and stale cleanup preserves the replacement",()=>{const slot={current:null},events=[];const first=registerPlaybackCallback(slot,()=>events.push("first"));slot.current();const second=registerPlaybackCallback(slot,()=>events.push("second"));first();slot.current();assert.deepEqual(events,["first","second"]);second();assert.equal(slot.current,null);first();assert.equal(slot.current,null);});
test("discovery is membership scoped and requires exact v2 hint",()=>{assert.ok(target);assert.equal(sharedTarget("../bad",null,{},self),null);assert.equal(sharedTarget("friday",{meetingId:id(1),connectionId:id(2),membershipId:id(3),locationId:"lounge"},{protocol:1,catalogue_version:stamp,extra:1},self),null);});
test("strict page rejects stale proof, revision, malformed source and unknown private fields",()=>{assert.ok(parsePage(fixture(),target,7));assert.equal(parsePage(fixture(),target,8),null);assert.equal(parsePage({...fixture(),membership_id:id(90)},target,7),null);assert.equal(parsePage(fixture({source:{kind:"personal",publisher_id:self,generation,playlist_id:null,track_id:track,entry_index:0,path:"secret"}}),target,7),null);assert.equal(parsePage({...fixture(),extra:true},target,7),null);});
test("stop actor is an optional scoped opaque projection, never an identity or active playback claim",()=>{const stopped=fixture({desired:"stopped",readiness:"idle",deadline_ms:null});assert.ok(parsePage(stopped,target,7));assert.ok(parsePage({...stopped,stopped_by:null},target,7));assert.equal(parsePage({...stopped,stopped_by:self},target,7)?.stopped_by,self);assert.equal(parsePage({...stopped,stopped_by:"private-account"},target,7),null);assert.equal(parsePage({...fixture(),stopped_by:self},target,7),null);});
test("page rejects nonexistent personal publication but permits recovery without current catalogue",()=>{assert.equal(parsePage({...fixture(),publishers:[]},target,7),null);assert.ok(parsePage({...fixture({readiness:"recovering",recovering:true}),publishers:[]},target,7));});
test("radio validates allowlisted sources and cannot project personal audio",()=>{const p=fixture({source:{kind:"radio",source_id:"test_disco"},readiness:"ready",deadline_ms:null});assert.ok(parsePage(p,target,7));assert.equal(radioProjection(p).state.source_id,"test_disco");assert.equal(radioProjection(fixture()),null);assert.equal(parsePage({...p,sources:{evil:{id:"evil",available:true,mode:"live_radio",duration_ms:null,url:"https://example.invalid"}}},target,7),null);});
test("catalogue generation, page cardinality and exact track and cassette fields",()=>{const item={id:track,title:"Fixture",artist:"",duration_ms:1000};assert.ok(parseCatalogue({generation,items:[item],total:1},pub,"tracks",0));assert.equal(parseCatalogue({generation:id(99),items:[item],total:1},pub,"tracks",0),null);assert.equal(parseCatalogue({generation,items:[{...item,handle:{}}],total:1},pub,"tracks",0),null);assert.equal(parseCatalogue({generation,items:[],total:1},pub,"tracks",0),null);assert.ok(parseCatalogue({generation,items:[{id:id(6),title:"Cassette",track_ids:[track,track]}],total:1},pub,"playlists",0));});
test("position advances only for server-ready playing state",()=>{assert.equal(position(fixture().state,500),100);assert.equal(position(ready().state,500),600);assert.equal(position(ready({desired:"paused"}).state,500),100);});
test("owner decodes and publishes a separate track before readiness, then plays only on ready",async()=>{const h=harness();h.observe(fixture());await tick();assert.equal(h.graphs.length,1);assert.equal(h.calls.filter(x=>x[0]==="play").length,0);assert.equal(h.writes.length,1);assert.equal(h.writes[0].action,"ready");assert.equal(h.writes[0].epoch,epoch);assert.equal(h.writes[0].consent_generation,id(20));h.observe(ready({revision:8}));await tick();assert.equal(h.calls.filter(x=>x[0]==="play").length,1);h.player.close();});
test("listener selects only authoritative ready peer and never opens local file",async()=>{const h=harness({access:async()=>{throw Error("unexpected access");}}),p=fixture({source:{kind:"personal",publisher_id:other,generation,playlist_id:null,track_id:track,entry_index:0}});p.publishers=[{...pub,publisher_id:other}];h.observe(p);await tick();assert.equal(h.calls.length,0);h.observe({...p,state:{...p.state,readiness:"ready",deadline_ms:null}});assert.deepEqual(h.calls,[["select",other]]);h.player.suspend();assert.deepEqual(h.calls.at(-1),["stop",other]);});
test("pause, stop and stale view synchronously revoke the local grant and graph",async()=>{const h=harness();h.observe(ready());await tick();h.observe(fixture({desired:"paused",readiness:"idle",deadline_ms:null}));assert.ok(h.calls.some(x=>x[0]==="stop"));assert.ok(h.calls.some(x=>x[0]==="close"));h.player.close();});
test("late local file result after scope change cannot publish or acknowledge",async()=>{const gate=deferred(),h=harness({access:()=>gate.promise});h.observe(fixture());h.player.suspend();gate.resolve({fixture:true});await tick();assert.equal(h.graphs.length,0);assert.equal(h.writes.length,0);});
test("late decoding completion after local withdrawal cannot publish",async()=>{const gate=deferred(),h=harness({prepare:()=>gate.promise});h.observe(fixture());await tick();h.player.invalidateOwner();gate.resolve();await tick();assert.equal(h.writes.length,0);assert.equal(h.calls.some(x=>x[0]==="publish"),false);assert.ok(h.calls.some(x=>x[0]==="close"));});
test("missing permission reports failure once, not a repeated preparation loop",async()=>{let count=0;const h=harness({access:async()=>{count++;return null;}});h.observe(fixture());await tick();h.observe(fixture());await tick();assert.equal(count,1);assert.equal(h.writes.length,1);assert.equal(h.writes[0].action,"failed");h.player.close();});
test("muting and local output never replace outgoing source; same epoch keeps graph",async()=>{const h=harness();h.observe(ready());await tick();h.player.gain(0,"speaker");h.observe(ready({revision:8,shuffle:true}));await tick();assert.equal(h.graphs.length,1);assert.equal(h.calls.filter(x=>x[0]==="play").length,1);assert.deepEqual(h.calls.find(x=>x[0]==="gain"&&x[2]==="speaker"),["gain",0,"speaker"]);h.player.close();});
test("SDK grant rotation rebinds the existing decoded source, no second decode",async()=>{const h=harness();h.observe(ready());await tick();h.revoke();h.observe(ready());await tick();assert.equal(h.graphs.length,1);assert.equal(h.calls.filter(x=>x[0]==="select").length,2);h.player.close();});
test("only returned owner with new committed generation can request exact recovery",async()=>{const h=harness(),p=fixture({readiness:"recovering",recovering:true});p.publishers=[{...pub,generation:id(80)}];h.observe(p);await tick();assert.equal(h.graphs.length,0);assert.equal(h.writes.length,1);assert.equal(h.writes[0].op,"restore");assert.equal(h.writes[0].generation,id(80));assert.equal(h.writes[0].epoch,epoch);h.observe(p);await tick();assert.equal(h.writes.length,1);h.player.close();});
test("no grant, file access or events with expired deadline or locked owner",async()=>{const h=harness();h.observe(fixture(),{unlocked:false});assert.equal(h.graphs.length,0);h.observe(fixture({deadline_ms:1000}));await tick();assert.equal(h.graphs.length,0);assert.equal(h.writes.length,0);h.player.close();});
test("ended notification uses newest revision and only once per epoch",async()=>{const h=harness();h.observe(ready());await tick();h.observe(ready({revision:9}));h.graphs[0].ended();h.graphs[0].ended();h.observe(ready({revision:9}));await tick();assert.equal(h.graphs.length,1);assert.equal(h.writes.length,1);assert.equal(h.writes[0].action,"ended");assert.equal(h.writes[0].revision,9);h.player.close();});

test("optional authoritative preview validates current entry and preserves legacy compatibility",()=>{
 const current={index:0,track:{id:track,title:"Current",artist:"",duration_ms:8000}},next={index:1,track:{id:id(6),title:"Next",artist:"",duration_ms:null}};
 const raw=ready();
 assert.ok(parsePage(raw,target,7));
 assert.ok(parsePage({...raw,playback_preview:null},target,7));
 const preview={current,next:[next]};
 assert.deepEqual(parsePage({...raw,playback_preview:preview},target,7)?.playback_preview,preview);
 for(const bad of [{...preview,current:{...current,index:1}},{...preview,current:{...current,track:{...current.track,id:id(6)}}},{...preview,next:[next,next]},{...preview,next:[{...next,track:{...next.track,path:"C:/music.mp3"}}]},{...preview,next:Array(6).fill(next)},{...preview,extra:true}])assert.equal(parsePage({...raw,playback_preview:bad},target,7),null);
 const one=ready({repeat:"one"});
 assert.ok(parsePage({...one,playback_preview:{current,next:[current]}},target,7));
 assert.equal(parsePage({...one,playback_preview:preview},target,7),null);
 assert.equal(parsePage({...ready({readiness:"recovering",deadline_ms:31000}),playback_preview:preview},target,7),null);
});

const {readContinuityHint,readyPageForContinuity}=createRequire(join(out,"entry.cjs"))("./shared-playback.js");
const proofHint=(revision=8)=>({membership_id:target.proof.membership_id,catalogue_version:"b".repeat(64),revision,epoch,own_playlist_id:null});
const extended=()=>{const p=ready({revision:8,source:{...ready().state.source,generation:id(80)}});p.publishers=[{...pub,generation:id(80),track_count:2}];p.catalogue_version="b".repeat(64);return p;};
test("continuity hint is exact, viewer revision and catalogue fenced",()=>{
 const v=proofHint();assert.deepEqual(readContinuityHint(v,target.proof.membership_id,8,v.catalogue_version),v);
 for(const bad of [{...v,epoch:"x"},{...v,extra:true},{...v,membership_id:id(99)},{...v,revision:9}])assert.equal(readContinuityHint(bad,target.proof.membership_id,8,v.catalogue_version),null);
});
test("fresh HTTP page must not contradict the snapshot ready epoch",()=>{
 const hint=proofHint();assert.ok(readyPageForContinuity(extended(),target,hint));assert.equal(readyPageForContinuity(ready({playback_epoch:id(90)}),target,hint),false);assert.equal(readyPageForContinuity({...extended(),consent:{generation:id(20),allowed:false}},target,hint),false);
});
test("verified additive generation preserves owner graph and grant",async()=>{
 const h=harness();h.observe(ready());await tick();h.player.hold(target,h.provider,h.scope,proofHint(),"pair-a");h.observe(extended());await tick();assert.equal(h.graphs.length,1);assert.equal(h.calls.filter(x=>x[0]==="play").length,1);assert.equal(h.calls.filter(x=>x[0]==="stop").length,0);h.player.close();
});
test("ended during verified update uses fresh generation once",async()=>{
 const h=harness();h.observe(ready());await tick();h.player.hold(target,h.provider,h.scope,proofHint(),"pair-a");h.graphs[0].ended();await tick();assert.equal(h.writes.length,0);h.observe(extended());await tick();assert.equal(h.writes.length,1);assert.equal(h.writes[0].action,"ended");assert.equal(h.writes[0].generation,id(80));assert.equal(h.writes[0].revision,8);h.observe(extended());await tick();assert.equal(h.writes.length,1);h.player.close();
});
test("different epoch, lost scope and explicit local invalidation cut during hold",async()=>{
 for(const mode of ["epoch","scope","withdraw"]){const h=harness();h.observe(ready());await tick();if(mode==="epoch")h.player.hold(target,h.provider,h.scope,{...proofHint(),epoch:id(90)},"pair-a");else{h.player.hold(target,h.provider,h.scope,proofHint(),"pair-a");if(mode==="scope"){h.lose();h.player.hold(target,h.provider,h.scope,proofHint(),"pair-a");}else h.player.invalidateOwner();}assert.equal(h.calls.filter(x=>x[0]==="stop").length,1);assert.ok(h.calls.some(x=>x[0]==="close"));h.player.close();}
});


test("M09 metadata-command acknowledgement retains the existing graph until the new page",async()=>{
 const h=harness();const initial=ready();h.observe(initial);await tick();
 const hint={...proofHint(),catalogue_version:initial.catalogue_version,epoch:initial.state.playback_epoch,revision:initial.state.revision+1};
 assert.ok(readContinuityHint(hint,target.proof.membership_id,hint.revision,initial.catalogue_version));
 h.player.hold(target,h.provider,h.scope,hint,"pair-a");
 h.observe({...initial,state:{...initial.state,revision:hint.revision,repeat:"all",shuffle:true}});await tick();
 assert.equal(h.graphs.length,1);assert.equal(h.calls.filter(x=>x[0]==="play").length,1);assert.equal(h.calls.filter(x=>x[0]==="stop").length,0);h.player.close();
});
