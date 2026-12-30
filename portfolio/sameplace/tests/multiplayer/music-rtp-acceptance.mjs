// Opt-in observer for the production ASGI/MeshProvider harness. Only synthetic
// tones; no microphone capture for music, no external network or real files.
import assert from "node:assert/strict";
import {until} from "./browser-client.mjs";
import {receivedGrowth,musicQuiet,stereoTones,waitForEvidence} from "./music-spike-sampling.mjs";

const peerId=async client=>(await client.state()).snapshot.people.find(p=>p.self).id;
const avGrowth=(a,b)=>receivedGrowth(a.voice,b.voice)&&receivedGrowth(a.camera,b.camera);
const musicGrowth=(a,b)=>receivedGrowth(a.music,b.music)&&stereoTones(b)&&b.context==="running"&&b.output?.paused===false&&b.output.error===null&&b.output.trackEnabled;
const silent=s=>s.music.tones.length===4&&s.music.tones.every(v=>Number.isFinite(v)&&v< -65);
const observe=async(label,client,peer,predicate)=>{
  const read=()=>client.page.evaluate(peer=>window.harness.musicProbe.sample(peer),peer);
  try{
    const {before,after,consecutive}=await waitForEvidence(label,read,predicate,{timeoutMs:25000,intervalMs:500,consecutive:2});
    return {consecutive,voiceGrowth:receivedGrowth(before.voice,after.voice),videoGrowth:receivedGrowth(before.camera,after.camera),musicGrowth:receivedGrowth(before.music,after.music),tones:after.music.tones,context:after.context,output:after.output};
  }catch(error){console.error(String(error.message));throw error;}
};

async function install(client){
  await client.page.evaluate(async()=>{
    const h=window.harness;if(h.musicProbe)return;
    const ctx=new AudioContext();await ctx.resume();
    const source=ctx.createMediaStreamDestination(),merger=ctx.createChannelMerger(2),nodes=[];
    const oscillators=[440,880].map((frequency,i)=>{
      const osc=ctx.createOscillator(),gain=ctx.createGain();osc.frequency.value=frequency;gain.gain.value=0.15;
      osc.connect(gain).connect(merger,0,i);osc.start();nodes.push(gain);return osc;
    });
    merger.connect(source);
    function analyze(input){
      const splitter=ctx.createChannelSplitter(2),sink=ctx.createGain();sink.gain.value=0;
      input.connect(splitter);sink.connect(ctx.destination);
      const analyzers=[0,1].map(i=>{const analyzer=ctx.createAnalyser();analyzer.fftSize=4096;analyzer.smoothingTimeConstant=0;splitter.connect(analyzer,i);analyzer.connect(sink);return analyzer;});
      return {analyzers,dispose(){input.disconnect(splitter);splitter.disconnect();analyzers.forEach(a=>a.disconnect());sink.disconnect();}};
    }
    function strength(analyzer,hz){const bins=new Float32Array(analyzer.frequencyBinCount);analyzer.getFloatFrequencyData(bins);const i=Math.round(hz*analyzer.fftSize/ctx.sampleRate);const peak=Math.max(...bins.slice(i-2,i+3));return peak===-Infinity?-160:peak;}
    const tones=pair=>[strength(pair[0],440),strength(pair[0],880),strength(pair[1],440),strength(pair[1],880)];
    const local=analyze(merger);
    let remote=null;
    function closeOutput(){if(!remote)return;remote.element.pause();remote.element.srcObject=null;remote.element.remove();remote.graph.dispose();remote.input.disconnect();remote=null;}
    h.musicProbe={source:source.stream.getAudioTracks()[0],grant:null,scope:null,owned:null,oldLink:null,oldReceiver:null,closeOutput,
      calibration:()=>({context:ctx.state,music:{tones:tones(local.analyzers)}}),
      async listen(peer){
        closeOutput();const selected=h.meshView.selectedMusic;
        if(!selected||selected.peerId!==peer)throw Error("No authorized selected stream");
        const element=document.createElement("audio");element.autoplay=true;element.volume=0.01;element.srcObject=selected.stream;document.body.append(element);
        const input=ctx.createMediaStreamSource(selected.stream),graph=analyze(input);remote={element,input,graph,pair:selected.pair,error:null};
        const current=remote;
        // Never block the runner on a play promise waiting for decoded audio.
        void element.play().catch(error=>{current.error=String(error.name);});
      },
      async sample(peer){
        const l=h.mesh.links.get(peer),result={voice:{streams:[]},camera:{streams:[]},music:{streams:[],tones:[]},context:ctx.state,output:null};
        if(l&&!l.closed)for(const [t,role] of l.roles){
          (await t.receiver.getStats()).forEach(s=>{if(s.type==="inbound-rtp"&&Number.isFinite(s.bytesReceived))result[role].streams.push({id:s.id,ssrc:s.ssrc,bytes:s.bytesReceived});});
        }
        if(remote){result.music.tones=tones(remote.graph.analyzers);result.output={paused:remote.element.paused,readyState:remote.element.readyState,error:remote.error,trackEnabled:h.meshView.selectedMusic?.stream.getAudioTracks()[0]?.enabled??false};}
        return result;
      },
      dispose(){closeOutput();local.dispose();oscillators.forEach(o=>o.stop());nodes.forEach(n=>n.disconnect());merger.disconnect();source.stream.getTracks().forEach(t=>t.stop());return ctx.close();},
    };
  });
  await until("local stereo source calibration",async()=>{
    const s=await client.page.evaluate(()=>window.harness.musicProbe.calibration());return s.context==="running"&&stereoTones(s);
  },10000);
}

