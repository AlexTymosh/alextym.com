#!/usr/bin/env node
// Real loopback ASGI, browser file access, production publication/decoder/controller
// and MeshProvider. Synthetic identities/store and test-only FFT sink; no hosted auth.
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createServer} from "node:net";
import {randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {BrowserClient,until} from "./browser-client.mjs";
import {receivedGrowth,stereoTones,waitForEvidence} from "./music-spike-sampling.mjs";
import {runSix} from "./music-six-client.mjs";
const root=fileURLToPath(new URL("../../../../",import.meta.url)),here=fileURLToPath(new URL(".",import.meta.url));
const args=process.argv.slice(2);assert.ok(args.length===new Set(args).size&&args.every(x=>["--headed","--six"].includes(x)));
const six=args.includes("--six");
const temp=mkdtempSync(join(tmpdir(),"sameplace-multiplayer-")),compiled=join(temp,"compiled"),nonce=randomUUID().replaceAll("-","");mkdirSync(compiled);
const reportDir=resolve(root,".tmp/sameplace-shared-music");mkdirSync(reportDir,{recursive:true});
const reportPath=join(reportDir,`report-${new Date().toISOString().replace(/[:.]/g,"-")}.json`);
const report={version:1,mode:six?"real-asgi-six-client-resources":"real-asgi-local-file-shared-controller",status:"running",started:new Date().toISOString(),scenarios:[],limitations:["Synthetic accounts and store; real loopback ASGI HTTP/WebSocket, IndexedDB/OPFS, local audio decoder and WebRTC.","Browser adapter drives the production controller and uses a test FFT output, not the React UI or deployed BFF/auth.","Fallback station is an intentionally non-resolving approved fixture; verify authoritative fallback selection, not external radio decoding.","No WAN, TURN, production traffic or five-hour soak claim."]};
let browser,server,exited,origin;const clients=[];
const key=fields=>({request_id:randomUUID().replaceAll("-",""),...fields});
const path="/rooms/harness-room/decor/";
const id=async c=>(await c.state()).snapshot.people.find(p=>p.self).id;
const proof=s=>({meeting_id:s.meeting_id,connection_id:s.local_chat.connection_id,membership_id:s.local_chat.membership_id});
async function scenario(name,fn){const start=Date.now();console.log(`RUN ${name}`);try{const evidence=await fn();report.scenarios.push({name,status:"passed",ms:Date.now()-start,evidence:evidence??{}});console.log(`PASS ${name}`);}catch(error){report.scenarios.push({name,status:"failed",ms:Date.now()-start,message:String(error.message??error).split("\n")[0].slice(0,240)});throw error;}}
async function port(){const s=createServer();await new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",ok);});const p=s.address().port;await new Promise(ok=>s.close(ok));return p;}
async function stats(){const r=await fetch(`${origin}/__harness/stats`,{headers:{"x-harness-nonce":nonce},signal:AbortSignal.timeout(5000)});assert.ok(r.ok);return r.json();}
async function startServer(p){const env=Object.fromEntries(Object.entries(process.env).filter(([n])=>/^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LANG|LC_ALL|VIRTUAL_ENV|PATHEXT|COMSPEC)$/i.test(n)));
 Object.assign(env,{PYTHONUTF8:"1",PYTHONDONTWRITEBYTECODE:"1",SAMEPLACE_MUSIC_LAYOUT_ENABLED:"true",SAMEPLACE_SHARED_MUSIC_ENABLED:"true",SAMEPLACE_RADIO_DISCO_URL:"https://example.invalid/test-only",SAMEPLACE_RADIO_DISCO_RIGHTS_VERIFIED:"true"});
 server=spawn(process.platform==="win32"?"python.exe":"python",[join(here,"server.py"),"--port",String(p),"--nonce",nonce,"--checkpoint",join(temp,"synthetic-store.json")],{cwd:join(root,"backend"),env,stdio:["ignore","ignore","inherit"],windowsHide:true});let failed=false;exited=new Promise(ok=>{server.once("exit",ok);server.once("error",()=>{failed=true;ok();});});
 await until("local ASGI health",async()=>{if(failed||server.exitCode!==null||server.signalCode!==null)throw Error("Local ASGI server exited");try{const r=await fetch(`${origin}/__harness/health`,{headers:{"x-harness-nonce":nonce},signal:AbortSignal.timeout(1000)});const b=await r.json();return r.ok&&b.nonce===nonce;}catch{return false;}},30000);
}
async function stopServer(){if(!server?.pid)return;if(server.exitCode===null&&server.signalCode===null)server.kill();await Promise.race([exited,sleep(6000)]);if(server.exitCode===null&&server.signalCode===null){server.kill("SIGKILL");await Promise.race([exited,sleep(3000)]);}if(server.exitCode===null&&server.signalCode===null)throw Error("Local server did not stop");}
async function client(number){const c=await BrowserClient.create(browser,origin,nonce,number);clients.push(c);
 await c.context.grantPermissions(["camera","microphone"],{origin});
 const modules=new Set(["media/mesh","media/types","media/effects","media/video-policy","media/scope-fence","media/music-quality","music/shared-playback","music/local-audio","music/library-model","music/library-store","music/library-files","music/publication-plan","music/publication-transaction","music/publication-runtime","social/local-chat"]);
 await c.context.route(`${origin}/__shared_modules/**`,route=>{const name=new URL(route.request().url()).pathname.slice("/__shared_modules/".length).replace(/\.js$/,"");if(!modules.has(name)||!existsSync(join(compiled,name+".js")))return route.abort();return route.fulfill({contentType:"text/javascript",path:join(compiled,name+".js")});});
 await c.page.evaluate(async({base,owner,legacy})=>{
  const h=window.harness,mod=async name=>import(base+name+".js");
  const {MeshProvider}=await mod("media/mesh"),{parseMedia}=await mod("media/types"),{localChatScope}=await mod("social/local-chat"),{PersonalPlayback,sharedTarget,hintVersion,parsePage}=await mod("music/shared-playback"),{LocalAudio}=await mod("music/local-audio"),{AutomaticPublication,publicationTarget}=await mod("music/publication-runtime"),{openPersonalLibrary}=await mod("music/library-store"),{LibraryFiles,newLibraryId}=await mod("music/library-files");
  const ctx=new AudioContext();await ctx.resume();
  h.parseMedia=(f,m)=>{if(legacy&&f.type==="media.state"){const {track_layout_max:ignored,...old}=f;return parseMedia(old,m);}return parseMedia(f,m);};
  h.captureCalls=0;const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=(...args)=>{h.captureCalls++;return original(...args);};
  h.store=await openPersonalLibrary("fixture-shared-music");h.files=new LibraryFiles(h.store);h.graphs=[];h.status="";h.requests=[];
  if(owner){const rate=8000,frames=rate*120,bytes=new Uint8Array(44+frames*4),v=new DataView(bytes.buffer),str=(at,s)=>{for(let i=0;i<s.length;i++)bytes[at+i]=s.charCodeAt(i);};str(0,"RIFF");v.setUint32(4,bytes.length-8,true);str(8,"WAVEfmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,2,true);v.setUint32(24,rate,true);v.setUint32(28,rate*4,true);v.setUint16(32,4,true);v.setUint16(34,16,true);str(36,"data");v.setUint32(40,frames*4,true);for(let i=0;i<frames;i++){v.setInt16(44+i*4,Math.round(Math.sin(i*2*Math.PI*440/rate)*5000),true);v.setInt16(46+i*4,Math.round(Math.sin(i*2*Math.PI*880/rate)*5000),true);}
   const dir=await navigator.storage.getDirectory(),handle=await dir.getFileHandle("fixture-stereo.wav",{create:true}),writer=await handle.createWritable();await writer.write(bytes);await writer.close();let record=await h.store.read();h.trackIds=[newLibraryId(),newLibraryId()];h.cassette=newLibraryId();record=await h.store.apply({kind:"add",tracks:h.trackIds.map((id,i)=>({id,title:`Fixture ${i+1}`,artist:"Synthetic",durationMs:120000,handle}))},record.revision);record=await h.store.apply({kind:"putPlaylist",playlist:{id:h.cassette,title:"Fixture cassette",trackIds:h.trackIds}},record.revision);await h.store.apply({kind:"consent",allowed:true},record.revision);
  }
  let target=null,current=null,loadedAt=0,request=null,wanted="",floor=0,queued=false,closed=false;
  const send=async(read,body,signal)=>{h.requests.push({op:body.op,fields:Object.keys(body).sort()});const r=await fetch(`/api/sameplace/rooms/harness-room/decor/${read?"local_music_v2_page":"local_music_v2"}`,{method:"POST",cache:"no-store",headers:{authorization:h.authorization,"content-type":"application/json"},body:JSON.stringify(body),signal});const value=await r.json();if(!r.ok)throw Object.assign(Error(value.detail??"HTTP"),{status:r.status,code:value.detail,retryAfterSeconds:Number(r.headers.get("Retry-After"))||0});return value;};
  const access=async(id,signal)=>{const before=await h.store.read(),track=before.tracks.find(t=>t.id===id);if(signal.aborted||!before.publicationConsent||!track)return null;const result=await h.files.access(track);const latest=await h.store.read();return !signal.aborted&&latest.publicationConsent&&latest.revision===before.revision&&result.state==="ready"?result.file:null;};
  const observe=()=>{const token=h.mesh.musicScope(),source=current?.state.source;if(!current||!target||!token||source?.kind!=="personal"){h.controller.suspend();return;}const pair=h.meshView.state?.peers.find(p=>p.id===source.publisher_id&&p.track_layout_version===2);h.controller.observe({target,page:current,received:loadedAt,provider:h.mesh,token,unlocked:ctx.state==="running",pair:pair&&!(["failed","disconnected","closed"].includes(h.meshView.connections[pair.id]))?pair.pair:""});};
  const refresh=(revision)=>{if(Number.isSafeInteger(revision))floor=Math.max(floor,revision);wanted="";schedule();};
  h.controller=new PersonalPlayback(access,(ended,failed)=>{const graph=new LocalAudio(ctx,ended,failed);h.graphs.push(graph);return graph;},send,newLibraryId,refresh,value=>{h.status=value;});h.controller.gain(0.05,"");
  h.publisher=owner?new AutomaticPublication(()=>h.store.read(),async t=>(await h.files.access(t)).state==="ready",(_target,read,body,signal)=>send(read,body,signal),newLibraryId,value=>{h.publicationStatus=value;}):null;
  function schedule(){if(closed||queued)return;queued=true;queueMicrotask(()=>{queued=false;if(!closed)sync();});}
  function sync(){const s=h.snapshot,scope=localChatScope(s),me=s?.people.find(p=>p.self)?.id,next=h.socket?.readyState===WebSocket.OPEN&&h.meshView?.state?sharedTarget("harness-room",scope,s?.shared_music,me):null;
   const pubTarget=next?publicationTarget({slug:"harness-room",scope,hint:s.shared_music,self:me,media:h.meshView.state}):null;h.publisher?.observe(pubTarget);
   if(next?.key!==target?.key){request?.abort();h.controller.suspend();current=null;h.sharedPage=null;target=next;floor=0;wanted="";}
   if(!next){h.controller.suspend();return;}
   const minimum=Math.max(s.local_radio_revision??0,floor),version=hintVersion(s.shared_music),fingerprint=JSON.stringify([next.key,minimum,version]);
   if(current&&(current.state.revision<minimum||current.catalogue_version!==version)){current=null;h.sharedPage=null;h.controller.suspend();}
   if(wanted!==fingerprint){wanted=fingerprint;request?.abort();const abort=new AbortController();request=abort;const timer=setTimeout(()=>abort.abort(),15000);void send(true,{...next.proof,op:"view"},abort.signal).then(raw=>{if(abort.signal.aborted||wanted!==fingerprint||target?.key!==next.key)return;const parsed=parsePage(raw,next,minimum);if(!parsed)throw Error("Invalid shared view");if(parsed.catalogue_version!==version)return;current=parsed;loadedAt=performance.now();h.sharedPage=parsed;observe();}).catch(error=>{if(!abort.signal.aborted){h.sharedError=String(error.message);current=null;h.sharedPage=null;h.controller.suspend();}}).finally(()=>clearTimeout(timer));}
   observe();
  }
  h.mesh=new MeshProvider(v=>{h.meshView=v;schedule();});
  h.refreshShared=refresh;h.syncMusic=schedule;h.withdraw=async()=>{h.controller.invalidateOwner();const r=await h.store.read();await h.store.apply({kind:"consent",allowed:false},r.revision);h.publisher.refresh(true);};
  // Test-only snapshot adapter. Network reads occur only on the same change keys
  // as the production component, not at this observation interval.
  h.sharedTimer=setInterval(schedule,150);
  let output=null;function detach(){if(!output)return;output.node.pause();output.node.srcObject=null;output.input.disconnect();output.splitter.disconnect();output.analyzers.forEach(a=>a.disconnect());output.sink.disconnect();output=null;}
  h.sample=async peer=>{const selected=h.meshView.selectedMusic;if(!selected||selected.peerId!==peer){detach();return {context:ctx.state,music:{streams:[],tones:[]},voice:{streams:[]},camera:{streams:[]},output:null};}
   if(!output||output.stream!==selected.stream){detach();const node=document.createElement("audio");node.volume=0.01;node.srcObject=selected.stream;void node.play().catch(()=>undefined);const input=ctx.createMediaStreamSource(selected.stream),splitter=ctx.createChannelSplitter(2),sink=ctx.createGain();sink.gain.value=0;sink.connect(ctx.destination);input.connect(splitter);const analyzers=[0,1].map(i=>{const a=ctx.createAnalyser();a.fftSize=4096;a.smoothingTimeConstant=0;splitter.connect(a,i);a.connect(sink);return a;});output={node,input,splitter,sink,analyzers,stream:selected.stream};}
   const strength=(a,hz)=>{const bins=new Float32Array(a.frequencyBinCount);a.getFloatFrequencyData(bins);const i=Math.round(hz*a.fftSize/ctx.sampleRate),peak=Math.max(...bins.slice(i-2,i+3));return peak===-Infinity?-160:peak;};const [l,r]=output.analyzers;
   const result={context:ctx.state,music:{streams:[],tones:[strength(l,440),strength(l,880),strength(r,440),strength(r,880)]},voice:{streams:[]},camera:{streams:[]},output:{paused:output.node.paused,trackEnabled:selected.stream.getAudioTracks()[0]?.enabled??false}};const link=h.mesh.links.get(peer);if(link&&!link.closed)for(const [t,role] of link.roles){(await t.receiver.getStats()).forEach(v=>{if(v.type==="inbound-rtp"&&Number.isFinite(v.bytesReceived))result[role].streams.push({id:v.id,ssrc:v.ssrc,bytes:v.bytesReceived});});}return result;
  };
  h.disposeShared=()=>{closed=true;clearInterval(h.sharedTimer);request?.abort();h.controller.close();h.publisher?.close();h.files.close();detach();void ctx.close();};
 },{base:`${origin}/__shared_modules/`,owner:number===1,legacy:!six&&number===3});return c;}
async function view(c,predicate=()=>true,timeout=25000){let p;await until("fresh authoritative music page",async()=>{p=await c.page.evaluate(()=>window.harness.sharedPage);return !!p&&predicate(p);},timeout);return p;}
async function command(c,action,payload={}){const p=await view(c),s=(await c.state()).snapshot;const result=await c.ok(path+"local_music_v2",{...proof(s),...key({op:"command",revision:p.state.revision,action,payload})});await c.page.evaluate(r=>window.harness.refreshShared(r),result.revision);return result.revision;}
async function moderate(c,other,denied){const p=await view(c),s=(await c.state()).snapshot;return c.ok(path+"local_music_v2",{...proof(s),...key({op:"moderate",revision:p.state.revision,target:other,denied})});}
async function stereo(c,peer,av=false){const {after,consecutive}=await waitForEvidence("decoded local WAV stereo and actual RTP",()=>c.page.evaluate(peer=>window.harness.sample(peer),peer),(a,b)=>receivedGrowth(a.music,b.music)&&stereoTones(b)&&b.context==="running"&&b.output?.paused===false&&b.output.trackEnabled&&(!av||receivedGrowth(a.voice,b.voice)&&receivedGrowth(a.camera,b.camera)),{timeoutMs:25000,intervalMs:500,consecutive:2});return {tones:after.music.tones,consecutive,voice:av,camera:av};}
async function quiet(c){await until("old music receiver revoked",()=>c.page.evaluate(()=>!window.harness.meshView.selectedMusic),10000);assert.equal(await c.page.evaluate(()=>window.harness.mesh.sampleMusicQuality()),null);}
async function move(c,action,fields){const s=(await c.state()).snapshot,cmd=key(fields);cmd.transition={request_id:cmd.request_id,...proof(s),location_id:s.local_chat.location_id};return c.ok(`/rooms/harness-room/location/${action}`,cmd);}
try{
 report.commit=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();report.dirty=!!execFileSync("git",["status","--porcelain"],{cwd:root,encoding:"utf8"}).trim();
 const host=createRequire(join(root,"frontend/package.json")),{chromium}=host("@playwright/test"),src=join(root,"portfolio/sameplace/frontend/src");
 execFileSync(process.execPath,[host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","ES2020","--lib","ES2020,DOM,DOM.Iterable","--skipLibCheck","--rootDir",src,"--outDir",compiled,...["media/mesh.ts","music/shared-playback.ts","music/local-audio.ts","music/library-store.ts","music/library-files.ts","music/publication-runtime.ts","social/local-chat.ts"].map(x=>join(src,x))],{stdio:"inherit"});
 const p=await port();origin=`http://127.0.0.1:${p}`;await startServer(p);browser=await chromium.launch({headless:!args.includes("--headed"),args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--disable-background-timer-throttling","--disable-renderer-backgrounding","--autoplay-policy=no-user-gesture-required","--mute-audio"]});
 if(six){
  async function musicMetrics(){const r=await fetch(`${origin}/__harness/game-metrics`,{headers:{"x-harness-nonce":nonce},signal:AbortSignal.timeout(5000)});assert.ok(r.ok);return r.text();}
  await runSix({client,scenario,key,id,view,command,stereo,quiet,stats,metrics:musicMetrics,until});
 }else{
 let a,b,c,owner,guest,trackIds,cassette,baseWrites;
 await scenario("actual automatic catalogue, guest selects local file and real stereo RTP",async()=>{[a,b,c]=await Promise.all([1,2,3].map(client));await a.ok("/rooms",key({slug:"harness-room",name:"Shared music acceptance",capacity:3}));for(const g of [b,c]){const room=await a.ok("/rooms/harness-room"),invite=await a.ok("/rooms/harness-room/invite",key({version:room.version,target_kind:"uid",target:g.uid}));await g.ok("/redeem",key({token:invite.invitation_token}));}for(const x of [a,b,c])await x.connect();owner=await id(a);guest=await id(b);({trackIds,cassette}=await a.page.evaluate(()=>({trackIds:window.harness.trackIds,cassette:window.harness.cassette})));
  const published=await view(b,p=>p.publishers.some(v=>v.publisher_id===owner&&v.track_count===2&&v.playlist_count===1));const pub=published.publishers.find(v=>v.publisher_id===owner);baseWrites=(await stats()).writes;
  const source={kind:"personal",publisher_id:owner,generation:pub.generation,playlist_id:cassette,track_id:trackIds[0]};const rev=await command(b,"select",{source});await view(b,p=>p.state.revision>=rev&&p.state.source.kind==="personal");if((await view(b)).state.desired!=="playing")await command(b,"play");await view(b,p=>p.state.readiness==="ready");const evidence=await stereo(b,owner);assert.equal(await a.page.evaluate(()=>window.harness.captureCalls),0);assert.equal(await c.page.evaluate(()=>!!window.harness.meshView.selectedMusic),false);assert.equal((await stats()).writes,baseWrites);return evidence;});
 await scenario("production music-only quality intervals and local privacy boundary",async()=>{
  const take=client=>client.page.evaluate(()=>window.harness.mesh.sampleMusicQuality());
  assert.equal(await take(c),null,"Legacy client has no music quality grant");
  let rx,tx;
  await until("measured inbound and outbound music quality",async()=>{await sleep(500);[rx,tx]=await Promise.all([take(b),take(a)]);return rx?.inbound.measured===1&&rx.inbound.bitrateKbps>0&&tx?.outbound.measured===1&&tx.outbound.bitrateKbps>0;},15000);
  assert.equal(rx.outbound.streams,0);assert.equal(tx.inbound.streams,0);
  assert.ok(rx.inbound.packetLossPercent===null||(rx.inbound.packetLossPercent>=0&&rx.inbound.packetLossPercent<=100));
  assert.ok(rx.inbound.jitterMaxMs===null||rx.inbound.jitterMaxMs>=0);
  assert.deepEqual(Object.keys(rx.inbound).sort(),["bitrateKbps","jitterMaxMs","measured","packetLossPercent","streams"]);
  return {listener:rx.inbound,publisher:tx.outbound};
 });
 await scenario("local mute independent of sender; voice and video continue",async()=>{for(const x of [a,b])await x.page.evaluate(async()=>{const h=window.harness;await h.mesh.toggle("audio");await h.mesh.toggle("video");});await a.page.evaluate(()=>window.harness.controller.gain(0,""));return stereo(b,owner,true);});
 await scenario("pause, resume, seek, cassette advance and repeat",async()=>{let rev=await command(b,"pause");await view(b,p=>p.state.revision>=rev&&p.state.desired==="paused");await quiet(b);rev=await command(b,"play");await view(b,p=>p.state.revision>=rev&&p.state.readiness==="ready");await stereo(b,owner,true);rev=await command(b,"seek",{position_ms:20000});await view(b,p=>p.state.revision>rev&&p.state.readiness==="ready"&&p.state.position_ms>=20000);rev=await command(b,"next");await view(b,p=>p.state.revision>rev&&p.state.readiness==="ready"&&p.state.source.track_id===trackIds[1]);rev=await command(b,"repeat",{mode:"all"});await view(b,p=>p.state.revision>=rev&&p.state.repeat==="all");return stereo(b,owner,true);});
 await scenario("moderator deny is enforced by server and can be lifted",async()=>{await moderate(a,guest,true);const denied=await view(b,p=>!p.state.can_control);const s=(await b.state()).snapshot;const response=await b.request(path+"local_music_v2",{...proof(s),...key({op:"command",revision:denied.state.revision,action:"stop",payload:{}})},{retryRateLimit:false});assert.equal(response.status,403);await moderate(a,guest,false);await view(b,p=>p.state.can_control);});
 await scenario("temporary publisher loss, exact new generation and recovery",async()=>{const before=await view(b,p=>p.state.readiness==="ready"),generation=before.state.source.generation;await a.closeSocket();const recovering=await view(b,p=>p.state.readiness==="recovering");await quiet(b);await a.connect();const restored=await view(b,p=>p.state.readiness==="ready"&&p.state.source.kind==="personal"&&p.state.source.generation!==generation,30000);assert.ok(restored.state.position_ms>=recovering.state.position_ms);return stereo(b,owner);});
 await scenario("explicit withdrawal selects fallback and no stale source survives",async()=>{await a.page.evaluate(()=>window.harness.withdraw());const result=await view(b,p=>p.state.source.kind==="radio"&&p.state.source.source_id==="melodia_disco"&&!p.publishers.some(v=>v.publisher_id===owner));await quiet(b);assert.equal(result.state.desired,"playing");assert.equal(await a.page.evaluate(()=>window.harness.graphs.every(g=>g.track.readyState==="ended")),true);return {fallback:result.state.source.source_id};});
 await scenario("A-B-A location scope rejects old membership and keeps fallback",async()=>{const old=(await b.state()).snapshot;const proposal=await move(a,"propose",{location:"gossip",role:"visit",recipients:[guest]});await move(b,"answer",{proposal_id:proposal.id,accept:true});await until("gossip cutover",async()=>(await b.state()).snapshot.media_scope.location_id==="gossip");const bad=await b.request(path+"local_music_v2_page",{...proof(old),op:"view"},{retryRateLimit:false});assert.ok([403,409].includes(bad.status));await move(b,"move",{location:"lounge"});await until("lounge returned",async()=>(await b.state()).snapshot.media_scope.location_id==="lounge");await view(b,p=>p.state.source.kind==="radio"&&p.state.source.source_id==="melodia_disco");await quiet(b);return {staleStatus:bad.status};});
 }
 report.status="passed";
}catch(error){report.status="failed";report.error=String(error.message??error).split("\n")[0].slice(0,240);console.error(report.error);process.exitCode=1;}
finally{for(const c of clients)try{await c.page.evaluate(()=>window.harness.disposeShared?.());}catch{/* Closed client */}try{if(browser)await browser.close();}catch{report.status="failed";process.exitCode=1;}try{await stopServer();}catch{report.status="failed";process.exitCode=1;}report.finished=new Date().toISOString();writeFileSync(reportPath,JSON.stringify(report,null,2)+"\n");console.log(`Shared music acceptance report: ${reportPath}`);rmSync(temp,{recursive:true,force:true});}
