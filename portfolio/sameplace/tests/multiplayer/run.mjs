#!/usr/bin/env node
import assert from "node:assert/strict";
import {spawn, execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createServer} from "node:net";
import {randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {BrowserClient, until, code} from "./browser-client.mjs";
import {assertProjectionSet, chooseAction} from "./policy.mjs";

const root=fileURLToPath(new URL("../../../../",import.meta.url));
const here=fileURLToPath(new URL(".",import.meta.url));
const args=process.argv.slice(2);
const flag=name=>args.includes(name);
const option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const steps=Number(option("--moves","36"));
const soakSeconds=Number(option("--soak-seconds","0"));
const delay=Number(option("--delay-ms","500"));
const headed=flag("--headed");
const restart=!flag("--no-restart");
if(args.includes("--help")){
  console.log("Run from backend: uv run --locked --extra dev node ../portfolio/sameplace/tests/multiplayer/run.mjs [--headed] [--moves 36] [--delay-ms 500] [--soak-seconds 0] [--no-restart]");
  process.exit(0);
}
if(!Number.isInteger(steps)||steps<1||steps>120||!Number.isInteger(soakSeconds)||soakSeconds<0||soakSeconds>18000||!Number.isInteger(delay)||delay<0||delay>5000)throw new Error("Invalid bounds for --moves, --delay-ms or --soak-seconds");
for(let i=0;i<args.length;i++){
  if(["--moves","--delay-ms","--soak-seconds"].includes(args[i])){i++;continue;}
  if(!["--headed","--no-restart"].includes(args[i]))throw new Error(`Unknown option: ${args[i]}`);
}
const temp=mkdtempSync(join(tmpdir(),"sameplace-multiplayer-"));
const nonce=randomUUID().replaceAll("-","");
const reportDir=resolve(root,".tmp/sameplace-multiplayer");
mkdirSync(reportDir,{recursive:true});
const reportPath=join(reportDir,`report-${new Date().toISOString().replace(/[:.]/g,"-")}.json`);
let commit="unknown";try{commit=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();}catch{/* report still useful */}
const report={version:2,commit,started:new Date().toISOString(),mode:"real-asgi-browser-protocol-synthetic-store",clients:6,options:{steps,soakSeconds,delay,headed,restart},scenarios:[],limitations:["No production Firebase, Next.js UI, RTP/audio/video transmission or billing measurement. Real server media signaling only.","Local serializable transaction double, not Firestore emulator.","Rematch follows intentional sheet discard, not natural full-pool completion."]};
let browser, child, childExited, origin, port, clients=[];
let stage="bootstrap";
const key=fields=>({request_id:randomUUID().replaceAll("-",""),...fields});
const stateOf=async c=>(await c.state()).snapshot;
const spaceOf=async c=>(await stateOf(c))?.activity_runtime?.space;
const selfOf=s=>s?.people.find(p=>p.self);
const rosterMatches=(s,ids)=>Array.isArray(s?.predeal?.order)&&s.predeal.order.length===3&&JSON.stringify([...s.predeal.order].sort())===JSON.stringify([...ids].sort());
const now=()=>Date.now();
const safeError=error=>String(error.message??error).split("\n",1)[0].slice(0,240);
async function scenario(name,fn){
  stage=name;const start=now();
  console.log(`RUN  ${name}`);
  try{const evidence=await fn();report.scenarios.push({name,status:"passed",ms:now()-start,evidence:evidence??{}});console.log(`PASS ${name}`);}
  catch(error){report.scenarios.push({name,status:"failed",ms:now()-start,message:safeError(error)});throw error;}
}
async function freePort(){const s=createServer();await new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",ok);});const p=s.address().port;await new Promise(ok=>s.close(ok));return p;}
async function startServer(){
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>/^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LANG|LC_ALL|VIRTUAL_ENV|PATHEXT|COMSPEC)$/i.test(name)));
  env.PYTHONUTF8="1";env.PYTHONDONTWRITEBYTECODE="1";
  child=spawn(process.platform==="win32"?"python.exe":"python",[join(here,"server.py"),"--port",String(port),"--nonce",nonce,"--checkpoint",join(temp,"synthetic-store.json")],{cwd:join(root,"backend"),env,stdio:["ignore","ignore","inherit"],windowsHide:true});
  let spawnFailed=false;childExited=new Promise(resolve=>{child.once("exit",resolve);child.once("error",()=>{spawnFailed=true;resolve();});});
  await until("isolated server identity",async()=>{
    if(spawnFailed||child.exitCode!==null||child.signalCode!==null)throw new Error("Test server exited during startup (check backend uv environment)");
    try{const r=await fetch(`${origin}/__harness/health`,{headers:{"x-harness-nonce":nonce},signal:AbortSignal.timeout(1000)});const b=await r.json();return r.ok&&b.nonce===nonce&&b.kind==="sameplace-local-harness";}catch{return false;}
  },30000);
}
async function stopServer(force=false){if(!child)return;const proc=child,done=childExited;child=null;if(!proc.pid)return;if(proc.exitCode===null&&proc.signalCode===null)proc.kill(force?"SIGKILL":"SIGTERM");await Promise.race([done,sleep(6000)]);if(proc.exitCode===null&&proc.signalCode===null){proc.kill("SIGKILL");await Promise.race([done,sleep(3000)]);}if(proc.exitCode===null&&proc.signalCode===null)throw new Error("Test server did not stop");}
async function stats(){const r=await fetch(`${origin}/__harness/stats`,{headers:{"x-harness-nonce":nonce},signal:AbortSignal.timeout(5000)});assert.ok(r.ok);return r.json();}
async function allSnapshots(predicate,label){return until(label,async()=>{const s=await Promise.all(clients.map(stateOf));return s.every(predicate)?s:false;});}
async function mediaGroups(groups,mode){
  return until(`media signaling groups (${mode})`,async()=>{
    for(const group of groups){
      const states=await Promise.all(group.map(c=>c.state()));
      const ids=states.map(s=>selfOf(s.snapshot)?.id);
      if(ids.some(id=>!id))return false;
      for(let i=0;i<states.length;i++){
        const m=states[i].media,expected=ids.filter((_,j)=>j!==i).sort();
        if(!m?.joined||m.mode!==mode||JSON.stringify(m.peers.map(p=>p.id).sort())!==JSON.stringify(expected))return false;
      }
    }
    return true;
  });
}
async function waitSpace(c,predicate,label){return until(label,async()=>{const s=await spaceOf(c);return predicate(s)?s:false;});}
async function packets(group,aid,min=0,lifecycle){
  try{
    return await until(`common authorized revision (${lifecycle??"any"}, >=${min})`,async()=>{
      const p=await Promise.all(group.map(c=>c.fresh()));
      if(p.some(x=>!x||x.activity_id!==aid||x.view.revision<min||(lifecycle&&x.view.lifecycle!==lifecycle)))return false;
      if(p.some(x=>x.view.revision!==p[0].view.revision||x.view.lifecycle!==p[0].view.lifecycle))return false;
      return p;
    });
  }catch(error){
    report.projectionTimeout={expectedLifecycle:lifecycle??null,minimumRevision:min,clients:await Promise.all(group.map(async c=>{
      try{
        const s=await c.state(),runtime=s.snapshot?.activity_runtime,space=runtime?.space,p=s.packet;
        return {client:c.number,socketState:s.socketState,admission:space?.state??null,scopeMatches:space?.activity_id===aid,runtimeRevision:runtime?.revision??null,packetRuntimeRevision:p?.runtime_revision??null,packetMatches:p?.activity_id===aid,packetCode:p?.code??null,lifecycle:p?.view?.lifecycle??null,viewRevision:p?.view?.revision??null,memberCount:space?.members?.length??null,updates:s.updates,errors:s.errors.filter(x=>typeof x==="string"&&/^[A-Z_]{3,64}$/.test(x))};
      }catch{return {client:c.number,unavailable:true};}
    }))};
    throw error;
  }
}
function command(packet,action,payload){return key({activity_id:packet.activity_id,module:packet.view.module,expected_revision:packet.view.revision,controller_generation:packet.view.controller_generation,action,payload});}
function findMove(group,views,strategy="passout"){
  for(let i=0;i<group.length;i++){const action=chooseAction(views[i],strategy);if(action)return {client:group[i],packet:views[i],...action};}
  return null;
}
async function joinSpace(client,spaceId,existingOnly=false){
  return client.activityOk("space",{action:"join",space_id:spaceId,...(existingOnly?{existing_only:true}:{})});
}
async function validateOutsider(outsider,aid,spaceId){
  const r=await outsider.activity("view",{activity_id:aid});assert.ok([403,404].includes(r.status),`Outsider view unexpectedly returned ${r.status}`);
  const j=await outsider.activity("space",{action:"join",space_id:spaceId});assert.ok([403,404].includes(j.status));
  assert.equal((await outsider.state()).updates,0,"An outsider received activity updates");
}
try{
  const requireHost=createRequire(join(root,"frontend/package.json"));
  const {chromium}=requireHost("@playwright/test");
  const ts=requireHost("typescript");
  function browserModule(relative){
    const source=readFileSync(join(root,"portfolio/sameplace/frontend/src",relative),"utf8");
    const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ESNext},reportDiagnostics:true});
    assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
    return "data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64");
  }
  const dispatcherUrl=browserModule("activities/reliable-command.ts"),reentryUrl=browserModule("social/activity-reentry.ts");
  port=await freePort();origin=`http://127.0.0.1:${port}`;
  await startServer();
  browser=await chromium.launch({headless:!headed,args:["--disable-background-timer-throttling","--disable-renderer-backgrounding"]});
  for(let i=1;i<=6;i++) clients.push(await BrowserClient.create(browser,origin,nonce,i));
  const [owner,b,c,d,e,outsider]=clients, players=[owner,b,c], group=[owner,b,c,d,e];
  let module, spaceId, aid, roster;
  await scenario("six isolated accounts and real room admission",async()=>{
    await owner.ok("/rooms",key({slug:"harness-room",name:"Harness room",capacity:6}));
    for(const guest of clients.slice(1)){
      const room=await owner.ok("/rooms/harness-room");
      const invitation=await owner.ok("/rooms/harness-room/invite",key({version:room.version,target_kind:"uid",target:guest.uid}));
      await guest.ok("/redeem",key({token:invitation.invitation_token}));
    }
    for(const client of clients)await client.connect();
    const s=await allSnapshots(x=>x?.people.length===6,"six joined lounge participants");
    assert.equal(new Set(s.map(x=>selfOf(x).id)).size,6);
    assert.ok(s.every(x=>x.people.every(p=>p.location==="lounge")));
    await mediaGroups([clients],"location");
    const status=await owner.activityOk("status",{});
    const m=status.modules.find(x=>x.module_id==="preferans");assert.ok(m,"Preferans manifest unavailable");
    module=Object.fromEntries(["module_id","module_version","contract_version","state_schema_version","rules_schema_version"].map(k=>[k,m[k]]));
    return {participants:6,mediaSignalingPeersPerClient:5};
  });
  await scenario("invitation, decline, organizer last, isolated entry",async()=>{
    const recipients=await Promise.all(clients.slice(1).map(async x=>selfOf(await stateOf(x)).id));
    const r=await owner.activityOk("space",{action:"invite",module,recipients,isolate:true});spaceId=r.space.id;
    await Promise.all(clients.map(x=>waitSpace(x,s=>s?.id===spaceId&&s.state==="invited","invitation received")));
    await outsider.activityOk("space",{action:"answer",space_id:spaceId,accept:false});
    for(const guest of group.slice(1)){await guest.activityOk("space",{action:"answer",space_id:spaceId,accept:true});await waitSpace(guest,s=>s?.state==="joined","acceptance confirmed");}
    const before=await stateOf(b);assert.equal(before.people.filter(x=>x.location==="table").length,4);assert.equal(before.activity_runtime.space.activity_id,null);
    assert.equal((await spaceOf(owner)).state,"invited");
    await owner.activityOk("space",{action:"answer",space_id:spaceId,accept:true});
    await waitSpace(owner,s=>s?.members.length===5,"five admitted participants");
    roster=await Promise.all(players.map(async x=>selfOf(await stateOf(x)).id));
    const s=await spaceOf(owner);
    await owner.activityOk("space",{action:"seat_roster",space_id:spaceId,seat_revision:s.predeal.revision,seat_roster:roster});
    await waitSpace(owner,s=>rosterMatches(s,roster),"authoritative seats");
    const ready=await spaceOf(owner);roster=ready.predeal.order;
    await allSnapshots(x=>x?.people.filter(p=>p.location==="table").length===5,"five independently entered before start");
    await until("declined invitation cleared",async()=>!(await spaceOf(outsider)));
    await mediaGroups([group,[outsider]],"location");
    return {admitted:5,declined:1,canonicalSeats:3,mediaSwitchedOnAcceptance:true};
  });
  await scenario("preparation disconnect and existing-only reentry",async()=>{
    const old=(await stateOf(b)).activity_runtime.connection_id;
    await b.closeSocket();await b.context.setOffline(true);
    await until("remaining participants see departure",async()=>(await spaceOf(owner))?.members.length===4);
    await b.context.setOffline(false);await b.connect();assert.notEqual((await stateOf(b)).activity_runtime.connection_id,old);
    await joinSpace(b,spaceId,true);await waitSpace(owner,s=>s?.members.length===5,"restored preparation membership");
    // Departure invalidates old roster; restore it by the actual consented roster command.
    const s=await spaceOf(owner);
    if(!rosterMatches(s,roster))await owner.activityOk("space",{action:"seat_roster",space_id:spaceId,seat_revision:s.predeal.revision,seat_roster:roster});
    await waitSpace(owner,s=>rosterMatches(s,roster),"restored canonical roster");
    assert.equal((await stateOf(b)).people.filter(p=>p.location==="table").length,5);
    await mediaGroups([group,[outsider]],"location");
    return {sameSpace:true};
  });
  async function startParty(){
    const s=await spaceOf(owner);roster=s.predeal.order;
    const r=await owner.activityOk("create",{command:key({module,config:{dealer:s.predeal.dealer,parameters:{pool_target:20}},participants:roster,spectator_mode:"public_board",game_master:null})});
    const id=r.activity_id;assert.ok(id);return id;
  }
  await scenario("atomic game start, spectator and outsider privacy",async()=>{
    aid=await startParty();const p=await packets(group,aid,0,"running");assertProjectionSet(p);
    assert.ok(p.slice(0,3).every(x=>x.view.role==="player"&&x.view.view.hand?.length===10));
    assert.ok(p.slice(3).every(x=>x.view.role==="spectator"));
    await allSnapshots(s=>s?.people.filter(x=>x.location==="table").length===5,"five table participants");
    await mediaGroups([group,[outsider]],"location");
    await validateOutsider(outsider,aid,spaceId);
    const forged=await d.activity("command",{command:command(p[0],"pass",{})});
    assert.equal(forged.status,403,"Observer must not use another player controller");
    return {revision:p[0].view.revision,players:3,spectators:2,mediaIsolation:true};
  });
  await scenario("simultaneous commands and exact receipt replay",async()=>{
    const p=await packets(group,aid,0,"running"), m=findMove(group,p);assert.ok(m);
    const first=command(m.packet,m.action,m.payload),second=command(m.packet,m.action,m.payload);
    const responses=await Promise.all([first,second].map(cmd=>m.client.activity("command",{command:cmd},{retryRateLimit:false})));
    const wins=responses.map((x,i)=>x.status===200?i:-1).filter(i=>i>=0);assert.equal(wins.length,1,"Exactly one same-revision command must succeed");
    const loss=responses[1-wins[0]];assert.equal(loss.status,409,`Expected conflict, got ${loss.status} ${code(loss)}`);
    const winning=[first,second][wins[0]], receipt=responses[wins[0]].body;
    const after=await packets(group,aid,receipt.revision,"running");assertProjectionSet(after);assert.equal(receipt.revision,m.packet.view.revision+1);
    const replay=await m.client.activityOk("command",{command:winning});assert.deepEqual(replay,receipt);
    return {committed:1,replayed:1,revision:receipt.revision};
  });
  await scenario("committed action with lost HTTP response",async()=>{
    const p=await packets(group,aid,0,"running"),m=findMove(group,p);assert.ok(m);
    const cmd=command(m.packet,m.action,m.payload);let committed=null;
    const sent=[];
    const intercept=async route=>{
      sent.push(route.request().postDataJSON());
      if(sent.length===1){const r=await route.fetch({timeout:15000});committed={status:r.status(),body:await r.json()};await route.abort("failed");}
      else await route.continue();
    };
    await m.client.page.route("**/activity/command",intercept);
    let result;
    try{result=await m.client.reliableCommand(cmd,dispatcherUrl);}finally{await m.client.page.unroute("**/activity/command",intercept);}
    assert.equal(committed?.status,200,"Server must commit before the response is lost");
    assert.equal(result.status,200,"Production dispatcher must recover the receipt");
    assert.equal(sent.length,2,"Exactly one automatic replay");assert.deepEqual(sent[0],sent[1]);assert.deepEqual(sent[0].command,cmd);
    assert.deepEqual(result.body,committed.body);assert.equal(result.body.revision,m.packet.view.revision+1);
    const after=await packets(group,aid,result.body.revision,"running");assertProjectionSet(after);
    assert.equal(after[0].view.revision,result.body.revision);
    return {committed:1,duplicateWrites:0,automaticReplay:1,sameRequestId:true,revision:result.body.revision};
  });
  await scenario("production dispatcher recovers explicit transient 503 before commit",async()=>{
    const p=await packets(group,aid,0,"running"),m=findMove(group,p);assert.ok(m);
    const cmd=command(m.packet,m.action,m.payload),sent=[];
    const intercept=async route=>{
      sent.push(route.request().postDataJSON());
      if(sent.length===1)await route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({detail:"ACTIVITY_UNAVAILABLE"})});
      else await route.continue();
    };
    await m.client.page.route("**/activity/command",intercept);
    let result;
    try{result=await m.client.reliableCommand(cmd,dispatcherUrl);}finally{await m.client.page.unroute("**/activity/command",intercept);}
    assert.equal(result.status,200);assert.equal(sent.length,2);assert.deepEqual(sent[0],sent[1]);
    assert.equal(result.body.revision,m.packet.view.revision+1);
    const after=await packets(group,aid,result.body.revision,"running");assertProjectionSet(after);assert.equal(after[0].view.revision,result.body.revision);
    return {automaticReplay:1,committed:1,revision:result.body.revision};
  });
  async function recoverPlayer(client){
    const before=await packets(group,aid,0,"running");
    const index=group.indexOf(client),original=before[index].view.view.hand;
    await client.enableAutomaticReentry(reentryUrl);
    await client.closeSocket();await client.context.setOffline(true);
    const remaining=group.filter(x=>x!==client);
    const paused=await packets(remaining,aid,before[0].view.revision+1,"paused");
    assert.ok(paused.every(p=>p.view.actions.length===0));
    await sleep(delay);await client.context.setOffline(false);await client.connect();
    const after=await packets(group,aid,paused[0].view.revision+1,"running");assertProjectionSet(after);
    assert.deepEqual(after[index].view.view.hand,original,"Private hand changed during reconnect");assert.deepEqual(after[index].view.view.score,before[index].view.view.score,"Score changed during reconnect");
    assert.notEqual(after[index].view.controller_generation,before[index].view.controller_generation,"Controller generation must change");
    const stale=command(after[index],"pass",{});stale.controller_generation=before[index].view.controller_generation;
    const refused=await client.activity("command",{command:stale});assert.equal(refused.status,409,"Old controller generation must be rejected");
    const reentry=await client.finishAutomaticReentry();assert.ok(reentry.requests>=1&&reentry.requests<=4&&!reentry.failed,"Production ActivityReentry must recover automatically");
    await mediaGroups([group,[outsider]],"location");
    return {sameActivity:true,handPreserved:true,automaticReentry:true,reentryRequests:reentry.requests,revision:after[0].view.revision};
  }
  await scenario("player socket loss, technical pause and resume",()=>recoverPlayer(b));
  await scenario("organizer socket loss, technical pause and resume",()=>recoverPlayer(owner));
  await scenario("browser page reload and saved game reentry",async()=>{
    const before=await packets(group,aid,0,"running");
    await c.closeSocket();await packets(group.filter(x=>x!==c),aid,before[0].view.revision+1,"paused");
    await c.openPage();await c.connect();await joinSpace(c,spaceId);
    const after=await packets(group,aid,before[0].view.revision+2,"running");assertProjectionSet(after);assert.deepEqual(after[2].view.view.hand,before[2].view.view.hand);
    await mediaGroups([group,[outsider]],"location");
    return {sameActivity:true,manualProtocolReentry:true};
  });
  if(restart)await scenario("backend process restart with durable synthetic checkpoint",async()=>{
    const before=await packets(group,aid,0,"running");const previousStats=await stats();
    // Stop the isolated Python process, preserving only the synthetic store file.
    await stopServer(true);await Promise.all(clients.map(x=>x.closeSocket()));await startServer();
    for(const client of clients){await client.openPage();await client.connect();}
    for(const client of group)await joinSpace(client,spaceId);
    const after=await packets(group,aid,before[0].view.revision+1,"running");assertProjectionSet(after);
    for(let i=0;i<3;i++){assert.deepEqual(after[i].view.view.hand,before[i].view.view.hand);assert.deepEqual(after[i].view.view.score,before[i].view.view.score);}
    await mediaGroups([group,[outsider]],"location");
    return {sameActivity:true,previousProcess:previousStats,handAndScorePreserved:true};
  });
  else report.scenarios.push({name:"backend restart",status:"skipped",reason:"--no-restart"});
  await scenario("automated legal moves with per-revision consistency checks",async()=>{
    let p=await packets(group,aid,0,"running"),moves=0,revisionConflicts=0;
    const initialSettled=p[0].view.view.score?.settled_rounds??0;
    for(let i=0;i<steps;i++){
      let m=findMove(group,p);
      if(!m){p=await packets(group,aid,p[0].view.revision+1,"running");m=findMove(group,p);}
      assert.ok(m,"No legal progression action exposed by server");
      const cmd=command(m.packet,m.action,m.payload);
      // Deterministic response delay, not a claim of physical network latency.
      if(delay&&i%4===0)await m.client.page.route("**/activity/command",async route=>{const response=await route.fetch({timeout:15000});await sleep(delay);await route.fulfill({response});},{times:1});
      const response=await m.client.activity("command",{command:cmd});
      if(response.status===409&&["STALE_VERSION","DEADLINE_EXPIRED","RETRY_REALTIME"].includes(code(response))){
        assert.ok(++revisionConflicts<=5,"Too many command revision conflicts");
        p=await packets(group,aid,m.packet.view.revision+1,"running");i--;continue;
      }
      assert.equal(response.status,200,`Legal action ${m.action} rejected: ${response.status} ${code(response)}`);
      p=await packets(group,aid,response.body.revision,"running");assertProjectionSet(p);moves++;
    }
    const settled=(p[0].view.view.score?.settled_rounds??0)-initialSettled;
    if(steps>=36)assert.ok(settled>=1,"Default progression did not settle a full deal");
    return {moves,settledRounds:settled,revisionConflicts,finalRevision:p[0].view.revision};
  });
  if(soakSeconds)await scenario("bounded room/game idle soak",async()=>{
    const before=await stats();const deadline=now()+soakSeconds*1000;
    let samples=0;
    while(now()<deadline){const p=await packets(group,aid,0,"running");assertProjectionSet(p);assert.ok((await outsider.state()).socketState===1);samples++;await sleep(Math.min(10000,Math.max(0,deadline-now())));}
    const after=await stats();return {seconds:soakSeconds,samples,transactionDelta:after.transactions-before.transactions,writeDelta:after.writes-before.writes};
  });
  else report.scenarios.push({name:"idle soak",status:"skipped",reason:"--soak-seconds 0"});
  await scenario("finish and rematch without reusing previous session",async()=>{
    const p=await packets(group,aid,0,"running");const priorAid=aid;
    const m=p[0];assert.ok(m.view.actions.some(a=>a.action==="sheet_discard"),"No sheet-discard action at current phase");
    await owner.activityOk("command",{command:command(m,"sheet_discard",{confirm:true})});
    let done=await packets(group,aid,m.view.revision+1);if(done[0].view.lifecycle==="final_review"){
      await owner.activityOk("intent",{command:key({activity_id:aid,expected_revision:done[0].view.revision,action:"review_confirm"})});
      done=await packets(group,aid,done[0].view.revision+1,"completed");
    }
    assert.equal(done[0].view.lifecycle,"completed");
    const oldResult=await owner.activityOk("result",{activity_id:priorAid});
    for(const client of group.slice(1))await client.activityOk("space",{action:"again",space_id:spaceId,expected_activity_id:aid});
    await owner.activityOk("space",{action:"restart",space_id:spaceId,expected_activity_id:aid});
    const prep=await waitSpace(owner,s=>s?.activity_id===null,"rematch setup");
    await allSnapshots(s=>s?.people.filter(p=>p.location==="table").length===5,"rematch retains table location");
    await mediaGroups([group,[outsider]],"location");
    if(!rosterMatches(prep,roster))await owner.activityOk("space",{action:"seat_roster",space_id:spaceId,seat_revision:prep.predeal.revision,seat_roster:roster});
    await waitSpace(owner,s=>rosterMatches(s,roster),"rematch roster");
    aid=await startParty();assert.notEqual(aid,priorAid);assertProjectionSet(await packets(group,aid,0,"running"));
    // Organizer retains scoped historical access after rematch.
    const result=await owner.activityOk("result",{activity_id:priorAid});
    assert.deepEqual(result,oldResult,"Previous completed result changed during rematch");
    return {newActivity:true,oldResultPreserved:true,termination:"sheet_discard"};
  });
  await scenario("explicit spectator leave remains outside the game",async()=>{
    await d.activityOk("space",{action:"leave",space_id:spaceId});
    await until("spectator returns to lounge",async()=>{const s=await stateOf(d);return selfOf(s)?.location==="lounge"&&!s.activity_runtime.space;});
    await validateOutsider(outsider,aid,spaceId);
    const p=await packets([owner,b,c,e],aid,0,"running");assertProjectionSet(p);
    await mediaGroups([[owner,b,c,e],[d,outsider]],"location");
    return {gameContinues:true,mediaIsolation:true};
  });
  report.storage=await stats();report.status="passed";
}catch(error){report.status="failed";report.failedStage=stage;report.error=safeError(error);console.error(`FAIL ${stage}: ${report.error}`);process.exitCode=1;}
finally{
  if(browser)await browser.close().catch(()=>{});
  try{await stopServer();}catch(error){report.status="failed";report.cleanupError=String(error.message);process.exitCode=1;}
  if(!report.cleanupError)rmSync(temp,{recursive:true,force:true});
  report.finished=new Date().toISOString();writeFileSync(reportPath,JSON.stringify(report,null,2)+"\n");console.log(`Report: ${reportPath}`);
}
