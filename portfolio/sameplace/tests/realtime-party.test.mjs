import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url)),src=resolve(root,"portfolio/sameplace/frontend/src"),host=createRequire(resolve(root,"frontend/package.json")),out=mkdtempSync(join(tmpdir(),"sameplace-realtime-party-"));
let RealtimeChannel,partyPolicy,StartRequest,nextLobbyAction,realtimeDepartureContext;
try{
  execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"activities/realtime-party-model.ts"),join(src,"activities/realtime-channel.ts")]);
  const req=createRequire(import.meta.url);({RealtimeChannel}=req(join(out,"activities/realtime-channel.js")));({partyPolicy,StartRequest,nextLobbyAction,realtimeDepartureContext}=req(join(out,"activities/realtime-party-model.js")));
}finally{rmSync(out,{recursive:true,force:true});}
const scope={room:"room",meeting:"meeting",connection:"conn",space:"space",activity:"activity",roomRevision:1,activityRevision:1};
const ready={activity_id:"activity",revision:5,lifecycle:"ready",can_organize:true,compatible:true,seats:[{participant_id:"player",ready:true}]};
const running={...ready,lifecycle:"running"};
const snap=(extra={})=>({type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"running",role:"player",seat:0,generation:1,ack:-1,projection:{boats:[]},...extra});
function setup(){const sent=[],channel=new RealtimeChannel(frame=>{sent.push(frame);return true;});channel.setScope(scope);return {channel,sent,policy:(session=ready,options={})=>partyPolicy(channel,options.scope??scope,session,options.fresh??true,options.self??"player",options.watching??false,channel.state,options.busy??false)};}
test("only ready organizer can start",()=>{const {policy}=setup();assert.equal(policy().canStart,true);assert.equal(policy({...ready,can_organize:false}).canStart,false);assert.equal(policy({...ready,lifecycle:"configuring"}).canStart,false);assert.equal(policy(running).canStart,false);});
test("ready only for a seated participant and pregame phase",()=>{const {policy}=setup();assert.equal(policy().canReady,true);assert.equal(policy(ready,{self:"other"}).canReady,false);assert.equal(policy(running).canReady,false);});
test("no control or board on stale metadata or wrong scope",()=>{const {policy}=setup();for(const options of [{fresh:false},{scope:{...scope,connection:"other"}},{scope:{...scope,roomRevision:2}},{scope:{...scope,activityRevision:2}}]){assert.equal(policy(running,options).showBoard,false);assert.equal(policy(ready,options).canStart,false);}assert.equal(policy({...running,activity_id:"other"}).showBoard,false);});
test("initial attachment only after ready metadata becomes running",()=>{const {policy,channel,sent}=setup();assert.equal(policy().autoAttach,false);assert.equal(policy(running).autoAttach,true);channel.attach();assert.equal(policy(running).autoAttach,false);assert.equal(policy(running).canAttach,true);channel.receive(snap());assert.equal(policy(running).canAttach,false);assert.equal(policy(running).canPause,true);assert.equal(sent.length,1);});
test("watch permission and organizer pause separated",()=>{const {policy,channel}=setup();assert.equal(policy(running,{self:"other"}).canWatch,true);assert.equal(policy(running,{self:"other",watching:true}).autoAttach,true);channel.attach();channel.receive({type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"paused",role:"spectator",projection:{areas:[]}});assert.equal(policy({...running,can_organize:false},{self:"other",watching:true}).canPause,false);assert.equal(policy(running,{self:"other",watching:true}).paused,true);});
test("pending departure retains authorized board but suppresses controls",()=>{const {policy,channel}=setup();channel.attach();channel.receive(snap());assert.equal(policy(running,{busy:true}).showBoard,true);assert.equal(policy(running,{busy:true}).canPause,false);assert.equal(policy(ready,{busy:true}).canStart,false);assert.equal(policy(running,{busy:true}).autoAttach,false);assert.equal(policy(running,{busy:true,fresh:false}).showBoard,false);channel.setScope({...scope,activityRevision:2});assert.equal(policy(running,{busy:true}).showBoard,false);});
test("departure warning uses only a live role in the exact current scope",()=>{const {channel}=setup();assert.equal(realtimeDepartureContext(channel,scope,"activity"),null);channel.attach();channel.receive(snap());assert.deepEqual(realtimeDepartureContext(channel,scope,"activity"),{lifecycle:"running",role:"player"});assert.equal(realtimeDepartureContext(channel,scope,"wrong"),null);assert.equal(realtimeDepartureContext(channel,{...scope,connection:"other"},"activity"),null);assert.equal(realtimeDepartureContext(channel,{...scope,roomRevision:2},"activity"),null);channel.setScope({...scope,activityRevision:2});assert.equal(realtimeDepartureContext(channel,scope,"activity"),null);assert.equal(realtimeDepartureContext(channel,{...scope,activityRevision:2},"activity"),null);});
test("authorized realtime spectator can skip a player departure warning",()=>{const {channel}=setup();channel.attach();channel.receive({type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"paused",role:"spectator",projection:{areas:[]}});assert.deepEqual(realtimeDepartureContext(channel,scope,"activity"),{lifecycle:"paused",role:"spectator"});channel.receive({type:"activity.realtime.unavailable",activity_id:"activity",code:"REALTIME_REVOKED"});assert.equal(realtimeDepartureContext(channel,scope,"activity"),null);});
test("terminal and incompatible sessions cannot steer or attach",()=>{const {policy,channel}=setup();channel.attach();channel.receive(snap());for(const session of [{...running,lifecycle:"completed"},{...running,lifecycle:"abandoned"},{...running,compatible:false}]){assert.equal(policy(session).showBoard,false);assert.equal(policy(session).canPause,false);assert.equal(policy(session).canAttach,false);}});
test("same start revision reuses request ID but new scope or revision does not",()=>{const request=new StartRequest();let n=0;const create=()=>`r${++n}`;assert.equal(request.for(scope,5,create),"r1");assert.equal(request.for({...scope,activityRevision:2},5,create),"r1");assert.equal(request.for(scope,6,create),"r2");assert.equal(request.for({...scope,connection:"new"},6,create),"r3");});
test("external-store subscriptions are removable and do not own a connection",()=>{const {channel}=setup();let calls=0;const stop=channel.subscribe(()=>calls++);channel.attach();channel.receive(snap());assert.equal(calls,2);assert.equal(channel.getSnapshot(),channel.state);stop();channel.dispose();assert.equal(calls,2);assert.equal(channel.matchesScope(scope),false);});
test("scope changes immediately deny board and new authorization is required",()=>{const {channel,policy}=setup();channel.attach();channel.receive(snap());assert.equal(policy(running).showBoard,true);channel.setScope({...scope,activityRevision:2});assert.equal(channel.state.snapshot,null);assert.equal(policy(running).showBoard,false);channel.setScope({...scope,activity:"different"});assert.equal(channel.state.phase,"idle");assert.equal(policy(running).showBoard,false);});

