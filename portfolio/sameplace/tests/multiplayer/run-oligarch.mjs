#!/usr/bin/env node
// Reuse the existing loopback ASGI server, BrowserClient and production dispatchers.
import assert from "node:assert/strict";
import {isDeepStrictEqual} from "node:util";
import {spawn,execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createServer} from "node:net";
import {randomUUID} from "node:crypto";
import {performance} from "node:perf_hooks";
import {parseGameMetrics,parseGlobalMetrics,delta,assertQuietIdle,latencySummary} from "./oligarch-load-policy.mjs";
import {setTimeout as sleep} from "node:timers/promises";
import {BrowserClient,until,code} from "./browser-client.mjs";
import {assertOligarchPackets,economicSnapshot,chooseOligarchMove,permits} from "./oligarch-policy.mjs";

const root=fileURLToPath(new URL("../../../../",import.meta.url));
const here=fileURLToPath(new URL(".",import.meta.url));
const args=process.argv.slice(2);
const values={"--players":"6","--moves":"12","--soak-seconds":"0","--strict-idle-seconds":"0"};
const switches=new Set();
if(args.includes("--help")){
  console.log("Run in backend with uv run --locked --extra dev node ../portfolio/sameplace/tests/multiplayer/run-oligarch.mjs [--players 2|6] [--moves 12] [--soak-seconds 0] [--headed] [--no-restart] [--express-finish] [--fresh-race-window] [--strict-idle-seconds 120]");process.exit(0);
}
for(let i=0;i<args.length;i++){
  const a=args[i];if(Object.hasOwn(values,a)){if(i+1>=args.length)throw Error(`Missing ${a}`);values[a]=args[++i];}
  else if(["--headed","--no-restart","--express-finish","--fresh-race-window"].includes(a))switches.add(a);
  else throw Error(`Unknown option: ${a}`);
}
const count=Number(values["--players"]), moves=Number(values["--moves"]), soak=Number(values["--soak-seconds"]), strictIdle=Number(values["--strict-idle-seconds"]);
const express=switches.has("--express-finish"), restart=!switches.has("--no-restart"), freshRaceWindow=switches.has("--fresh-race-window");
assert.ok(!express||!freshRaceWindow,"Fresh race window is a classic-profile diagnostic only");
assert.ok([2,6].includes(count)&&Number.isInteger(moves)&&moves>=1&&moves<=120&&Number.isInteger(soak)&&soak>=0&&soak<=18000);
assert.ok(Number.isInteger(strictIdle)&&strictIdle>=0&&strictIdle<=18000);
assert.ok(!express||(soak===0&&strictIdle===0),"Express finish is a separate short scenario, not a soak");
const temp=mkdtempSync(join(tmpdir(),"sameplace-multiplayer-"));
const nonce=randomUUID().replaceAll("-","");
const reportDir=resolve(root,".tmp/sameplace-multiplayer");mkdirSync(reportDir,{recursive:true});
const reportPath=join(reportDir,`oligarch-${count}-${new Date().toISOString().replace(/[:.]/g,"-")}.json`);
let commit="unknown",dirty=null;
try{commit=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();dirty=Boolean(execFileSync("git",["status","--porcelain"],{cwd:root,encoding:"utf8"}).trim());}catch{/* report records unknown provenance */}
const report={version:4,module:"oligarch",commit,dirty,started:new Date().toISOString(),mode:"real-asgi-browser-protocol-synthetic-store",clients:6,options:{count,moves,soak,express,restart,freshRaceWindow,strictIdle},scenarios:[],storageWindows:[],http429:[],limitations:["Protocol browser client, not Next.js/React rendering, not actual RTP video/audio.","Synthetic file-backed store; no cloud Firebase, billing, provider retry, or actual Firestore reads/writes.","No injected economic state, no natural bankruptcy guarantee. Explicit bankruptcy/replacement tests remain separate.","No physical network latency or FPS measurements.","Game-attributed metrics use the real store instrumentation with a synthetic provider. Counters are not billing. Snapshot endpoints are sequential, not atomic."]};
let browser,child,childDone,origin,port,stage="bootstrap",clients=[],group=[],players=[],outsider,owner,aid,spaceId,module;
const key=fields=>({request_id:randomUUID().replaceAll("-",""),...fields});
const snap=async c=>(await c.state()).snapshot;
const space=async c=>(await snap(c))?.activity_runtime?.space;
const self=s=>s?.people.find(p=>p.self);
// Browser POST counts are rolling upper bounds, not internal limiter counters.
// No body, URL parameters, token, or account identity is retained.
const postTimes=new Map();
let processEpoch=0;
function observePosts(client){
 const history=[];postTimes.set(client.number,history);
 client.context.on("response",response=>{
  if(response.status()!==429||!response.url().startsWith(`${origin}/api/sameplace/`))return;
  // Bounded and anonymous. Do not store URL, payload, account or token.
  if(report.http429.length<200)report.http429.push({stage,client:client.number,epoch:processEpoch});
  else report.http429Overflow=(report.http429Overflow??0)+1;
 });
 client.context.on("request",request=>{
  if(request.method()!=="POST"||!request.url().startsWith(`${origin}/api/sameplace/`))return;
  const now=Date.now();while(history.length&&history[0]<=now-60000)history.shift();history.push(now);
 });
}
function postBudget(){
 const cutoff=Date.now()-60000;
 const rows=clients.map(c=>({client:c.number,postsLast60s:(postTimes.get(c.number)??[]).filter(t=>t>cutoff).length}));
 return {clients:rows,total:rows.reduce((n,row)=>n+row.postsLast60s,0)};
}
const safeError=e=>String(e?.message??e).split("\n",1)[0].slice(0,220);
async function scenario(name,fn){
 stage=name;const start=performance.now();console.log(`RUN  ${name}`);
 let before=null,after=null;
 try{
  before=await metricSnapshot();
  const evidence=await fn();const ms=Math.round(performance.now()-start);
  after=await metricSnapshot();
  report.storageWindows.push({stage:name,before,after,change:before.epoch===after.epoch?delta(before,after):null});
  report.scenarios.push({name,status:"passed",ms,evidence:evidence??{}});console.log(`PASS ${name}`);
 }catch(e){
  if(before){try{after=await metricSnapshot();}catch{/* preserve original failure */}report.storageWindows.push({stage:name,before,after,change:null});}
  report.scenarios.push({name,status:"failed",ms:Math.round(performance.now()-start),message:safeError(e)});throw e;
 }
}
function skip(name,reason){report.scenarios.push({name,status:"skipped",reason});}
async function freePort(){const s=createServer();await new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",ok);});const p=s.address().port;await new Promise(ok=>s.close(ok));return p;}
async function startServer(){
 const env=Object.fromEntries(Object.entries(process.env).filter(([n])=>/^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LANG|LC_ALL|VIRTUAL_ENV|PATHEXT|COMSPEC)$/i.test(n)));
 env.PYTHONUTF8="1";env.PYTHONDONTWRITEBYTECODE="1";
 child=spawn(process.platform==="win32"?"python.exe":"python",[join(here,"server.py"),"--port",String(port),"--nonce",nonce,"--checkpoint",join(temp,"synthetic-store.json")],{cwd:join(root,"backend"),env,stdio:["ignore","ignore","inherit"],windowsHide:true});
 let failed=false;childDone=new Promise(done=>{child.once("exit",done);child.once("error",()=>{failed=true;done();});});
 await until("isolated ASGI server identity",async()=>{if(failed||child.exitCode!==null||child.signalCode!==null)throw Error("ASGI server exited; use locked backend environment");try{const r=await fetch(`${origin}/__harness/health`,{headers:{"x-harness-nonce":nonce},signal:AbortSignal.timeout(1000)}),b=await r.json();return r.ok&&b.nonce===nonce&&b.kind==="sameplace-local-harness";}catch{return false;}},30000);
 processEpoch++;
}
async function stopServer(force=false){if(!child)return;const p=child,done=childDone;child=null;if(!p.pid)return;if(p.exitCode===null&&p.signalCode===null)p.kill(force?"SIGKILL":"SIGTERM");await Promise.race([done,sleep(6000)]);if(p.exitCode===null&&p.signalCode===null){p.kill("SIGKILL");await Promise.race([done,sleep(3000)]);}assert.ok(p.exitCode!==null||p.signalCode!==null,"Test server did not stop");}
async function stats(){const r=await fetch(`${origin}/__harness/stats`,{headers:{"x-harness-nonce":nonce},signal:AbortSignal.timeout(5000)});assert.ok(r.ok);return r.json();}
async function metricSnapshot(){
 const counts=await stats();
 const r=await fetch(`${origin}/__harness/game-metrics`,{headers:{"x-harness-nonce":nonce},signal:AbortSignal.timeout(5000)});
 assert.ok(r.ok,"Game metrics endpoint unavailable");
 const raw=await r.text();
 return {epoch:processEpoch,transactions:counts.transactions,writes:counts.writes,game:parseGameMetrics(raw),global:parseGlobalMetrics(raw)};
}
async function packets(members=group,min=0,phase=null){
 try{return await until(`common fenced revision >= ${min} (${phase??"any"})`,async()=>{const p=await Promise.all(members.map(c=>c.fresh()));if(p.some(x=>!x||x.activity_id!==aid||x.view.revision<min||(phase&&x.view.lifecycle!==phase)))return false;return p.every(x=>x.view.revision===p[0].view.revision&&x.view.lifecycle===p[0].view.lifecycle)?p:false;});}
 catch(e){report.projectionTimeout=await Promise.all(members.map(async c=>{try{const s=await c.state(),v=s.packet?.view;return {client:c.number,socket:s.socketState,lifecycle:v?.lifecycle??null,revision:v?.revision??null,code:s.packet?.code??null,scopeMatches:s.snapshot?.activity_runtime?.space?.activity_id===aid,updates:s.updates};}catch{return {client:c.number,unavailable:true};}}));throw e;}
}
async function mediaGroups(groups,mode){return until(`media groups ${mode}`,async()=>{for(const g of groups){const ss=await Promise.all(g.map(c=>c.state())),ids=ss.map(s=>self(s.snapshot)?.id);if(ids.some(id=>!id))return false;for(let i=0;i<ss.length;i++){const m=ss[i].media;if(!m?.joined||m.mode!==mode||JSON.stringify(m.peers.map(p=>p.id).sort())!==JSON.stringify(ids.filter((_,j)=>j!==i).sort()))return false;}}return true;});}
async function lobby(client,action,fields={}){if(action==="view")return (await client.activityOk("lobby",{action})).lobby;const l=await lobby(client,"view");return (await client.activityOk("lobby",{action,expected_revision:l.revision,...fields})).lobby;}
async function intent(client,action){const p=await packets(group);return client.activityOk("intent",{command:key({activity_id:aid,expected_revision:p[0].view.revision,action})});}
function command(p,action,payload={}){return key({activity_id:aid,module:p.view.module,expected_revision:p.view.revision,controller_generation:p.view.controller_generation,action,payload});}
async function send(client,p,action,payload={}){assert.ok(permits(p,action),`Server did not advertise ${action}`);return client.activityOk("command",{command:command(p,action,payload)});}
async function outsiderCheck(){if(!outsider)return;const r=await outsider.activity("view",{activity_id:aid});assert.ok([403,404].includes(r.status));const j=await outsider.activity("space",{action:"join",space_id:spaceId});assert.ok([403,404].includes(j.status));assert.equal((await outsider.state()).updates,0);}
async function preparation(config,previouslyConfirmed=false){
 await lobby(owner,"configure",{configuration:{module,config,player_count:count,spectator_mode:"public_board",game_master:null}});
 for(const c of group)await lobby(c,"intent",{intent:players.includes(c)?"play":"watch"});
 const selected=await Promise.all(players.map(async c=>self(await snap(c)).id));
 await lobby(owner,"select",{selected});await lobby(owner,"promote");
 const s=await until("promoted activity",async()=>{const s=await space(owner);return s?.activity_id?s:false;});aid=s.activity_id;
 await packets(group,0,"configuring");
 const first=await owner.activityOk("view",{activity_id:aid});assert.equal(first.view.rules_confirmation.previously_confirmed,previouslyConfirmed);
 const premature=await owner.activity("intent",{command:key({activity_id:aid,expected_revision:first.revision,action:"start"})});assert.equal(premature.status,409);assert.equal(code(premature),"PLAYERS_NOT_READY");
 for(const c of players)await intent(c,"ready");
 await packets(group,0,"ready");
 const acknowledged=await owner.activityOk("view",{activity_id:aid});assert.equal(acknowledged.view.rules_confirmation.previously_confirmed,true);
 await intent(owner,"start");const p=await packets(group,0,"running");assertOligarchPackets(p,count);assert.ok(p.slice(0,count).every(x=>x.view.role==="player")&&p.slice(count).every(x=>x.view.role==="spectator"));return p;
}
async function order(){for(let i=0;i<60;i++){const p=await packets(group,0,"running");assertOligarchPackets(p,count);if(p[0].view.view.phase!=="initial_order")return p;const m=chooseOligarchMove(p);assert.equal(m?.action,"order_roll");const r=await send(group[m.index],p[m.index],m.action,m.payload);await packets(group,r.revision);}throw Error("Initial order exceeded bounded attempts");}
async function resumeIfPaused(){let p=await packets();if(p[0].view.lifecycle==="paused"){for(const c of players){p=await packets();const seat=p[group.indexOf(c)].view.viewer_seat_id;if(p[0].session.seats.some(s=>s.seat_id===seat&&!s.ready))await intent(c,"ready");}await intent(owner,"resume");}return packets(group,0,"running");}
function equalAfterRecovery(before,after){assertOligarchPackets(after,count);assert.deepEqual(economicSnapshot(after[0]),economicSnapshot(before[0]));for(let i=0;i<players.length;i++){assert.deepEqual(after[i].view.view.held,before[i].view.view.held);assert.deepEqual(after[i].view.view.offers,before[i].view.view.offers);assert.notEqual(after[i].view.controller_generation,before[i].view.controller_generation);}}
try{
 const requireHost=createRequire(join(root,"frontend/package.json"));const {chromium}=requireHost("@playwright/test"),ts=requireHost("typescript");
 function browserModule(relative){const source=readFileSync(join(root,"portfolio/sameplace/frontend/src",relative),"utf8");const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ESNext},reportDiagnostics:true});assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);return "data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64");}
 const dispatcherUrl=browserModule("activities/reliable-command.ts"),reentryUrl=browserModule("social/activity-reentry.ts");
 port=await freePort();origin=`http://127.0.0.1:${port}`;await startServer();browser=await chromium.launch({headless:!switches.has("--headed"),args:["--disable-background-timer-throttling","--disable-renderer-backgrounding"]});
 for(let i=1;i<=6;i++){const client=await BrowserClient.create(browser,origin,nonce,i);clients.push(client);observePosts(client);}
 owner=clients[0];players=clients.slice(0,count);group=count===2?clients.slice(0,5):clients;outsider=count===2?clients[5]:null;
 await scenario("synthetic room opt-in and six real connections",async()=>{
  const initial=await owner.ok("/activities/catalogue");const item=initial.items.find(x=>x.id==="oligarch");assert.equal(item.publication,"coming_soon");
  await owner.ok("/rooms",key({slug:"harness-room",name:"Oligarch harness",capacity:6,activities:{inherit_global:true,included:["oligarch"],excluded:[]}}));
  for(const c of clients.slice(1)){const r=await owner.ok("/rooms/harness-room");const invitation=await owner.ok("/rooms/harness-room/invite",key({version:r.version,target_kind:"uid",target:c.uid}));await c.ok("/redeem",key({token:invitation.invitation_token}));}
  for(const c of clients)await c.connect();await until("six lounge members",async()=>{const s=await Promise.all(clients.map(snap));return s.every(x=>x?.people.length===6&&x.people.every(p=>p.location==="lounge"));});await mediaGroups([clients],"location");
  const before=await owner.activityOk("status",{});assert.equal(before.catalogue.items.find(x=>x.id==="oligarch").can_launch,false);
  await owner.ok("/admin/activity_catalogue",key({revision:initial.revision,activity:"oligarch",policy:{publication:"published",availability:"room_opt_in",licensing:"free"}}));
  const ungranted=await owner.activityOk("status",{});const denied=ungranted.catalogue.items.find(x=>x.id==="oligarch");assert.equal(denied.can_launch,false);assert.equal(denied.reason,"licence_required");assert.ok(!ungranted.modules.some(x=>x.module_id==="oligarch"));
  await owner.ok("/admin/activity_licence",key({slug:"harness-room",activity:"oligarch",granted:true}));
  const status=await owner.activityOk("status",{});assert.equal(status.catalogue.items.find(x=>x.id==="oligarch").can_launch,true);const m=status.modules.find(x=>x.module_id==="oligarch");assert.ok(m);module=Object.fromEntries(["module_id","module_version","contract_version","state_schema_version","rules_schema_version"].map(k=>[k,m[k]]));return {participants:6,players:count,localPublicationOnly:true,explicitRoomGrant:true,ungrantedLaunchDenied:true};
 });
 await scenario("invitation and consent before promotion",async()=>{
  const recipients=await Promise.all(clients.slice(1).map(async c=>self(await snap(c)).id));const r=await owner.activityOk("space",{action:"invite",module,recipients,isolate:true});spaceId=r.space.id;
  for(const c of clients){await until("invited",async()=>{const s=await space(c);return s?.id===spaceId&&s.state==="invited";});await c.activityOk("space",{action:"answer",space_id:spaceId,accept:c!==outsider});}
  await until("admitted group",async()=>{const ss=await Promise.all(group.map(space));return ss.every(s=>s?.id===spaceId&&s.state==="joined"&&s.members.length===group.length);});
  await mediaGroups(outsider?[group,[outsider]]:[group],"location");return {admitted:group.length,declined:outsider?1:0};
 });
 const config={...JSON.parse(readFileSync(join(here,"../oligarch-rules.fixture.json"),"utf8")).default,express_ms:express?1000:null};
 await scenario("generic preparation, rules confirmation and explicit readiness",async()=>{await preparation(config);await mediaGroups(outsider?[group,[outsider]]:[group],"location");await outsiderCheck();return {players:count,observers:group.length-count,initialCash:150000};});
 await scenario("natural initial dice order",async()=>{const p=await order();assert.ok(p[0].view.view.players.every(x=>x.cash===150000));return {revision:p[0].view.revision,phase:p[0].view.view.phase};});
 if(express){
  await scenario("natural express completion and stable historical result",async()=>{
   let p=await packets();let commands=0,attempts=0;while(p[0].view.lifecycle!=="completed"&&commands<80&&attempts++<100){assertOligarchPackets(p,count);const m=chooseOligarchMove(p);if(!m){p=await packets(group,p[0].view.revision+1);continue;}const r=await group[m.index].activity("command",{command:command(p[m.index],m.action,m.payload)});if(r.status===409&&["DEADLINE_EXPIRED","STALE_VERSION","RETRY_REALTIME"].includes(code(r))){p=await packets(group,p[0].view.revision+1);continue;}assert.equal(r.status,200,`Express command ${code(r)}`);commands++;p=await packets(group,r.body.revision);}
   assert.equal(p[0].view.lifecycle,"completed");assertOligarchPackets(p,count);assert.equal(p[0].view.view.result.kind,"express");const r=await owner.activityOk("result",{activity_id:aid});assert.deepEqual(await owner.activityOk("result",{activity_id:aid}),r);return {commands,completion:"express",revision:p[0].view.revision};
  });
  await scenario("rematch with independent state and remembered rules",async()=>{
   const previous=aid,old=await owner.activityOk("result",{activity_id:previous});
   for(const c of group.slice(1))await c.activityOk("space",{action:"again",space_id:spaceId,expected_activity_id:previous});
   await owner.activityOk("space",{action:"restart",space_id:spaceId,expected_activity_id:previous});
   await until("rematch setup",async()=>{const s=await space(owner);return s?.id===spaceId&&s.activity_id===null;});
   const p=await preparation(config,true);assert.notEqual(aid,previous);assert.equal(p[0].view.view.phase,"initial_order");assert.ok(p[0].view.view.players.every(x=>x.cash===150000&&x.position===0));assert.ok(p[0].view.view.assets.every(x=>x.owner===null));assert.deepEqual(await owner.activityOk("result",{activity_id:previous}),old);return {newActivity:true,oldResultPreserved:true};
  });skip("recovery and soak","Separate short express profile");
 }else{
  await scenario("private proposal, forged viewer and exact atomic cash exchange",async()=>{
   let p=await packets();const a=p[0].view.viewer_seat_id,b=p[1].view.viewer_seat_id,empty={cash:0,assets:[],cards:[]};const r=await send(owner,p[0],"trade_propose",{recipient:b,give:{...empty,cash:100},receive:empty,counter_id:null});p=await packets(group,r.revision);assertOligarchPackets(p,count);const offer=p[0].view.view.offers[0];assert.equal(offer.sender,a);assert.deepEqual(p[1].view.view.offers,[offer]);for(const x of p.slice(2))assert.ok(!x.view.view.offers?.length);
   const forged=await group[2].activity("command",{command:command(count===6?p[2]:p[1],"trade_accept",{offer_id:offer.id})});assert.equal(forged.status,count===6?422:403,"Third party accepted private offer");assert.equal(code(forged),count===6?"ILLEGAL_ACTION":"ACCESS_DENIED");
   if(count===2){const noHistory=await group[2].activity("view",{activity_id:aid,notebook_offset:0,notebook_revision:p[0].view.revision});assert.ok([403,404].includes(noHistory.status));}
   const cmd=command(p[1],"trade_accept",{offer_id:offer.id});const receipt=await group[1].activityOk("command",{command:cmd});assert.deepEqual(await group[1].activityOk("command",{command:cmd}),receipt);const after=await packets(group,receipt.revision,"running");assertOligarchPackets(after,count);assert.equal(after[0].view.revision,p[0].view.revision+1);const cash=Object.fromEntries(after[0].view.view.players.map(x=>[x.seat,x.cash]));assert.equal(cash[a],149900);assert.equal(cash[b],150100);assert.ok(after.every(x=>!x.view.view.offers?.length));return {transfer:100,exactReceipt:true,revision:receipt.revision};
  });
  if(strictIdle)await scenario("strict timer-free idle with authorization-only storage",async()=>{
   const before=await packets(group,0,"running");
   assert.equal(before[0].view.view.phase,"await_roll");
   assert.equal(before[0].view.view.remaining_ms,null,"Idle test requires no game deadline");
   const revision=before[0].view.revision, economic=economicSnapshot(before[0]);
   // Let already-enqueued projection notifications settle before measurement.
   await sleep(2000);
   const initial=await packets(group,revision,"running");assert.equal(initial[0].view.revision,revision);
   const initialPosts=postBudget(), start=await metricSnapshot(), startTime=performance.now();
   const end=startTime+strictIdle*1000;let samples=0;
   while(performance.now()<end){
    await sleep(Math.min(10000,Math.max(0,end-performance.now())));
    const p=await packets(group,revision,"running");assertOligarchPackets(p,count);
    assert.equal(p[0].view.revision,revision,"Idle revision changed");
    assert.equal(p[0].view.view.remaining_ms,null);assert.deepEqual(economicSnapshot(p[0]),economic);samples++;
   }
   const change=delta(start,await metricSnapshot());
   report.strictIdleEvidence={samples,seconds:strictIdle,elapsedMs:Math.round(performance.now()-startTime),revision,change,initialPosts,finalPosts:postBudget()};
   report.strictIdleEvidence.authorization=assertQuietIdle(change,{connections:clients.length,elapsedMs:report.strictIdleEvidence.elapsedMs});
   return report.strictIdleEvidence;
  });else skip("strict timer-free idle","--strict-idle-seconds 0");
  await scenario("same revision race and lost HTTP response using production dispatcher",async()=>{
   // Keep the natural dice-dependent scenario and its original assertions. Record
   // only bounded protocol diagnostics, never request bodies, tokens or private views.
   const diag=report.raceDiagnostics={step:"initial-packets"};
   const responseInfo=r=>r?{status:r.status,code:code(r),revision:Number.isSafeInteger(r.body?.revision)?r.body.revision:null}:null;
   let p=await packets();
   diag.postBudgetBefore=postBudget();
   if(freshRaceWindow){
    // Do not change the limiter or extend any game deadline. The selected
    // classic scenario has no active counter or auction at this point.
    assert.equal(p[0].view.view.phase,"await_roll");
    assert.equal(p[0].view.view.remaining_ms,null,"No active timer may be frozen for diagnostic wait");
    const revision=p[0].view.revision,started=Date.now();
    console.log("CONTROL: waiting 61 seconds before race to clear POST rate window");
    await sleep(61000);p=await packets(group,revision,"running");
    assert.equal(p[0].view.revision,revision,"Game advanced during diagnostic idle wait");
    diag.freshWindow={waitMs:Date.now()-started,postBudget:postBudget()};
   }
   let m=chooseOligarchMove(p);
   diag.step="race-select";diag.raceBefore={phase:p[0].view.view.phase,revision:p[0].view.revision,action:m?.action??null};
   assert.ok(m,"Race: no advertised progression command");
   const c=group[m.index],cmd1=command(p[m.index],m.action,m.payload),cmd2=command(p[m.index],m.action,m.payload);
   diag.step="race-http";
   const rr=await Promise.all([cmd1,cmd2].map(cmd=>c.activity("command",{command:cmd},{retryRateLimit:false})));
   diag.raceResponses=rr.map(responseInfo);
   assert.equal(rr.filter(r=>r.status===200).length,1,"Race: expected exactly one HTTP 200");
   assert.equal(rr.filter(r=>r.status===409).length,1,"Race: expected exactly one HTTP 409");
   diag.step="race-projection";
   p=await packets(group,rr.find(r=>r.status===200).body.revision);diag.raceAfter={phase:p[0].view.view.phase,revision:p[0].view.revision};assertOligarchPackets(p,count);
   diag.step="replay-select";
   m=chooseOligarchMove(p);if(!m){p=await packets(group,p[0].view.revision+1);m=chooseOligarchMove(p);}
   diag.replayBefore={phase:p[0].view.view.phase,revision:p[0].view.revision,action:m?.action??null};
   assert.ok(m,"Replay: no advertised progression command");
   const client=group[m.index],cmd=command(p[m.index],m.action,m.payload),sent=[];let committed=null,replayRequest=null,replayObservation=null;
   diag.replayClient=client.number;diag.postBudgetBeforeReplay=postBudget();
   const observeResponse=response=>{
    if(response.request()!==replayRequest)return;
    replayObservation=(async()=>{
     const body=await response.json().catch(()=>null);
     const retryAfter=Number(response.headers()["retry-after"]);
     return {...responseInfo({status:response.status(),body}),retryAfterSeconds:Number.isFinite(retryAfter)&&retryAfter>=0?retryAfter:null};
    })().catch(()=>null);
   };
   const intercept=async route=>{
    sent.push(route.request().postDataJSON());diag.interceptedRequests=sent.length;
    if(sent.length===1){const res=await route.fetch({timeout:15000});committed={status:res.status(),body:await res.json()};diag.firstResponse=responseInfo(committed);await route.abort("failed");}
    else {if(sent.length===2)replayRequest=route.request();await route.continue();}
   };
   diag.step="dispatcher";
   client.page.on("response",observeResponse);
   let result;
   try{
    await client.page.route("**/activity/command",intercept);
    try{result=await client.reliableCommand(cmd,dispatcherUrl);}finally{await client.page.unroute("**/activity/command",intercept);}
    // Passive observation of the second real HTTP response. No third request,
    // no changes to dispatcher, no synthetic response or retries introduced.
    diag.replayWireResponse=replayObservation?await Promise.race([replayObservation,sleep(2000).then(()=>null)]):null;
   }finally{client.page.off("response",observeResponse);}
   diag.postBudgetAfterReplay=postBudget();
   diag.step="replay-assertions";diag.dispatcherResponse=responseInfo(result);diag.interceptedRequests=sent.length;
   diag.exactEnvelope=sent.length===2&&isDeepStrictEqual(sent[0],sent[1]);
   diag.exactReceipt=!!committed&&!!result&&isDeepStrictEqual(result.body,committed.body);
   assert.equal(committed?.status,200,"Replay: intercepted first command did not return HTTP 200");
   assert.equal(result.status,200,"Replay: dispatcher did not recover committed receipt");
   assert.equal(sent.length,2,"Replay: expected exactly two requests");
   assert.ok(diag.exactEnvelope,"Replay: request envelope changed");
   assert.ok(diag.exactReceipt,"Replay: recovered receipt differs");
   diag.step="replay-projection";
   const after=await packets(group,result.body.revision);diag.replayAfter={phase:after[0].view.view.phase,revision:after[0].view.revision};assertOligarchPackets(after,count);
   assert.equal(after[0].view.revision,result.body.revision,"Replay: observed revision differs from committed receipt");
   diag.step="complete";return {oneRevisionRaceWinner:true,exactAutomaticReplay:true};
  });
  await scenario("non-owner disconnect, private state and active counter recovery",async()=>{
   let p=await packets();if(p[0].view.view.phase==="auction")p=await packets(group,p[0].view.revision+1);const index=p.findIndex(x=>permits(x,"counter_start"));assert.ok(index>=0,"No counter activation exposed");const r=await send(group[index],p[index],"counter_start");const before=await packets(group,r.revision);assertOligarchPackets(before,count);assert.equal(before[0].view.view.counter.status,"running");
   const c=players[1],old=(await snap(c)).activity_runtime.connection_id;await c.enableAutomaticReentry(reentryUrl);await c.closeSocket();await c.context.setOffline(true);const remaining=group.filter(x=>x!==c);const paused=await packets(remaining,before[0].view.revision+1,"paused");assert.ok(paused.every(x=>!x.view.actions.length));const budget=paused[0].view.view.remaining_ms;assert.ok(budget>0&&budget<=180000);await c.context.setOffline(false);await c.connect();assert.notEqual((await snap(c)).activity_runtime.connection_id,old);await until("automatic child reentry",async()=>{const s=await space(c);return s?.id===spaceId&&s.state==="joined";});const reentry=await c.finishAutomaticReentry();assert.ok(reentry.requests>=1&&reentry.requests<=4&&!reentry.failed);
   const after=await resumeIfPaused();equalAfterRecovery(before,after);assert.ok(after[0].view.view.remaining_ms>0&&after[0].view.view.remaining_ms<=budget);const stale=command(after[1],"roll");stale.controller_generation=before[1].view.controller_generation;const refused=await c.activity("command",{command:stale});assert.equal(refused.status,409);assert.equal(code(refused),"CONTROLLER_STALE");await mediaGroups(outsider?[group,[outsider]]:[group],"location");return {automaticReentry:true,remainingBudgetMs:budget,oldControllerRejected:true};
  });
  if(restart)await scenario("backend restart with preserved synthetic state and no repeated charge",async()=>{
   const before=await packets();const previous=await stats();report.restartMetrics={beforeStop:await metricSnapshot()};await stopServer(true);await Promise.all(clients.map(c=>c.closeSocket()));await startServer();report.restartMetrics.afterStart=await metricSnapshot();for(const c of clients){await c.openPage();await c.connect();}for(const c of group)await c.activityOk("space",{action:"join",space_id:spaceId,existing_only:true});const after=await resumeIfPaused();equalAfterRecovery(before,after);await outsiderCheck();await mediaGroups(outsider?[group,[outsider]]:[group],"location");return {sameActivity:true,previousProcess:previous,revision:after[0].view.revision};
  });else skip("backend restart","--no-restart");
  await scenario("bounded legal progression with per-revision economics",async()=>{let p=await packets(),n=0,waits=0;const latencies=[];while(n<moves){assertOligarchPackets(p,count);if(p[0].view.lifecycle==="completed")break;const m=chooseOligarchMove(p);if(!m){assert.equal(p[0].view.view.phase,"auction","No supported progression action; inspect report");assert.ok(++waits<=moves*2,"Too many deadline waits");p=await packets(group,p[0].view.revision+1);continue;}const started=performance.now();const r=await send(group[m.index],p[m.index],m.action,m.payload);p=await packets(group,r.revision);latencies.push(performance.now()-started);n++;}assertOligarchPackets(p,count);return {commands:n,deadlineWaits:waits,revision:p[0].view.revision,commandToCommonProjectionMs:latencySummary(latencies)};});
  if(soak)await scenario("bounded idle soak and projection consistency",async()=>{const start=await stats(),end=Date.now()+soak*1000;let samples=0;while(Date.now()<end){const p=await packets();assertOligarchPackets(p,count);samples++;await sleep(Math.min(10000,Math.max(0,end-Date.now())));}const after=await stats();return {samples,seconds:soak,transactions:after.transactions-start.transactions,syntheticWrites:after.writes-start.writes};});else skip("idle soak","--soak-seconds 0");
 }
 report.storage=await stats();report.finalMetrics=await metricSnapshot();report.status="passed";
}catch(e){report.status="failed";report.failedStage=stage;report.error=safeError(e);console.error(`FAIL ${stage}: ${report.error}`);process.exitCode=1;}
finally{if(browser)await browser.close().catch(()=>{});try{await stopServer();}catch(e){report.status="failed";report.cleanupError=safeError(e);process.exitCode=1;}if(!report.cleanupError)rmSync(temp,{recursive:true,force:true});report.finished=new Date().toISOString();writeFileSync(reportPath,JSON.stringify(report,null,2)+"\n");console.log(`Report: ${reportPath}`);}