async function begin(publisher,listener){
  await Promise.all([install(publisher),install(listener)]);
  const [pubId,listenerId]=await Promise.all([peerId(publisher),peerId(listener)]);
  await until("current music scope",async()=>{
    const values=await Promise.all([publisher,listener].map(c=>c.page.evaluate(()=>!!window.harness.mesh.musicScope())));return values.every(Boolean);
  });
  const selected=await listener.page.evaluate(id=>{
    const h=window.harness,p=h.musicProbe;const scope=h.mesh.musicScope();p.scope=scope;p.grant=h.mesh.selectMusic(scope,id);return !!p.grant&&h.meshView.selectedMusic?.peerId===id;
  },pubId);
  assert.ok(selected,"Selected publisher not authorized");
  assert.ok(await publisher.page.evaluate(()=>{
    const h=window.harness,p=h.musicProbe;p.scope=h.mesh.musicScope();p.grant=h.mesh.selectMusic(p.scope,"self");return !!p.grant&&h.mesh.publishMusic(p.grant,p.source);
  }),"SDK rejected valid synthetic music source");
  await until("owned clone attached to actual music sender",()=>publisher.page.evaluate(id=>{
    const h=window.harness,p=h.musicProbe,l=h.mesh.links.get(id),sender=l&&Array.from(l.roles).find(([,role])=>role==="music")?.[0].sender;
    if(!sender?.track||sender.track===p.source||sender.track.readyState!=="live")return false;
    p.owned=sender.track;p.oldLink=l;return true;
  },listenerId));
  await listener.page.evaluate(id=>window.harness.musicProbe.listen(id),pubId);
  return pubId;
}

async function stopPublisher(client){
  assert.ok(await client.page.evaluate(()=>{
    const h=window.harness,p=h.musicProbe;h.mesh.stopMusic(p.grant);
    return p.owned?.readyState==="ended"&&p.source.readyState==="live"&&!h.mesh.publishMusic(p.grant,p.source);
  }),"Old music grant or owned clone survived stop");
}
async function clearListener(client){await client.page.evaluate(()=>{const h=window.harness,p=h.musicProbe;h.mesh.stopMusic(p.grant);p.closeOutput();});}
async function stopAndObserve(publisher,listener,pubId,withAv){
  await stopPublisher(publisher);
  await until("music sender detached",()=>publisher.page.evaluate(()=>Array.from(window.harness.mesh.links.values()).every(l=>Array.from(l.roles).every(([t,role])=>role!=="music"||!t.sender.track))));
  const evidence=await observe("music stopped, independent AV remains",listener,pubId,(a,b)=>musicQuiet(a.music,b.music)&&silent(b)&&(!withAv||avGrowth(a,b)));
  await clearListener(listener);return evidence;
}

