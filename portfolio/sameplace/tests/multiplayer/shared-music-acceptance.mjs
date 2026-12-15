#!/usr/bin/env node
// Real loopback ASGI, browser file access, production publication/decoder/controller
// and MeshProvider. Synthetic identities/store and test-only FFT sink; no hosted auth.
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,existsSync,appendFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,basename} from "node:path";
import {fileURLToPath} from "node:url";
import {createServer} from "node:net";
import {randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {BrowserClient,until} from "./browser-client.mjs";
import {receivedGrowth,stereoTones,waitForEvidence} from "./music-spike-sampling.mjs";
import {runSix} from "./music-six-client.mjs";
import {runLocationHandoff} from "./music-handoff-acceptance.mjs";
import {runActivityHandoff} from "./music-activity-handoff.mjs";
import {parseMusicArgs,backendRss} from "./music-soak.mjs";
const root=fileURLToPath(new URL("../../../../",import.meta.url)),here=fileURLToPath(new URL(".",import.meta.url));
const rawArgs=process.argv.slice(2),activityHandoff=rawArgs.includes("--activity-handoff"),rapidHandoff=rawArgs.includes("--rapid-handoff"),locationHandoff=rawArgs.includes("--location-handoff")||rapidHandoff,queueAcceptance=rawArgs.includes("--shared-queue"),visualContinuity=rawArgs.includes("--visual-continuity")||queueAcceptance||locationHandoff||activityHandoff;
assert.ok(!(locationHandoff&&activityHandoff)&&(!(locationHandoff||activityHandoff)||!rawArgs.some(x=>["--shared-queue","--visual-continuity","--six","--games"].includes(x)||x.startsWith("--soak-seconds="))),"Handoff modes are separate bounded scenarios");
assert.ok(!(rapidHandoff&&rawArgs.includes("--location-handoff")),"Choose one handoff mode");
assert.equal(rawArgs.length,new Set(rawArgs).size,"Duplicate argument");
const args=rawArgs.filter(x=>x!=="--visual-continuity"&&x!=="--shared-queue"&&x!=="--location-handoff"&&x!=="--activity-handoff"&&x!=="--rapid-handoff"),{six,seconds:soakSeconds,games=false}=parseMusicArgs(args);
assert.ok(!visualContinuity||!six,"Visual continuity is a bounded non-soak scenario");
const temp=mkdtempSync(join(tmpdir(),"sameplace-multiplayer-")),compiled=join(temp,"compiled"),nonce=randomUUID().replaceAll("-","");mkdirSync(compiled);
const reportDir=resolve(root,".tmp/sameplace-shared-music");mkdirSync(reportDir,{recursive:true});
const reportPath=join(reportDir,`report-${new Date().toISOString().replace(/[:.]/g,"-")}.json`);
const samplePath=reportPath.replace(/\.json$/,".jsonl"),stopPath=reportPath.replace(/\.json$/,".stop");
const report={version:1,mode:rapidHandoff?"real-asgi-rapid-handoff":activityHandoff?"real-asgi-activity-handoff":locationHandoff?"real-asgi-location-handoff":queueAcceptance?"real-asgi-shared-queue":visualContinuity?"real-asgi-visual-continuity":soakSeconds?"real-asgi-six-client-media-soak":six?"real-asgi-six-client-resources":"real-asgi-local-file-shared-controller",status:"running",started:new Date().toISOString(),scenarios:[],limitations:["Synthetic accounts and store; real loopback ASGI HTTP/WebSocket, IndexedDB/OPFS, local audio decoder and WebRTC.","Browser adapter drives the production controller and uses a test FFT output, not the React UI or deployed BFF/auth.","Fallback station is an intentionally non-resolving approved fixture; verify authoritative fallback selection, not external radio decoding.","No WAN, TURN, production traffic or hosted acceptance claim. Duration is certified only by an explicit successful soak scenario; --games verifies a subsequent short real Preferans/rematch cycle, not continuous gameplay."]};
let browser,server,exited,origin;const clients=[];
const key=fields=>({request_id:randomUUID().replaceAll("-",""),...fields});
const path="/rooms/harness-room/decor/";
const id=async c=>(await c.state()).snapshot.people.find(p=>p.self).id;
const proof=s=>({meeting_id:s.meeting_id,connection_id:s.local_chat.connection_id,membership_id:s.local_chat.membership_id});
async function scenario(name,fn){const start=Date.now();console.log(`RUN ${name}`);try{const evidence=await fn();report.scenarios.push({name,status:"passed",ms:Date.now()-start,evidence:evidence??{}});console.log(`PASS ${name}`);}catch(error){report.scenarios.push({name,status:"failed",ms:Date.now()-start,message:String(error.message??error).split("\n")[0].slice(0,240),evidence:error.evidence??{}});throw error;}}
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
 await c.page.evaluate(async({base,owner,legacy,soakMode,visualContinuity,queueAcceptance})=>{
  const h=window.harness,mod=async name=>import(base+name+".js");
  const {MeshProvider}=await mod("media/mesh"),{parseMedia}=await mod("media/types"),{localChatScope}=await mod("social/local-chat"),{PersonalPlayback,sharedTarget,hintVersion,parsePage,readContinuityHint,readyPageForContinuity}=await mod("music/shared-playback"),{LocalAudio}=await mod("music/local-audio"),{AutomaticPublication,publicationTarget}=await mod("music/publication-runtime"),{openPersonalLibrary}=await mod("music/library-store"),{LibraryFiles,newLibraryId}=await mod("music/library-files");
  const ctx=new AudioContext();await ctx.resume();
  h.parseMedia=(f,m)=>{if(legacy&&f.type==="media.state"){const {track_layout_max:ignored,...old}=f;return parseMedia(old,m);}return parseMedia(f,m);};
  h.captureCalls=0;const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=(...args)=>{h.captureCalls++;return original(...args);};
  h.store=await openPersonalLibrary("fixture-shared-music");h.files=new LibraryFiles(h.store);h.graphs=[];h.graphCount=0;h.status="";h.requests=[];h.requestCount=0;h.musicRateLimitHits=0;
  if(owner){const rate=8000,frames=rate*120,bytes=new Uint8Array(44+frames*4),v=new DataView(bytes.buffer),str=(at,s)=>{for(let i=0;i<s.length;i++)bytes[at+i]=s.charCodeAt(i);};str(0,"RIFF");v.setUint32(4,bytes.length-8,true);str(8,"WAVEfmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,2,true);v.setUint32(24,rate,true);v.setUint32(28,rate*4,true);v.setUint16(32,4,true);v.setUint16(34,16,true);str(36,"data");v.setUint32(40,frames*4,true);for(let i=0;i<frames;i++){v.setInt16(44+i*4,Math.round(Math.sin(i*2*Math.PI*440/rate)*5000),true);v.setInt16(46+i*4,Math.round(Math.sin(i*2*Math.PI*880/rate)*5000),true);}
   const dir=await navigator.storage.getDirectory(),handle=await dir.getFileHandle("fixture-stereo.wav",{create:true}),writer=await handle.createWritable();await writer.write(bytes);await writer.close();let record=await h.store.read();h.trackIds=[newLibraryId(),newLibraryId()];h.cassette=newLibraryId();record=await h.store.apply({kind:"add",tracks:h.trackIds.map((id,i)=>({id,title:`Fixture ${i+1}`,artist:"Synthetic",durationMs:120000,handle}))},record.revision);record=await h.store.apply({kind:"putPlaylist",playlist:{id:h.cassette,title:"Fixture cassette",trackIds:h.trackIds}},record.revision);await h.store.apply({kind:"consent",allowed:true},record.revision);
  }
  let target=null,current=null,loadedAt=0,request=null,wanted="",floor=0,queued=false,closed=false;
  h.continuityTrace=[];const lastTrace=new Map();
  const stateSummary=page=>{const s=page?.state,p=s?.source;return s?{revision:s.revision,epoch:s.playback_epoch,kind:p?.kind,generation:p?.generation,track:p?.track_id,playlist:p?.playlist_id,index:p?.entry_index,readiness:s.readiness,desired:s.desired,position:s.position_ms,version:page.catalogue_version,consent:page.consent?.allowed,canPublish:page.can_publish,previewNext:page.playback_preview?.next.map(v=>v.track.id)}:null;};
  const snapshotSummary=()=>{const s=h.snapshot;return {sequence:s?.sequence,revision:s?.local_radio_revision,version:hintVersion(s?.shared_music),hint:s?.shared_music_continuity??null,joined:h.meshView?.state?.joined,scopeRevision:h.meshView?.state?.scope_revision,socket:h.socket?.readyState};};
  const trace=(event,details={})=>{if(!visualContinuity)return;const row={event,...details},fingerprint=JSON.stringify(row);if(fingerprint===lastTrace.get(event))return;lastTrace.set(event,fingerprint);h.continuityTrace.push({ms:Math.round(performance.now()),...row});if(h.continuityTrace.length>512)h.continuityTrace.shift();};
  const send=async(read,body,signal)=>{h.requestCount++;if(!soakMode)h.requests.push({op:body.op,fields:Object.keys(body).sort()});trace("request",{op:body.op,action:body.action,revision:body.revision,epoch:body.epoch,generation:body.generation,expected:body.expected,preserveEpoch:body.preserve_epoch,kind:body.kind,items:body.items?.length});const r=await fetch(`/api/sameplace/rooms/harness-room/decor/${read?"local_music_v2_page":"local_music_v2"}`,{method:"POST",cache:"no-store",headers:{authorization:h.authorization,"content-type":"application/json"},body:JSON.stringify(body),signal});const value=await r.json();if(r.status===429)h.musicRateLimitHits++;trace("response",{op:body.op,status:r.status,revision:value.revision,generation:value.generation,code:r.ok?undefined:typeof value.detail==="string"?value.detail.slice(0,100):"non-string-error",state:stateSummary(value),snapshot:snapshotSummary()});if(!r.ok)throw Object.assign(Error(value.detail??"HTTP"),{status:r.status,code:value.detail,retryAfterSeconds:Number(r.headers.get("Retry-After"))||0});return value;};
  const access=async(id,signal)=>{const before=await h.store.read(),track=before.tracks.find(t=>t.id===id);if(signal.aborted||!before.publicationConsent||!track)return null;const result=await h.files.access(track);const latest=await h.store.read();return !signal.aborted&&latest.publicationConsent&&latest.revision===before.revision&&result.state==="ready"?result.file:null;};
  const pairFor=source=>{const peers=h.meshView.state?.peers??[],peer=peers.find(p=>p.id===source.publisher_id&&p.track_layout_version===2);
   if(visualContinuity&&source.publisher_id===target?.publisherId)return peers.filter(p=>p.track_layout_version===2).map(p=>`${p.id}:${p.pair}:${h.meshView.connections[p.id]??""}`).sort().join("|");
   return peer&&!(["failed","disconnected","closed"].includes(h.meshView.connections[peer.id]))?peer.pair:"";};
  const observe=()=>{const token=h.mesh.musicScope(),source=current?.state.source;if(!current||!target||!token||source?.kind!=="personal"){trace("observe:missing",{hasPage:!!current,hasTarget:!!target,hasToken:!!token,kind:source?.kind,snapshot:snapshotSummary()});h.controller.suspend();return;}const pair=pairFor(source);
   if(visualContinuity){const s=h.snapshot,revision=s?.local_radio_revision??0,version=hintVersion(s?.shared_music),minimum=Math.max(revision,floor);
    if(current.state.revision<minimum||current.catalogue_version!==version){const hint=readContinuityHint(s?.shared_music_continuity,target.proof.membership_id,revision,version);const eligible=!!hint&&readyPageForContinuity(current,target,hint);trace("observe:stale",{floor,minimum,revision,hasError:!!h.sharedError,validHint:!!hint,eligible,loaded:stateSummary(current),snapshot:snapshotSummary()});if(!h.sharedError&&minimum===revision&&hint&&eligible)h.controller.hold(target,h.mesh,token,hint,pair);else h.controller.suspend();return;}}
   h.controller.observe({target,page:current,received:loadedAt,provider:h.mesh,token,unlocked:ctx.state==="running",pair});};
  const refresh=(revision)=>{if(Number.isSafeInteger(revision))floor=Math.max(floor,revision);wanted="";schedule();};
  h.controller=new PersonalPlayback(access,(ended,failed)=>{const graph=new LocalAudio(ctx,ended,failed);if(soakMode)h.graphs=h.graphs.filter(g=>g.track.readyState!=="ended");h.graphCount++;h.graphs.push(graph);return graph;},send,newLibraryId,refresh,value=>{h.status=value;});h.controller.gain(0.05,"");
  if(visualContinuity){
   const c=h.controller;
   const controllerSummary=()=>({page:stateSummary(c.frame?.page),internalGeneration:c.generation,graph:c.graph?.track.id??null,live:c.graph?.track.readyState??null,grant:!!c.grant,waiting:c.waiting,ready:c.ready,playing:c.playing,tokenCurrent:!!c.frame&&c.frame.token===h.mesh?.musicScopeToken,pair:c.frame?.pair??null,terminal:c.terminalPending});
   for(const name of ["cut","suspend","hold","observe","invalidateOwner","terminal"]){const fn=c[name];if(typeof fn!=="function")throw Error("Continuity diagnostic method missing: "+name);c[name]=function(...argv){const before=controllerSummary();const next=name==="observe"?stateSummary(argv[0]?.page):name==="hold"?argv[3]:undefined;const result=fn.apply(this,argv);const after=controllerSummary();if(JSON.stringify(before)!==JSON.stringify(after)||name==="invalidateOwner"||name==="terminal")trace("controller:"+name,{before,after,next,snapshot:snapshotSummary(),floor,loaded:stateSummary(current),error:!!h.sharedError});return result;};}
  }
  const {roomQueueProjection,selectedQueueIds}=await mod("music/library-model");
  let projectSelection=false;
  h.removeSelection=async id=>{let record=await h.store.read();if(!projectSelection){record=await h.store.apply({kind:"rememberQueue",ids:selectedQueueIds(record)},record.revision);projectSelection=true;}const index=selectedQueueIds(record).indexOf(id);if(index<0)throw Error("Selection missing");await h.store.apply({kind:"forgetQueue",id},record.revision);h.publisher.refresh();return index;};
  h.restoreSelection=async(id,index)=>{const record=await h.store.read();await h.store.apply({kind:"restoreQueue",id,index},record.revision);h.publisher.refresh();};
  h.publisher=owner?new AutomaticPublication(async()=>{const record=await h.store.read();return projectSelection?roomQueueProjection(record):record;},async t=>(await h.files.access(t)).state==="ready",(_target,read,body,signal)=>send(read,body,signal),newLibraryId,value=>{h.publicationStatus=value;}):null;
  function schedule(){if(closed||queued)return;queued=true;queueMicrotask(()=>{queued=false;if(!closed)sync();});}
  function sync(){const s=h.snapshot,scope=localChatScope(s),me=s?.people.find(p=>p.self)?.id,next=h.socket?.readyState===WebSocket.OPEN&&h.meshView?.state?sharedTarget("harness-room",scope,s?.shared_music,me):null;
   const pubTarget=next?publicationTarget({slug:"harness-room",scope,hint:s.shared_music,self:me,media:h.meshView.state,preserveReady:visualContinuity&&s.shared_music_continuity!==undefined,queue:queueAcceptance}):null;h.publisher?.observe(pubTarget);
   if(next?.key!==target?.key){request?.abort();h.controller.suspend();current=null;h.sharedPage=null;target=next;floor=0;wanted="";h.sharedError="";}
   if(!next){h.controller.suspend();return;}
   const minimum=Math.max(s.local_radio_revision??0,floor),version=hintVersion(s.shared_music),fingerprint=JSON.stringify([next.key,minimum,version]);
   if(current&&(current.state.revision<minimum||current.catalogue_version!==version)){h.sharedPage=null;if(!visualContinuity){current=null;h.controller.suspend();}}
   if(wanted!==fingerprint){wanted=fingerprint;request?.abort();const abort=new AbortController();request=abort;const timer=setTimeout(()=>abort.abort(),15000);void send(true,{...next.proof,op:"view",...(visualContinuity?{include_upcoming:true}:{}),...(queueAcceptance?{include_queue:true,include_queue_scope:true}:{})},abort.signal).then(raw=>{if(abort.signal.aborted||wanted!==fingerprint||target?.key!==next.key)return;const parsed=parsePage(raw,next,minimum);if(!parsed){trace("view:rejected",{minimum,version,received:stateSummary(raw),snapshot:snapshotSummary()});throw Error("Invalid shared view");}if(parsed.catalogue_version!==version){trace("view:version-mismatch",{minimum,version,received:stateSummary(parsed),snapshot:snapshotSummary()});return;}current=parsed;loadedAt=performance.now();h.sharedPage=parsed;h.sharedError="";observe();}).catch(error=>{if(!abort.signal.aborted){h.sharedError=String(error.message);current=null;h.sharedPage=null;h.controller.suspend();}}).finally(()=>clearTimeout(timer));}
   observe();
  }
  h.mesh=new MeshProvider(v=>{h.meshView=v;schedule();});
  h.refreshShared=refresh;h.syncMusic=schedule;h.withdraw=async()=>{h.controller.invalidateOwner();const r=await h.store.read();await h.store.apply({kind:"consent",allowed:false},r.revision);h.publisher.refresh(true);};
  if(visualContinuity&&owner)h.appendFixture=async()=>{const before=await h.store.read(),source=before.tracks.find(t=>t.id===h.trackIds[0]);
   if(!source?.handle)throw Error("Missing native fixture handle");
   const dir=await navigator.storage.getDirectory(),handle=await dir.getFileHandle("fixture-added.wav",{create:true}),writer=await handle.createWritable();const bytes=new Uint8Array(await (await source.handle.getFile()).arrayBuffer()),samples=new DataView(bytes.buffer);for(let offset=44;offset+2<=bytes.length;offset+=2)samples.setInt16(offset,Math.round(samples.getInt16(offset,true)*0.9),true);await writer.write(bytes);await writer.close();
   const result=await h.files.importSources([handle],before,h.cassette);if(result.added!==1||result.addedToPlaylist!==1||result.requiresRelink!==0)throw Error("Native import did not append to cassette");
   const newId=result.record.tracks.at(-1).id;if(result.record.playlists.find(p=>p.id===h.cassette)?.trackIds.at(-1)!==newId)throw Error("Imported track is not final cassette entry");
   h.publisher.refresh();return newId;};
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
 },{base:`${origin}/__shared_modules/`,owner:number===1||queueAcceptance&&number===2,legacy:!six&&!queueAcceptance&&!locationHandoff&&!activityHandoff&&number===3,soakMode:soakSeconds>0,visualContinuity,queueAcceptance});return c;}
async function view(c,predicate=()=>true,timeout=25000){let p;await until("fresh authoritative music page",async()=>{p=await c.page.evaluate(()=>window.harness.sharedPage);return !!p&&predicate(p);},timeout);return p;}
async function command(c,action,payload={}){const p=await view(c),s=(await c.state()).snapshot;const result=await c.ok(path+"local_music_v2",{...proof(s),...key({op:"command",revision:p.state.revision,action,payload})});await c.page.evaluate(r=>window.harness.refreshShared(r),result.revision);return result.revision;}
async function moderate(c,other,denied){const p=await view(c),s=(await c.state()).snapshot;return c.ok(path+"local_music_v2",{...proof(s),...key({op:"moderate",revision:p.state.revision,target:other,denied})});}
async function stereo(c,peer,av=false){const {after,consecutive}=await waitForEvidence("decoded local WAV stereo and actual RTP",()=>c.page.evaluate(peer=>window.harness.sample(peer),peer),(a,b)=>receivedGrowth(a.music,b.music)&&stereoTones(b)&&b.context==="running"&&b.output?.paused===false&&b.output.trackEnabled&&(!av||receivedGrowth(a.voice,b.voice)&&receivedGrowth(a.camera,b.camera)),{timeoutMs:25000,intervalMs:500,consecutive:2});return {tones:after.music.tones,consecutive,voice:av,camera:av};}
async function quiet(c){await until("old music receiver revoked",()=>c.page.evaluate(()=>!window.harness.meshView.selectedMusic),10000);assert.equal(await c.page.evaluate(()=>window.harness.mesh.sampleMusicQuality()),null);}
async function move(c,action,fields){const s=(await c.state()).snapshot,cmd=key(fields);cmd.transition={request_id:cmd.request_id,...proof(s),location_id:s.local_chat.location_id};return c.ok(`/rooms/harness-room/location/${action}`,cmd);}
try{
 report.commit=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();report.dirty=!!execFileSync("git",["status","--porcelain"],{cwd:root,encoding:"utf8"}).trim();
 if(soakSeconds===18000)assert.equal(report.dirty,false,"Long soak requires clean music worktree");
 if(soakSeconds){writeFileSync(samplePath,"",{flag:"wx"});report.soak={requestedSeconds:soakSeconds,sampleFile:basename(samplePath)};console.log(`Soak samples: ${samplePath}`);console.log(`Soak stop file: ${stopPath}`);}
 const host=createRequire(join(root,"frontend/package.json")),{chromium}=host("@playwright/test"),src=join(root,"portfolio/sameplace/frontend/src");
 execFileSync(process.execPath,[host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","ES2020","--lib","ES2020,DOM,DOM.Iterable","--skipLibCheck","--rootDir",src,"--outDir",compiled,...["media/mesh.ts","music/shared-playback.ts","music/local-audio.ts","music/library-store.ts","music/library-files.ts","music/publication-runtime.ts","social/local-chat.ts"].map(x=>join(src,x))],{stdio:"inherit"});
 const p=await port();origin=`http://127.0.0.1:${p}`;await startServer(p);browser=await chromium.launch({headless:!args.includes("--headed"),args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--disable-background-timer-throttling","--disable-renderer-backgrounding","--autoplay-policy=no-user-gesture-required","--mute-audio"]});
 if(six){
  async function musicMetrics(){const r=await fetch(`${origin}/__harness/game-metrics`,{headers:{"x-harness-nonce":nonce},signal:AbortSignal.timeout(5000)});assert.ok(r.ok);return r.text();}
  await runSix({client,scenario,key,id,view,command,stereo,quiet,stats,metrics:musicMetrics,until,games,soak:soakSeconds?{seconds:soakSeconds,cancelled:()=>existsSync(stopPath),checkpoint:value=>appendFileSync(samplePath,JSON.stringify(value)+"\n"),backendRss:()=>backendRss(server.pid)}:null});
 }else if(activityHandoff){
  await runActivityHandoff({client,scenario,key,id,view,command,stereo,quiet,move,until});
 }else if(locationHandoff){
  await runLocationHandoff({client,scenario,key,id,view,command,stereo,quiet,move,until,rapid:rapidHandoff});
 }else if(queueAcceptance){
  let a,b,c,owner,guest,aRows,bRows;
  const snapshotQueue=async(revision,predicate=()=>true)=>{
   const pages=await Promise.all([a,b,c].map(x=>view(x,p=>p.state.revision>=revision&&p.queue&&predicate(p.queue),30000)));
   assert.deepEqual(pages[0].queue,pages[1].queue);assert.deepEqual(pages[1].queue,pages[2].queue);
   return pages[2];
  };
  async function queueCommand(actor,action,payload,status=200){
   const latest=await view(actor),s=(await actor.state()).snapshot;
   const r=await actor.request(path+"local_music_v2",{...proof(s),...key({op:"command",revision:latest.state.revision,action,payload})},{retryRateLimit:false});
   assert.equal(r.status,status,`${action}: ${JSON.stringify(r.body)}`);
   if(status===200)await actor.page.evaluate(r=>window.harness.refreshShared(r),r.body.revision);
   return r.body;
  }
  async function localEvidence(actor){
   let evidence;
   await until("solo real decoded signal and local output",async()=>{
    evidence=await actor.page.evaluate(async()=>{const h=window.harness,g=h.graphs.at(-1);if(!g||g.track.readyState!=="live"||!g.monitor||g.monitor.paused||g.monitor.muted)return null;
     const ctx=new AudioContext();await ctx.resume();const source=ctx.createMediaStreamSource(new MediaStream([g.track])),split=ctx.createChannelSplitter(2),sink=ctx.createGain();sink.gain.value=0;source.connect(split);sink.connect(ctx.destination);const analysers=[0,1].map(i=>{const a=ctx.createAnalyser();a.fftSize=4096;split.connect(a,i);a.connect(sink);return a;});
     try{await new Promise(resolve=>setTimeout(resolve,300));const peak=(a,hz)=>{const values=new Float32Array(a.frequencyBinCount);a.getFloatFrequencyData(values);const n=Math.round(hz*a.fftSize/ctx.sampleRate);return Math.max(...values.slice(n-2,n+3));};return {tones:[peak(analysers[0],440),peak(analysers[0],880),peak(analysers[1],440),peak(analysers[1],880)],volume:g.monitor.volume,captures:h.captureCalls};}finally{source.disconnect();split.disconnect();analysers.forEach(x=>x.disconnect());sink.disconnect();await ctx.close();}});
    const t=evidence?.tones;return !!t&&t[0]>-65&&t[3]>-65&&t[0]-t[1]>10&&t[3]-t[2]>10&&evidence.captures===0;
   },15000);return evidence;
  }
  await scenario("M08 solo playback, late listener and continuation after departure",async()=>{
   [a,b,c]=await Promise.all([1,2,3].map(client));
   await a.ok("/rooms",key({slug:"harness-room",name:"M08 queue acceptance",capacity:3}));
   await a.connect();owner=await id(a);
   const solo=await view(a,p=>p.queue?.entries.length===2&&p.publishers.some(v=>v.publisher_id===owner));
   const first=solo.queue.entries[0].id;
   const started=await queueCommand(a,"queue_select",{id:first});
   await view(a,p=>p.state.revision>started.revision&&p.state.readiness==="ready"&&p.queue?.current_id===first);
   const before=await localEvidence(a);
   const room=await a.ok("/rooms/harness-room"),invite=await a.ok("/rooms/harness-room/invite",key({version:room.version,target_kind:"uid",target:b.uid}));await b.ok("/redeem",key({token:invite.invitation_token}));await b.connect();
   await view(b,p=>p.state.readiness==="ready"&&p.state.source.publisher_id===owner);const late=await stereo(b,owner);
   await b.closeSocket();await view(a,p=>p.state.readiness==="ready"&&p.state.source.publisher_id===owner);const after=await localEvidence(a);
   return {before,late,after,solo:true,lateListener:true,continuedAfterDeparture:true};
  });
  await scenario("M07 two real publishers and identical shared queue in three browsers",async()=>{
   const room=await a.ok("/rooms/harness-room"),invite=await a.ok("/rooms/harness-room/invite",key({version:room.version,target_kind:"uid",target:c.uid}));await c.ok("/redeem",key({token:invite.invitation_token}));
   for(const x of [b,c])await x.connect();guest=await id(b);
   const page=await snapshotQueue(0,q=>q.entries.length===4&&q.entries.filter(r=>r.publisher_id===owner).length===2&&q.entries.filter(r=>r.publisher_id===guest).length===2);
   const aTracks=await a.page.evaluate(()=>window.harness.trackIds),bTracks=await b.page.evaluate(()=>window.harness.trackIds);
   aRows=aTracks.map(t=>page.queue.entries.find(r=>r.publisher_id===owner&&r.track.id===t));bRows=bTracks.map(t=>page.queue.entries.find(r=>r.publisher_id===guest&&r.track.id===t));assert.ok([...aRows,...bRows].every(Boolean));
   for(const x of [a,b])assert.equal(await x.page.evaluate(()=>window.harness.captureCalls),0);
   return {participants:3,publishers:2,tracks:4,identicalQueue:true};
  });
  await scenario("M07 ownership, interleaved ordering and queue removal",async()=>{
   const initial=await snapshotQueue(0,q=>q.entries.length===4);
   const moved=await queueCommand(b,"queue_move",{id:aRows[0].id,before:null});
   await snapshotQueue(moved.revision,q=>q.entries.at(-1).id===aRows[0].id);
   await queueCommand(b,"queue_remove",{id:aRows[0].id},403);
   assert.equal(initial.queue.entries.length,4);
   const desired=[aRows[0],bRows[0],aRows[1],bRows[1]];
   for(let i=desired.length-1;i>=0;i--){const row=desired[i],before=desired[i+1]?.id??null;
    const latest=await snapshotQueue(0,q=>q.entries.length===4);const ids=latest.queue.entries.map(r=>r.id);const at=ids.indexOf(row.id);
    if((ids[at+1]??null)===before)continue;
    const result=await queueCommand(row.publisher_id===owner?a:b,"queue_move",{id:row.id,before});
    await snapshotQueue(result.revision,q=>{const x=q.entries.map(r=>r.id);return (x[x.indexOf(row.id)+1]??null)===before;});
   }
   const ordered=await snapshotQueue(0,q=>q.entries.map(r=>r.id).join()===desired.map(r=>r.id).join());
   assert.deepEqual(ordered.queue.entries.map(r=>r.id),desired.map(r=>r.id));
   return {foreignMoveAllowed:true,foreignRemoveDenied:true,interleaved:true,identicalQueue:true};
  });
  await scenario("M07 real decoder end automatically switches publisher and stereo RTP",async()=>{
   const result=await queueCommand(c,"queue_select",{id:aRows[0].id});
   const first=await view(c,p=>p.state.revision>result.revision&&p.state.readiness==="ready"&&p.state.source.publisher_id===owner&&p.queue?.current_id===aRows[0].id,30000);
   const firstRtp=await stereo(c,owner);
   const seek=await queueCommand(c,"seek",{position_ms:118000});
   const second=await view(c,p=>p.state.revision>seek.revision&&p.state.readiness==="ready"&&p.state.source.publisher_id===guest&&p.queue?.current_id===bRows[0].id,30000);
   assert.notEqual(second.state.playback_epoch,first.state.playback_epoch);
   const secondRtp=await stereo(c,guest);
   await until("old publisher graph revoked",()=>a.page.evaluate(()=>window.harness.graphs.every(g=>g.track.readyState==="ended")),10000);
   await snapshotQueue(second.state.revision,q=>q.current_id===bRows[0].id);
   return {firstRtp,secondRtp,automaticNext:true,oldGraphRevoked:true,epochChanged:true};
  });
  await scenario("M07 deleting playing own row advances to next publisher; removal and re-add converge",async()=>{
   const result=await queueCommand(b,"queue_remove",{id:bRows[0].id});
   const next=await view(c,p=>p.state.revision>result.revision&&p.state.readiness==="ready"&&p.state.source.publisher_id===owner&&p.queue?.current_id===aRows[1].id,30000);
   const rtp=await stereo(c,owner);await snapshotQueue(next.state.revision,q=>q.entries.length===3&&!q.entries.some(r=>r.id===bRows[0].id));
   const deleted=await queueCommand(b,"queue_remove",{id:bRows[1].id});await snapshotQueue(deleted.revision,q=>q.entries.length===2);
   const added=await queueCommand(b,"queue_add",{track_id:bRows[1].track.id});await snapshotQueue(added.revision,q=>q.entries.length===3&&q.entries.some(r=>r.publisher_id===guest&&r.track.id===bRows[1].track.id));
   return {rtp,activeRemovalAdvances:true,readded:true};
  });
  await scenario("M08 owner list and explicit next override in real browsers",async()=>{
   const current=await snapshotQueue(0,q=>q.entries.some(r=>r.publisher_id===guest));
   const ownerRows=current.queue.entries.filter(r=>r.publisher_id===owner),guestRow=current.queue.entries.find(r=>r.publisher_id===guest);
   assert.equal(ownerRows.length,2);assert.ok(guestRow);
   const selected=await queueCommand(c,"queue_select_owner",{id:ownerRows[0].id});
   await view(c,p=>p.state.revision>selected.revision&&p.state.readiness==="ready"&&p.queue?.owner_id===owner);
   const end=await queueCommand(c,"seek",{position_ms:118000});await view(c,p=>p.state.revision>end.revision&&p.state.readiness==="ready"&&p.queue?.current_id===ownerRows[1].id,30000);await stereo(c,owner);
   const repeated=await queueCommand(c,"repeat",{mode:"one"});await view(c,p=>p.state.revision>=repeated.revision&&p.state.repeat==="one");const shuffled=await queueCommand(c,"shuffle",{enabled:true});await view(c,p=>p.state.revision>=shuffled.revision&&p.state.shuffle);
   const next=await queueCommand(c,"queue_play_next",{id:guestRow.id});await snapshotQueue(next.revision,q=>q.next_id===guestRow.id);
   const seek=await queueCommand(c,"seek",{position_ms:118000});const switched=await view(c,p=>p.state.revision>seek.revision&&p.state.readiness==="ready"&&p.queue?.current_id===guestRow.id,30000);
   assert.equal(switched.queue.owner_id,null);assert.equal(switched.queue.next_id,null);const rtp=await stereo(c,guest);return {ownerOnly:true,nextOverride:true,rtp};
  });
  await scenario("M07 authenticated radio administration persists and updates current location",async()=>{
   const adminPath="/admin/radio_stations",initial=await a.ok(adminPath);
   assert.equal((await b.request(adminPath,undefined,{retryRateLimit:false})).status,403);
   const station={id:"radio_"+randomUUID().replaceAll("-",""),name:"M07 fixture radio",url:"https://example.com/m07-fixture",enabled:true};
   const document={revision:initial.revision,stations:[station]};
   assert.equal((await b.request(adminPath,document,{retryRateLimit:false})).status,403);
   const saved=await a.ok(adminPath,document);assert.equal(saved.revision,initial.revision+1);assert.deepEqual(saved.stations,[station]);assert.deepEqual(await a.ok(adminPath),saved);
   assert.equal((await a.request(adminPath,document,{retryRateLimit:false})).status,409);
   const updated=await view(c,p=>p.sources[station.id]?.available===true,30000);assert.equal(updated.sources[station.id].name,station.name);
   await queueCommand(c,"radio_play",{source_id:station.id});
   await view(c,p=>p.state.source.kind==="radio"&&p.state.source.source_id===station.id,30000);await quiet(c);
   const changed=await a.ok(adminPath,{revision:saved.revision,stations:[{...station,name:"M07 renamed radio",enabled:false}]});assert.equal(changed.revision,saved.revision+1);
   await view(c,p=>p.sources[station.id]?.available===false&&p.sources[station.id].name==="M07 renamed radio"&&!(p.state.source.kind==="radio"&&p.state.source.source_id===station.id&&p.state.desired==="playing"),30000);
   return {guestDenied:true,staleRevisionRejected:true,saveReadBack:true,liveRegistryRefresh:true,externalAudioNotTested:true};
  });
  await scenario("M14 selected playlist removes across reconnect and restores once without import",async()=>{
   const before=await snapshotQueue(0,q=>q.entries.filter(r=>r.publisher_id===owner).length===2);
   const old=before.queue.entries.find(r=>r.publisher_id===owner),track=old.track.id;
   const index=await a.page.evaluate(id=>window.harness.removeSelection(id),track);
   await snapshotQueue(0,q=>!q.entries.some(r=>r.publisher_id===owner&&r.track.id===track)&&q.entries.filter(r=>r.publisher_id===owner).length===1);
   const previous=(await a.state()).snapshot.local_chat.membership_id;
   await a.closeSocket();await a.connect();
   const rejoined=(await a.state()).snapshot;assert.notEqual(rejoined.local_chat.membership_id,previous);
   const currentOwner=await id(a);
   await snapshotQueue(0,q=>!q.entries.some(r=>r.publisher_id===currentOwner&&r.track.id===track)&&q.entries.filter(r=>r.publisher_id===currentOwner).length===1);
   await a.page.evaluate(async({track,index})=>window.harness.restoreSelection(track,index),{track,index});
   await snapshotQueue(0,q=>q.entries.filter(r=>r.publisher_id===currentOwner&&r.track.id===track).length===1&&q.entries.filter(r=>r.publisher_id===currentOwner).length===2);
   const local=await a.page.evaluate(async()=>{const r=await window.harness.store.read();return {ids:r.queueIds,tracks:r.tracks.map(t=>t.id),captures:window.harness.captureCalls};});
   assert.equal(local.ids.filter(id=>id===track).length,1);assert.ok(local.tracks.includes(track));assert.equal(local.captures,0);
   return {automaticPublication:true,deletedSelectionStayedDeleted:true,restoredOnce:true,sourceRetained:true};
  });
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
 if(visualContinuity)await scenario("additive native import retains ready graph and sampled stereo RTP, then advances to appended track",async()=>{
  const before=await view(b,p=>p.state.readiness==="ready"&&p.state.source.kind==="personal"&&p.state.source.track_id===trackIds[1]);
  await view(a,p=>p.state.revision>=before.state.revision&&p.state.readiness==="ready"&&p.state.playback_epoch===before.state.playback_epoch);
  await stereo(b,owner);const baselineWrites=(await stats()).writes;
  const sample=async()=>{const [sender,receiver]=await Promise.all([a.page.evaluate(()=>{const h=window.harness,g=h.graphs.at(-1);return {count:h.graphCount,track:g?.track.id??null,live:g?.track.readyState==="live"};}),b.page.evaluate(async peer=>{const h=window.harness,s=h.meshView.selectedMusic;return {stream:s?.stream.id??null,track:s?.stream.getAudioTracks()[0]?.id??null,decoded:await h.sample(peer)};},owner)]);return {sender,receiver};};
  const initial=await sample();assert.ok(initial.sender.live&&initial.receiver.stream&&initial.receiver.track&&stereoTones(initial.receiver.decoded));
  let done=false,samples=0,growth=0,previous=initial;
  const change=async()=>{const added=await a.page.evaluate(()=>window.harness.appendFixture());
   const published=p=>p.state.readiness==="ready"&&p.state.source.kind==="personal"&&p.state.source.generation!==before.state.source.generation&&p.publishers.some(v=>v.publisher_id===owner&&v.track_count===3);
   const [sender,listener]=await Promise.all([view(a,published),view(b,published)]);return {added,sender,listener};};
  const monitor=async()=>{const deadline=performance.now()+30000;while(!done||samples<4){assert.ok(performance.now()<deadline,"Continuity observation exceeded budget");await sleep(250);const now=await sample();try{assert.deepEqual(now.sender,initial.sender,"Decoded sender graph changed during import");assert.equal(now.receiver.stream,initial.receiver.stream,"Listener stream changed during import");assert.equal(now.receiver.track,initial.receiver.track,"Listener track changed during import");assert.ok(stereoTones(now.receiver.decoded),"Decoded stereo interrupted at sample");if(receivedGrowth(previous.receiver.decoded.music,now.receiver.decoded.music))growth++;previous=now;samples++;}catch(error){error.evidence={initial,current:now,samples,growth};throw error;}}};
  const [changed,observed]=await Promise.allSettled([change().finally(()=>{done=true;}),monitor()]);
  if(observed.status==="rejected")throw observed.reason;
  if(changed.status==="rejected")throw changed.reason;
  const {added,sender,listener}=changed.value;
  for(const page of [sender,listener]){assert.equal(page.state.playback_epoch,before.state.playback_epoch);assert.equal(page.state.source.track_id,before.state.source.track_id);assert.equal(page.state.source.playlist_id,cassette);assert.equal(page.state.source.entry_index,before.state.source.entry_index);assert.ok(page.state.position_ms>=before.state.position_ms);assert.equal(page.playback_preview?.next[0]?.track.id,added);}
  assert.ok(growth>=2,"No sustained incoming RTP growth");assert.equal((await stats()).writes,baselineWrites,"Import must not write the synthetic durable store");
  const commitOptIn=await a.page.evaluate(()=>window.harness.requests.some(r=>r.op==="commit"&&r.fields.includes("preserve_epoch")));assert.ok(commitOptIn,"Missing explicit continuity opt-in");
  const rev=await command(b,"seek",{position_ms:118000});const next=await view(b,p=>p.state.revision>rev&&p.state.readiness==="ready"&&p.state.source.kind==="personal"&&p.state.source.track_id===added,30000);assert.notEqual(next.state.playback_epoch,before.state.playback_epoch);await stereo(b,owner);
  return {samples,intervalTargetMs:250,rtpGrowthIntervals:growth,sameGraph:true,sameListenerTrack:true,epochPreserved:true,previewUpdated:true,automaticNext:true,limitations:"Sampled continuity only; native synthetic OPFS import, not OS Explorer or React drag gesture"};
 });
 await scenario("explicit withdrawal selects fallback and no stale source survives",async()=>{await a.page.evaluate(()=>window.harness.withdraw());const result=await view(b,p=>p.state.source.kind==="radio"&&p.state.source.source_id==="melodia_disco"&&!p.publishers.some(v=>v.publisher_id===owner));await quiet(b);assert.equal(result.state.desired,"playing");assert.equal(await a.page.evaluate(()=>window.harness.graphs.every(g=>g.track.readyState==="ended")),true);return {fallback:result.state.source.source_id};});
 await scenario("A-B-A location scope rejects old membership and keeps fallback",async()=>{const old=(await b.state()).snapshot;const proposal=await move(a,"propose",{location:"gossip",role:"visit",recipients:[guest]});await move(b,"answer",{proposal_id:proposal.id,accept:true});await until("gossip cutover",async()=>(await b.state()).snapshot.media_scope.location_id==="gossip");const bad=await b.request(path+"local_music_v2_page",{...proof(old),op:"view"},{retryRateLimit:false});assert.ok([403,409].includes(bad.status));await move(b,"move",{location:"lounge"});await until("lounge returned",async()=>(await b.state()).snapshot.media_scope.location_id==="lounge");await view(b,p=>p.state.source.kind==="radio"&&p.state.source.source_id==="melodia_disco");await quiet(b);return {staleStatus:bad.status};});
 }
 if(soakSeconds===18000){assert.equal(execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim(),report.commit,"Music worktree HEAD changed");assert.equal(execFileSync("git",["status","--porcelain"],{cwd:root,encoding:"utf8"}).trim(),"","Music worktree changed during soak");}
 report.status="passed";
}catch(error){report.status="failed";report.error=String(error.message??error).split("\n")[0].slice(0,240);console.error(report.error);process.exitCode=1;}
finally{if(visualContinuity)report.continuityTrace=await Promise.all(clients.map(async c=>{try{return {client:c.number,events:await c.page.evaluate(()=>window.harness.continuityTrace??[])};}catch{return {client:c.number,unavailable:true};}}));report.socketCloseEvents=await Promise.all(clients.map(async c=>{try{return {client:c.number,events:await c.page.evaluate(()=>window.harness.socketCloses.slice())};}catch{return {client:c.number,unavailable:true};}}));for(const c of clients)try{await c.page.evaluate(()=>window.harness.disposeShared?.());}catch{/* Closed client */}try{if(browser)await browser.close();}catch{report.status="failed";process.exitCode=1;}try{await stopServer();}catch{report.status="failed";process.exitCode=1;}report.finished=new Date().toISOString();writeFileSync(reportPath,JSON.stringify(report,null,2)+"\n");console.log(`Shared music acceptance report: ${reportPath}`);rmSync(temp,{recursive:true,force:true});}
