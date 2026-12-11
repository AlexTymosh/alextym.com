#!/usr/bin/env node
// Opt-in local acceptance. Real ASGI signaling and MeshProvider, synthetic accounts/devices/store.
import assert from "node:assert/strict";
import {spawn, execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createServer} from "node:net";
import {randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {BrowserClient, until} from "./browser-client.mjs";
import {musicOnly,musicWithAv,guestCutover,ownerCutover,musicReturned,passiveMusic,lostTransport} from "./music-rtp-acceptance.mjs";

const root=fileURLToPath(new URL("../../../../",import.meta.url));
const here=fileURLToPath(new URL(".",import.meta.url));
const args=process.argv.slice(2);
if(args.includes("--help")){console.log("From backend: uv run --extra dev node ../portfolio/sameplace/tests/multiplayer/rtp-acceptance.mjs [--headed] [--music]");process.exit(0);}
assert.ok(args.every(x=>x==="--headed"||x==="--music"),"Unknown argument");
const musicMode=args.includes("--music");
const temp=mkdtempSync(join(tmpdir(),"sameplace-multiplayer-"));
const compiled=join(temp,"compiled");mkdirSync(compiled);
const nonce=randomUUID().replaceAll("-","");
const reportDir=resolve(root,".tmp/sameplace-rtp");mkdirSync(reportDir,{recursive:true});
const reportPath=join(reportDir,`report-${new Date().toISOString().replace(/[:.]/g,"-")}.json`);
const report={version:1,mode:musicMode?"real-asgi-mesh-mixed-music":"real-asgi-mesh-virtual-devices",started:new Date().toISOString(),status:"running",scenarios:[],limitations:["Synthetic identities and storage; real local ASGI HTTP/WebSocket and browser WebRTC.","No Next.js UI, production authentication, TURN, WAN or hosted acceptance.","RTP byte growth is sampled, not a packet capture. Closed peer and ended tracks establish local teardown, not a guarantee about packets already in flight.","No end-to-end SLO claim; elapsed times include HTTP, observation and sampling overhead."]};
if(musicMode)report.limitations.push("Legacy path is exercised by suppressing capability discovery on one current client, not by running an older build.","Test-only selected HTML audio and FFT observer; no React audio sink, shared controller, real files, or production authorization.");
let browser, server, exited, origin, clients=[];
const key=fields=>({request_id:randomUUID().replaceAll("-",""),...fields});
const self=s=>s?.people.find(p=>p.self)?.id;
async function scenario(name,fn){const start=Date.now();console.log(`RUN ${name}`);try{const evidence=await fn();report.scenarios.push({name,status:"passed",ms:Date.now()-start,evidence:evidence??{}});console.log(`PASS ${name}`);}catch(error){report.scenarios.push({name,status:"failed",ms:Date.now()-start,message:String(error.message??error).split("\n")[0].slice(0,240)});throw error;}}
async function port(){const socket=createServer();await new Promise((ok,fail)=>{socket.once("error",fail);socket.listen(0,"127.0.0.1",ok);});const p=socket.address().port;await new Promise(ok=>socket.close(ok));return p;}
async function startServer(p){
  const env=Object.fromEntries(Object.entries(process.env).filter(([n])=>/^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LANG|LC_ALL|VIRTUAL_ENV|PATHEXT|COMSPEC)$/i.test(n)));
  env.PYTHONUTF8="1";env.PYTHONDONTWRITEBYTECODE="1";
  // Only the isolated test process receives the feature flag.
  env.SAMEPLACE_MUSIC_LAYOUT_ENABLED=musicMode?"true":"false";
  server=spawn(process.platform==="win32"?"python.exe":"python",[join(here,"server.py"),"--port",String(p),"--nonce",nonce,"--checkpoint",join(temp,"synthetic-store.json")],{cwd:join(root,"backend"),env,stdio:["ignore","ignore","inherit"],windowsHide:true});
  let failed=false;exited=new Promise(ok=>{server.once("exit",ok);server.once("error",()=>{failed=true;ok();});});
  await until("isolated ASGI server",async()=>{if(failed||server.exitCode!==null||server.signalCode!==null)throw Error("Local ASGI server exited");try{const r=await fetch(`${origin}/__harness/health`,{headers:{"x-harness-nonce":nonce},signal:AbortSignal.timeout(1000)});const b=await r.json();return r.ok&&b.nonce===nonce&&b.kind==="sameplace-local-harness";}catch{return false;}},30000);
}
async function stopServer(){if(!server?.pid)return;if(server.exitCode===null&&server.signalCode===null)server.kill();await Promise.race([exited,sleep(6000)]);if(server.exitCode===null&&server.signalCode===null){server.kill("SIGKILL");await Promise.race([exited,sleep(3000)]);}if(server.exitCode===null&&server.signalCode===null)throw Error("Local server did not stop");}
async function meshClient(number){
  const c=await BrowserClient.create(browser,origin,nonce,number);clients.push(c);
  await c.context.grantPermissions(["camera","microphone"],{origin});
  await c.context.route(`${origin}/__rtp_modules/**`,route=>{
    const path=new URL(route.request().url()).pathname;
    const name=path.split("/").at(-1).replace(/\.js$/,"");
    if(!["mesh","types","effects","video-policy","scope-fence","music-quality"].includes(name))return route.abort();
    return route.fulfill({contentType:"text/javascript",path:join(compiled,name+".js")});
  });
  await c.page.evaluate(async ({url,legacy})=>{
    const {MeshProvider}=await import(url),h=window.harness;
    const parseMedia=(await import(new URL("types.js",url).href)).parseMedia;
    h.parseMedia=(frame,meeting)=>{if(legacy&&frame.type==="media.state"){const {track_layout_max:ignored,...old}=frame;return parseMedia(old,meeting);}return parseMedia(frame,meeting);};
    h.mesh=new MeshProvider(v=>{h.meshView=v;});h.saved=new Map();h.captureCalls=0;
    const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia=(...args)=>{h.captureCalls++;return original(...args);};
    h.rtp=async id=>{const l=h.mesh.links.get(id),out={audio:0,video:0};if(!l||l.closed)return out;for(const [t,role] of l.roles){if(role==="music")continue;const stats=await t.receiver.getStats();stats.forEach(r=>{if(r.type==="inbound-rtp")out[role==="voice"?"audio":"video"]+=r.bytesReceived??0;});}return out;};
  },{url:`${origin}/__rtp_modules/mesh.js`,legacy:musicMode&&number===4});
  return c;
}
async function state(c){return (await c.state()).snapshot;}
async function id(c){return self(await state(c));}
async function groups(parts){
  await until("authoritative scopes and exact connected mesh groups",async()=>{
    for(const group of parts){const ids=await Promise.all(group.map(id));if(ids.some(x=>!x))return false;for(let i=0;i<group.length;i++){
      const c=group[i],expected=ids.filter((_,j)=>i!==j).sort();const s=await c.state();if(!s.media?.joined||s.media.scope_revision!==s.snapshot?.sequence||JSON.stringify(s.media.peers.map(p=>p.id).sort())!==JSON.stringify(expected))return false;
      if(!await c.page.evaluate(expected=>{const h=window.harness;return JSON.stringify(Array.from(h.mesh.links.keys()).sort())===JSON.stringify(expected)&&expected.every(id=>h.meshView.connections[id]==="connected");},expected))return false;
    }}return true;
  },45000);
}
async function capture(c){await c.page.evaluate(async()=>{const h=window.harness;await h.mesh.toggle("audio");await h.mesh.toggle("video");h.initialTracks=h.meshView.local?.getTracks()??[];if(h.initialTracks.length!==2||h.captureCalls!==2)throw Error("Virtual capture failed");});}
async function sameTracks(group){for(const c of group)assert.ok(await c.page.evaluate(()=>{const h=window.harness;return h.captureCalls===2&&h.initialTracks.length===2&&h.initialTracks.every(t=>t.readyState==="live"&&h.meshView.local?.getTracks().includes(t));}),"Unexpected recapture or stopped local track");}
async function rtp(parts){const started=Date.now(),pairs=[];for(const group of parts){for(const c of group){for(const peer of group){if(c!==peer)pairs.push([c,await id(peer)]);}}}const read=()=>Promise.all(pairs.map(([c,peer])=>c.page.evaluate(peer=>window.harness.rtp(peer),peer)));const base=await read();let last;await until("real inbound audio and video RTP growth",async()=>{last=await read();return last.every((v,i)=>v.audio>base[i].audio&&v.video>base[i].video);},25000);return {sampleElapsedMs:Date.now()-started,directions:pairs.length,minAudioBytes:Math.min(...last.map((v,i)=>v.audio-base[i].audio)),minVideoBytes:Math.min(...last.map((v,i)=>v.video-base[i].video))};}
async function saveLink(c,peer,label){await c.page.evaluate(({peer,label})=>{const h=window.harness,l=h.mesh.links.get(peer);if(!l||l.closed||l.remote.getTracks().length!==2)throw Error("Missing established media link");h.saved.set(label,{link:l,tracks:l.remote.getTracks(),id:peer});},{peer:await id(peer),label});}
async function closed(c,label){assert.ok(await c.page.evaluate(label=>{const h=window.harness,s=h.saved.get(label);return s.link.closed&&s.link.pc.signalingState==="closed"&&s.tracks.every(t=>t.readyState==="ended")&&!h.mesh.links.has(s.id)&&!h.meshView.remote[s.id];},label),"Former peer not fully closed");}
async function retained(c,label){assert.ok(await c.page.evaluate(label=>{const h=window.harness,s=h.saved.get(label);return h.mesh.links.get(s.id)===s.link&&!s.link.closed;},label),"Unrelated pair was replaced");}
async function move(c,action,fields){const s=await state(c),local=s.local_chat,cmd=key(fields);assert.equal(s.media_scope.location_id,local.location_id);cmd.transition={request_id:cmd.request_id,meeting_id:s.meeting_id,connection_id:local.connection_id,membership_id:local.membership_id,location_id:local.location_id};return {command:cmd,result:await c.ok(`/rooms/harness-room/location/${action}`,cmd)};}
try{
  report.commit=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();
  report.dirty=!!execFileSync("git",["status","--porcelain"],{cwd:root,encoding:"utf8"}).trim();
  const requireHost=createRequire(join(root,"frontend/package.json"));
  const {chromium}=requireHost("@playwright/test");
  execFileSync(process.execPath,[requireHost.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","ES2020","--lib","ES2020,DOM,DOM.Iterable","--skipLibCheck","--outDir",compiled,join(root,"portfolio/sameplace/frontend/src/media/mesh.ts")],{stdio:"inherit"});
  const p=await port();origin=`http://127.0.0.1:${p}`;await startServer(p);
  browser=await chromium.launch({headless:!args.includes("--headed"),args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--disable-background-timer-throttling","--disable-renderer-backgrounding",...(musicMode?["--autoplay-policy=no-user-gesture-required","--mute-audio"]:[])]});
  let a,b,c,d,proposal,accepted;
  await scenario("four independent contexts and real bidirectional lounge RTP",async()=>{
    [a,b,c,d]=await Promise.all([1,2,3,4].map(meshClient));
    await a.ok("/rooms",key({slug:"harness-room",name:"RTP acceptance",capacity:4}));
    for(const guest of [b,c,d]){const room=await a.ok("/rooms/harness-room");const invite=await a.ok("/rooms/harness-room/invite",key({version:room.version,target_kind:"uid",target:guest.uid}));await guest.ok("/redeem",key({token:invite.invitation_token}));}
    for(const client of [a,b,c,d])await client.connect();
    await groups([[a,b,c,d]]);
    const music=musicMode?await musicOnly(a,b,c,d):null;
    if(!musicMode)for(const client of [a,b,c,d])assert.ok(await client.page.evaluate(()=>{const h=window.harness;return !h.mesh.musicScope()&&!h.meshView.state?.track_layout_max&&Array.from(h.mesh.links.values()).every(l=>l.layout===1&&l.pc.getTransceivers().length===2)&&!Object.keys(h.meshView.remoteMusic??{}).length;}),"Flag-off media must remain two-track");
    for(const client of [a,b,c,d])await capture(client);
    const av=await rtp([[a,b,c,d]]);return musicMode?{...av,music}:av;
  });
  if(musicMode)await scenario("selected music stop and resume during real AV",()=>musicWithAv(a,b));
  await scenario("individual entry: gossip invite does not move organizer or alter lounge RTP",async()=>{
    await saveLink(c,d,"unrelated");await saveLink(d,c,"unrelated");await saveLink(b,a,"oldA");await saveLink(a,b,"oldB");await saveLink(b,c,"oldC");await saveLink(c,b,"oldB");await saveLink(b,d,"oldD");await saveLink(d,b,"oldB");
    proposal=(await move(a,"propose",{location:"gossip",role:"visit",recipients:[await id(b)]})).result.id;
    await groups([[a,b,c,d]]);await sameTracks([a,b,c,d]);return rtp([[a,b,c,d]]);
  });
  await scenario("guest cutover closes old pairs while unrelated lounge RTP continues",async()=>{
    accepted=await move(b,"answer",{proposal_id:proposal,accept:true});await groups([[a,c,d],[b]]);
    for(const [client,label] of [[b,"oldA"],[a,"oldB"],[b,"oldC"],[c,"oldB"],[b,"oldD"],[d,"oldB"]])await closed(client,label);
    await retained(c,"unrelated");await retained(d,"unrelated");await sameTracks([a,b,c,d]);
    const music=musicMode?await guestCutover(b):null;const av=await rtp([[a,c,d]]);return musicMode?{...av,music}:av;
  });
  await scenario("organizer joins separately; both groups receive real RTP",async()=>{
    await saveLink(a,c,"oldC");await saveLink(c,a,"oldA");await saveLink(a,d,"oldD");await saveLink(d,a,"oldA");
    await move(a,"answer",{proposal_id:proposal,accept:true});await groups([[a,b],[c,d]]);
    for(const [client,label] of [[a,"oldC"],[c,"oldA"],[a,"oldD"],[d,"oldA"]])await closed(client,label);
    await retained(c,"unrelated");await retained(d,"unrelated");await sameTracks([a,b,c,d]);
    const music=musicMode?await ownerCutover(a):null;const av=await rtp([[a,b],[c,d]]);return musicMode?{...av,music}:av;
  });
  await scenario("return to lounge; replay does not move a second time",async()=>{
    await saveLink(a,b,"privateB");await saveLink(b,a,"privateA");
    const departure=await move(b,"move",{location:"lounge"});await groups([[b,c,d],[a]]);await closed(a,"privateB");await closed(b,"privateA");
    await b.ok("/rooms/harness-room/location/move",departure.command);
    await b.ok("/rooms/harness-room/location/answer",accepted.command);
    const requestId=key({}).request_id;const stale={...accepted.command,request_id:requestId,transition:{...accepted.command.transition,request_id:requestId}};
    const denied=await b.request("/rooms/harness-room/location/answer",stale);assert.equal(denied.status,409);
    await groups([[b,c,d],[a]]);
    await move(a,"move",{location:"lounge"});await groups([[a,b,c,d]]);await retained(c,"unrelated");await retained(d,"unrelated");await sameTracks([a,b,c,d]);
    const music=musicMode?await musicReturned(a,b):null;const av=await rtp([[a,b,c,d]]);return musicMode?{...av,music}:av;
  });
  await scenario("game preparation uses real child scope before game start",async()=>{
    const status=await a.activityOk("status",{}),manifest=status.modules.find(m=>m.module_id==="preferans");assert.ok(manifest,"Missing Preferans manifest");
    const module=Object.fromEntries(["module_id","module_version","contract_version","state_schema_version","rules_schema_version"].map(k=>[k,manifest[k]]));
    async function activity(client,fields){const s=await state(client),local=s.local_chat;assert.equal(s.media_scope.location_id,local.location_id);return client.activityOk("space",{...fields,transition:{request_id:key({}).request_id,meeting_id:s.meeting_id,connection_id:local.connection_id,membership_id:local.membership_id,location_id:local.location_id}});}
    const child=(await activity(a,{action:"invite",module,recipients:[await id(b),await id(c)],isolate:true})).space.id;
    for(const client of [a,b,c])await until("invitation delivered",async()=>{const space=(await state(client)).activity_runtime?.space;return space?.id===child&&space.state==="invited";});
    await groups([[a,b,c,d]]);await saveLink(c,d,"stillLounge");await saveLink(d,c,"stillLounge");
    await activity(b,{action:"answer",space_id:child,accept:true});await groups([[a,c,d],[b]]);assert.equal((await state(b)).media_scope.location_id,child);
    await retained(c,"stillLounge");await retained(d,"stillLounge");await rtp([[a,c,d]]);
    await activity(c,{action:"answer",space_id:child,accept:true});await groups([[a,d],[b,c]]);await rtp([[a,d],[b,c]]);
    await activity(a,{action:"answer",space_id:child,accept:true});await groups([[a,b,c],[d]]);
    for(const client of [a,b,c]){const s=await state(client);assert.equal(s.media_scope.location_id,child);assert.equal(s.activity_runtime.space.activity_id,null);}
    const gameRtp=await rtp([[a,b,c]]);await sameTracks([a,b,c,d]);
    for(const [client,parts] of [[b,[[a,c],[b,d]]],[c,[[a],[b,c,d]]],[a,[[a,b,c,d]]]]){await activity(client,{action:"leave",space_id:child});await groups(parts);}
    await sameTracks([a,b,c,d]);return {gameRtp,returnedRtp:await rtp([[a,b,c,d]])};
  });
  await scenario("second tab cannot publish; passive close preserves active RTP",async()=>{
    const second=await meshClient(1);await second.connect({joinMedia:false});
    await until("passive tab occupied",async()=>(await second.state()).media?.occupied===true);
    await second.page.evaluate(()=>window.harness.socket.send(JSON.stringify({type:"media.join",scope_protocol:2})));
    await until("second publisher denied",async()=>(await second.state()).errors.includes("MEDIA_TAB_LIMIT"));
    if(musicMode)await passiveMusic(second);
    await saveLink(a,b,"activeB");await second.closeSocket();await second.context.close();
    await groups([[a,b,c,d]]);await retained(a,"activeB");await sameTracks([a,b,c,d]);return rtp([[a,b,c,d]]);
  });
  if(musicMode)await scenario("publisher transport loss revokes music and remaining AV continues",async()=>{const music=await lostTransport(a,b,groups,[b,c,d]);return {...await rtp([[b,c,d]]),music};});
  report.status="passed";
}catch(error){report.status="failed";report.error=String(error.message??error).split("\n")[0].slice(0,240);console.error(report.error);process.exitCode=1;}
finally{
  try{if(browser)await browser.close();}catch{report.status="failed";process.exitCode=1;}
  try{await stopServer();}catch{report.status="failed";process.exitCode=1;}
  report.finished=new Date().toISOString();writeFileSync(reportPath,JSON.stringify(report,null,2)+"\n");console.log(`RTP acceptance report: ${reportPath}`);rmSync(temp,{recursive:true,force:true});
}