export async function musicOnly(a,b,c,d){
  const ids=await Promise.all([a,b,c,d].map(peerId));
  // The fourth client uses the real production legacy layout path, with only
  // capability discovery suppressed by the harness. It is not an old build.
  for(const [i,client] of [a,b,c,d].entries()){
    const actual=await client.page.evaluate(()=>{
      const h=window.harness;return {scope:!!h.mesh.musicScope(),capture:h.captureCalls,local:h.meshView.local!==null,links:Array.from(h.mesh.links.values()).map(l=>({id:l.spec.id,layout:l.layout,roles:Array.from(l.roles.values()),mids:l.pc.getTransceivers().map(t=>t.mid),hasSender:l.pc.getTransceivers().some(t=>!!t.sender.track)}))};
    });
    assert.equal(actual.scope,i!==3);assert.equal(actual.capture,0);assert.equal(actual.local,false);assert.equal(actual.links.length,3);
    for(const l of actual.links){const expected=i===3||l.id===ids[3]?1:2;assert.equal(l.layout,expected);assert.deepEqual(l.roles,expected===2?["voice","camera","music"]:["voice","camera"]);assert.equal(new Set(l.mids).size,l.roles.length);assert.ok(l.mids.every(mid=>typeof mid==="string"&&mid.length));assert.equal(l.hasSender,false);}
  }
  const pubId=await begin(a,b);
  const first=await observe("music-only stereo without device capture",b,pubId,musicGrowth);
  assert.ok(await c.page.evaluate(id=>{const h=window.harness,stream=h.meshView.remoteMusic[id];return !!stream&&stream.getAudioTracks().length===1&&stream.getAudioTracks().every(t=>!t.enabled)&&!h.meshView.selectedMusic;},pubId),"Unselected listener was enabled");
  assert.ok(await d.page.evaluate(id=>{const h=window.harness,l=h.mesh.links.get(id);return l.layout===1&&l.pc.getTransceivers().length===2&&!h.mesh.musicScope()&&!h.meshView.remoteMusic[id]&&!h.meshView.selectedMusic;},pubId),"Legacy listener acquired music");
  for(const client of [a,b,c,d])assert.ok(await client.page.evaluate(()=>{const h=window.harness;return h.captureCalls===0&&!h.meshView.local&&!h.meshView.microphone&&!h.meshView.camera;}),"Music triggered capture");
  const stopped=await stopAndObserve(a,b,pubId,false);
  const reverseId=await begin(b,a);
  const reverse=await observe("answerer publishes decoded stereo",a,reverseId,musicGrowth);
  await stopAndObserve(b,a,reverseId,false);
  return {layout2Clients:3,layout1Clients:1,captureCalls:0,first,stopped,reverse};
}

export async function musicWithAv(a,b){
  const pubId=await begin(a,b);
  const initial=await observe("simultaneous voice video and stereo",b,pubId,(x,y)=>avGrowth(x,y)&&musicGrowth(x,y));
  await a.page.evaluate(()=>{const p=window.harness.musicProbe;p.savedConnection=p.oldLink.pc;});
  const paused=await stopAndObserve(a,b,pubId,true);
  const resumedId=await begin(a,b);assert.equal(resumedId,pubId);
  assert.ok(await a.page.evaluate(()=>{const p=window.harness.musicProbe;return p.oldLink.pc===p.savedConnection&&p.oldLink.pc.connectionState==="connected";}),"Music resume replaced the AV connection");
  const resumed=await observe("fresh music grant restores stereo with same AV",b,pubId,(x,y)=>avGrowth(x,y)&&musicGrowth(x,y));
  // Store actual RTC and receiver identity for the subsequent real gossip cutover.
  await b.page.evaluate(id=>{const h=window.harness,p=h.musicProbe;p.oldLink=h.mesh.links.get(id);p.oldReceiver=h.meshView.selectedMusic.stream.getAudioTracks()[0];},pubId);
  return {initial,paused,resumed,samePeerConnection:true};
}