test("status refresh keeps media only in the same admitted location and fails closed on revocation",()=>{
  const {channel,policy}=setup();
  channel.attach();channel.receive(snap());
  channel.setScope({...scope,activityRevision:2});
  assert.equal(policy(running).mediaOnly,true);
  assert.equal(policy(running).showBoard,false);
  channel.receive({type:"activity.realtime.unavailable",activity_id:"activity",code:"SESSION_TERMINAL"});
  const ending=policy(running,{scope:{...scope,activityRevision:2}});
  assert.equal(ending.canAttach,false);
  assert.equal(ending.canWatch,false);
  assert.equal(ending.mediaOnly,true);
  const waiting=policy(running,{scope:{...scope,activityRevision:2},fresh:false});
  assert.equal(waiting.mediaOnly,true);
  for(const key of ["showBoard","canAttach","autoAttach","canPause"])assert.equal(waiting[key],false);
  for(const key of ["room","meeting","space","activity","connection"])
    assert.equal(policy(running,{scope:{...scope,[key]:"other"}}).mediaOnly,false);
  assert.equal(policy(running,{self:"other"}).mediaOnly,false);
  channel.setScope(null);
  assert.equal(policy(running,{fresh:false}).mediaOnly,false);
});

test("realtime rematch waits for all joined people, including spectators",()=>{
  const done={...ready,lifecycle:"completed"},members=["player","other","watcher"];
  assert.equal(nextLobbyAction(done,"player",members,[],true,true),"again");
  assert.equal(nextLobbyAction(done,"player",members,["other"],true,true),"again");
  assert.equal(nextLobbyAction(done,"player",members,["player","other"],true,true),null);
  assert.equal(nextLobbyAction(done,"player",members,["player","other","watcher"],true,true),"restart");
});
test("spectator consent is not a seat and does not permit restart",()=>{
  const done={...ready,lifecycle:"completed"},members=["player","watcher"];
  assert.equal(nextLobbyAction(done,"watcher",members,["player"],false,true),"again");
  assert.equal(nextLobbyAction(done,"watcher",members,members,false,true),null);
  assert.deepEqual(done.seats,[{participant_id:"player",ready:true}]);
});
test("solo training or remaining organizer may reopen preparation",()=>{
  const done={...ready,lifecycle:"completed"};
  assert.equal(nextLobbyAction(done,"player",["player"],[],true,true),"restart");
  assert.equal(nextLobbyAction(done,"player",["player"],["departed"],true,true),"restart");
});
test("no rematch on stale status, wrong membership, busy or non-completed phase",()=>{
  const done={...ready,lifecycle:"completed"},members=["player"];
  assert.equal(nextLobbyAction(done,"player",members,[],true,false),null);
  assert.equal(nextLobbyAction(done,"outside",members,[],true,true),null);
  assert.equal(nextLobbyAction(done,undefined,members,[],true,true),null);
  assert.equal(nextLobbyAction(done,"player",members,[],true,true,true),null);
  for(const lifecycle of ["ready","running","paused","abandoned","archived"]){
    assert.equal(nextLobbyAction({...done,lifecycle},"player",members,[],true,true),null);
  }
});
