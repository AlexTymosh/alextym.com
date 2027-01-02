// Opt-in local fixture instrumentation only. No production code or credentials.
// Installed before MeshProvider creates the ordinary browser peer connections.
export function installPeerProbe(){
  const Native=window.RTCPeerConnection, peers=new Set();
  window.RTCPeerConnection=new Proxy(Native,{construct(target,args,newTarget){
    const pc=Reflect.construct(target,args,newTarget);peers.add(pc);return pc;
  }});
  window.captainsProfilePeers=()=>[...peers].filter(pc=>pc.connectionState!=="closed");
}

// Kept self-contained so Playwright can serialize it into the fixture page.
export async function measureBrowserWindow({seconds,expectedPeers,expectedVideos}){
  const q=(values,p)=>values.length?values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]:null;
  const finite=v=>typeof v==="number"&&Number.isFinite(v);
  const round=v=>finite(v)?Math.round(v*100)/100:null;
  const selector='[data-captains-score-seat] video,[data-captains-boat-seat] video';
  const sampleVideo=v=>{const quality=v.getVideoPlaybackQuality();return {frames:quality.totalVideoFrames,dropped:quality.droppedVideoFrames,time:v.currentTime};};
  const take=async()=>{
    const peers=window.captainsProfilePeers(),rows=new Map(),rtts=[],jitters=[],states=peers.map(p=>p.connectionState);
    const results=await Promise.allSettled(peers.map(p=>p.getStats()));
    results.forEach((result,index)=>{
      if(result.status!=="fulfilled")return;
      result.value.forEach(s=>{
        const kind=s.kind??s.mediaType;
        if(["inbound-rtp","outbound-rtp"].includes(s.type)&&["audio","video"].includes(kind)){
          rows.set(`${index}:${s.id}`,{kind,type:s.type,timestamp:s.timestamp,bytes:s.type==="inbound-rtp"?s.bytesReceived:s.bytesSent,packets:s.type==="inbound-rtp"?s.packetsReceived:s.packetsSent,lost:s.packetsLost,decoded:s.framesDecoded,dropped:s.framesDropped,encoded:s.framesEncoded});
          if(s.type==="inbound-rtp"&&finite(s.jitter))jitters.push(s.jitter*1000);
        }
        if(s.type==="candidate-pair"&&s.state==="succeeded"&&s.nominated&&finite(s.currentRoundTripTime))rtts.push(s.currentRoundTripTime*1000);
      });
    });
    return {peers,rows,rtts,jitters,states,errors:results.filter(r=>r.status!=="fulfilled").length};
  };
  const before=await take(), videos=[...document.querySelectorAll(selector)], videoBefore=videos.map(sampleVideo);
  const initial=window.captainsFixture.profileStatus(), heapStart=performance.memory?.usedJSHeapSize??null;
  const intervals=[],longTasks=[];let last=null,raf=0,observer=null,hidden=document.visibilityState!=="visible";
  const visibility=()=>{if(document.visibilityState!=="visible")hidden=true;};
  document.addEventListener("visibilitychange",visibility);
  if(globalThis.PerformanceObserver?.supportedEntryTypes?.includes("longtask")){
    observer=new PerformanceObserver(list=>{for(const e of list.getEntries())longTasks.push(e.duration);});
    observer.observe({entryTypes:["longtask"]});
  }
  const start=performance.now();
  const frame=t=>{if(last!==null)intervals.push(t-last);last=t;raf=requestAnimationFrame(frame);};
  raf=requestAnimationFrame(frame);
  try{await new Promise(resolve=>setTimeout(resolve,seconds*1000));}
  finally{cancelAnimationFrame(raf);document.removeEventListener("visibilitychange",visibility);if(observer){for(const e of observer.takeRecords())longTasks.push(e.duration);observer.disconnect();}}
  const elapsed=performance.now()-start, end=window.captainsFixture.profileStatus();
  const videoAfter=videos.map(sampleVideo),currentVideos=[...document.querySelectorAll(selector)];
  const after=await take(),heapEnd=performance.memory?.usedJSHeapSize??null;
  const samePeers=before.peers.length===after.peers.length&&before.peers.every((pc,i)=>pc===after.peers[i]);
  const streams={};let unmatched=0;
  for(const [key,a] of after.rows){
    const b=before.rows.get(key);const dt=b?(a.timestamp-b.timestamp)/1000:0;
    if(!samePeers||!b||a.type!==b.type||a.kind!==b.kind||!(dt>0)||!finite(a.bytes)||!finite(b.bytes)||a.bytes<b.bytes){unmatched++;continue;}
    const name=`${a.type==='inbound-rtp'?'in':'out'}_${a.kind}`;
    const s=streams[name]??={matched:0,kbps:0,packets:0,packetsLost:0,framesDecoded:0,framesDropped:0,framesEncoded:0};
    s.matched++;s.kbps+=(a.bytes-b.bytes)*8/dt/1000;
    for(const [source,dest] of [["packets","packets"],["lost","packetsLost"],["decoded","framesDecoded"],["dropped","framesDropped"],["encoded","framesEncoded"]])if(finite(a[source])&&finite(b[source]))s[dest]+=a[source]-b[source];
  }
  for(const key of before.rows.keys())if(!after.rows.has(key))unmatched++;
  for(const s of Object.values(streams))s.kbps=round(s.kbps);
  const video=videos.map((v,i)=>({seat:v.closest('[data-captains-score-seat]')?.dataset.captainsScoreSeat??v.closest('[data-captains-boat-seat]')?.dataset.captainsBoatSeat??null,layout:v.closest('[data-captains-score-seat]')?"panel":"boat",frames:videoAfter[i].frames-videoBefore[i].frames,dropped:videoAfter[i].dropped-videoBefore[i].dropped,advanced:videoAfter[i].time>videoBefore[i].time,stillVisible:v.isConnected&&v.getBoundingClientRect().width>0&&v.getBoundingClientRect().height>0&&!v.paused}));
  const renderer=document.querySelector('[data-captains-renderer="three-webgl"]')!==null;
  const gpuCanvas=document.querySelector('[data-captains-three]');let gpu=null;
  try{const gl=gpuCanvas?.getContext("webgl2")??gpuCanvas?.getContext("webgl");if(gl){const ext=gl.getExtension("WEBGL_debug_renderer_info");gpu={renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),vendor:ext?gl.getParameter(ext.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),width:gpuCanvas.width,height:gpuCanvas.height};}}catch{/* optional diagnostics only */}
  const snapshotCount=end.count-initial.count;
  const ok=!hidden&&renderer&&intervals.length>0&&samePeers&&before.peers.length===expectedPeers&&before.states.every(s=>s==="connected")&&after.states.every(s=>s==="connected")&&before.errors===0&&after.errors===0&&video.length===expectedVideos&&currentVideos.length===expectedVideos&&videos.every(v=>currentVideos.includes(v))&&video.every(v=>v.frames>=2&&v.advanced&&v.stillVisible)&&snapshotCount>0&&end.tick-initial.tick===3*snapshotCount&&streams.in_video?.matched>=expectedPeers&&streams.out_video?.matched>=expectedPeers&&streams.in_video?.kbps>0&&streams.out_video?.kbps>0;
  return {ok:!!ok,elapsedMs:round(elapsed),hidden,renderer,gpu,snapshots:{count:snapshotCount,hz:round(snapshotCount*1000/elapsed),startTick:initial.tick,endTick:end.tick},frameCadence:{samples:intervals.length,fps:round(intervals.length*1000/elapsed),p50Ms:round(q(intervals,.5)),p95Ms:round(q(intervals,.95)),p99Ms:round(q(intervals,.99)),maxMs:round(q(intervals,1)),over33Ms:intervals.filter(x=>x>33.34).length,over50Ms:intervals.filter(x=>x>50).length},longTasks:observer?{count:longTasks.length,totalMs:round(longTasks.reduce((a,b)=>a+b,0)),maxMs:round(q(longTasks,1))}:null,heap:{start:heapStart,end:heapEnd},video,rtc:{peerCount:after.peers.length,states:after.states,samePeers,errors:before.errors+after.errors,unmatched,streams,rttMs:after.rtts.map(round),jitterMs:after.jitters.map(round)}};
}

// Same foreground document and live AV/voice sinks, but no game surface or feed.
export async function measureIdleCadence(seconds){
  const intervals=[];let previous=null,handle=0,hidden=document.hidden;
  const observe=()=>{if(document.hidden)hidden=true;};
  const frame=t=>{if(previous!==null)intervals.push(t-previous);previous=t;handle=requestAnimationFrame(frame);};
  document.addEventListener("visibilitychange",observe);const start=performance.now();handle=requestAnimationFrame(frame);
  try{await new Promise(resolve=>setTimeout(resolve,seconds*1000));}
  finally{cancelAnimationFrame(handle);document.removeEventListener("visibilitychange",observe);}
  const elapsed=performance.now()-start,sorted=intervals.slice().sort((a,b)=>a-b);
  return {ok:!hidden&&intervals.length>0&&!document.querySelector('[data-captains-board]'),hidden,elapsedMs:elapsed,samples:intervals.length,fps:intervals.length*1000/elapsed,p95Ms:sorted[Math.ceil(sorted.length*.95)-1]??null};
}