export async function guestCutover(b){
  assert.ok(await b.page.evaluate(()=>{const h=window.harness,p=h.musicProbe;return p.oldLink.closed&&p.oldReceiver.readyState==="ended"&&!h.meshView.selectedMusic&&p.scope!==h.mesh.musicScope()&&!h.mesh.selectMusic(p.scope,p.grant.publisher);}),"Old music listener survived scope cutover");
  await b.page.evaluate(()=>window.harness.musicProbe.closeOutput());
  return {oldReceiverEnded:true,staleScopeRejected:true};
}
export async function ownerCutover(a){
  assert.ok(await a.page.evaluate(()=>{const h=window.harness,p=h.musicProbe;return p.owned.readyState==="ended"&&p.source.readyState==="live"&&p.scope!==h.mesh.musicScope()&&!h.mesh.publishMusic(p.grant,p.source)&&Array.from(h.mesh.links.values()).every(l=>Array.from(l.roles).every(([t,r])=>r!=="music"||!t.sender.track));}),"Music publication survived owner location change");
  return {oldSenderEnded:true,staleGrantRejected:true,noAutomaticPublication:true};
}
export async function musicReturned(a,b){
  await ownerCutover(a);
  assert.ok(await b.page.evaluate(()=>{const h=window.harness,p=h.musicProbe;return p.oldReceiver.readyState==="ended"&&!h.meshView.selectedMusic&&p.scope!==h.mesh.musicScope()&&!h.mesh.selectMusic(p.scope,p.grant.publisher);}),"A-B-A resurrected old selection");
  const pubId=await begin(a,b);
  const fresh=await observe("fresh scope and grant restore real stereo",b,pubId,(x,y)=>avGrowth(x,y)&&musicGrowth(x,y));
  await stopAndObserve(a,b,pubId,true);
  return {staleScopeRejected:true,fresh};
}
export async function passiveMusic(second){
  assert.ok(await second.page.evaluate(()=>{const h=window.harness;return h.captureCalls===0&&h.meshView.state?.occupied===true&&!h.mesh.musicScope()&&!h.meshView.selectedMusic&&h.mesh.links.size===0;}),"Passive tab acquired music permission");
}
export async function lostTransport(a,b,groups,remaining){
  const pubId=await begin(a,b);await observe("music active before disconnect",b,pubId,(x,y)=>avGrowth(x,y)&&musicGrowth(x,y));
  await b.page.evaluate(id=>{const h=window.harness,p=h.musicProbe;p.oldLink=h.mesh.links.get(id);p.oldReceiver=h.meshView.selectedMusic.stream.getAudioTracks()[0];},pubId);
  await a.closeSocket();await groups([remaining]);
  assert.ok(await a.page.evaluate(()=>{const h=window.harness,p=h.musicProbe;return p.owned.readyState==="ended"&&p.source.readyState==="live"&&!h.mesh.musicScope()&&!h.mesh.publishMusic(p.grant,p.source);}),"Transport loss did not revoke music source");
  assert.ok(await b.page.evaluate(()=>{const h=window.harness,p=h.musicProbe;return p.oldLink.closed&&p.oldReceiver.readyState==="ended"&&!h.meshView.selectedMusic;}),"Disconnected publisher still selected");
  for(const client of [a,b])await client.page.evaluate(()=>window.harness.musicProbe.dispose());
  return {senderEnded:true,receiverEnded:true,noStaleGrant:true};
}
