import assert from "node:assert/strict";

export const participantId=i=>(i+1).toString(16).padStart(32,"0");
export const pairId=(i,j)=>(1+Math.min(i,j)*16+Math.max(i,j)).toString(16).padStart(32,"0");
export function mediaState(index,tracks){
  return {type:"media.state",meeting_id:"b".repeat(32),scope_revision:1,mode:"location",joined:true,occupied:false,muted:false,ice_servers:[],peers:tracks.flatMap((t,i)=>i===index?[]:[{id:participantId(i),pair:pairId(i,index),offerer:index<i,muted:false,microphone:t.microphone,camera:t.camera}])};
}
export function relayTarget(index,frame,count){
  const target=Array.from({length:count},(_,i)=>i).find(i=>participantId(i)===frame?.target);
  assert.ok(frame?.type==="media.signal"&&target!==undefined&&target!==index&&frame.pair===pairId(index,target)&&["offer","answer","ice"].includes(frame.signal?.kind),"invalid local media relay");
  return {target,frame:{type:"media.signal",from:participantId(index),pair:frame.pair,signal:frame.signal}};
}
export function percentile(values,p){
  assert.ok(p>0&&p<=1&&values.every(v=>Number.isFinite(v)&&v>=0));
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.ceil(p*sorted.length)-1];
}
const round=n=>Math.round(n*100)/100;
export function summarizeFrames(raw){
  assert.ok(raw.visible&&raw.hiddenEvents===0,"foreground sample was hidden");
  assert.ok(Number.isFinite(raw.elapsedMs)&&raw.elapsedMs>0&&raw.intervals.length>=10,"insufficient frame sample");
  assert.ok(raw.intervals.every(x=>Number.isFinite(x)&&x>0),"invalid intervals");
  const sum=raw.intervals.reduce((a,b)=>a+b,0);
  return {elapsedMs:round(raw.elapsedMs),frames:raw.intervals.length,fps:round(raw.intervals.length*1000/raw.elapsedMs),intervalFps:round(raw.intervals.length*1000/sum),frameSpanMs:round(sum),p50Ms:round(percentile(raw.intervals,.5)),p95Ms:round(percentile(raw.intervals,.95)),p99Ms:round(percentile(raw.intervals,.99)),maxMs:round(raw.intervals.reduce((a,b)=>Math.max(a,b),0)),over33Ms:raw.intervals.filter(v=>v>33.34).length,over50Ms:raw.intervals.filter(v=>v>50).length,longTasks:raw.longTasks??null,travelAdded:raw.travelAdded,travelRemoved:raw.travelRemoved};
}
export function assertMedia(state,video,count){
  assert.equal(state.camera,true,"local camera off");assert.equal(state.microphone,true,"local mic off");
  assert.equal(state.error,"");assert.equal(state.relayFailures,0);
  assert.equal(state.connections.length,count-1,"peer count");assert.ok(state.connections.every(x=>x==="connected"),"peer disconnected");
  const healthy=tracks=>["audio","video"].every(kind=>tracks.some(t=>t.kind===kind&&t.ready==="live"&&!t.muted));
  assert.ok(healthy(state.local),"local tracks missing");assert.equal(state.remote.length,count-1,"remote count");assert.ok(state.remote.every(healthy),"remote tracks missing");
  assert.equal(video.length,count,"visible tiles count");assert.ok(video.every(v=>v.width>0&&v.height>0&&!v.paused&&v.frames>0),"video playback missing");
}
export function assertLayout(layout,count){
  assert.equal(layout.cells,40,"missing board cells");assert.equal(layout.seats,count,"missing avatar slots");
  assert.ok(layout.documentWidth<=layout.viewportWidth+2,"horizontal page overflow");
  assert.ok(layout.stageWidth>0&&layout.stageHeight>0,"invalid stage geometry");
  assert.ok(layout.scrollClientWidth>0&&layout.scrollWidth>=layout.scrollClientWidth,"invalid board scroll container");
}

/** Require independently observed composition on the same visible video element.
 * Playback quality counters remain diagnostic; all-dropped plus rVFC is flagged
 * separately rather than confused with a proven frozen stream. */
export function assertPresentedVideo(samples,deltas,count){
  assert.equal(samples.length,count,"presentation sample count");
  assert.equal(deltas.length,count,"video delta count");
  assert.equal(new Set(samples.map(v=>v.seat)).size,count,"duplicate presentation seat");
  assert.equal(new Set(deltas.map(v=>v.seat)).size,count,"duplicate video counter seat");
  for(const v of samples){
    const d=deltas.find(x=>x.seat===v.seat);
    assert.ok(d&&Number.isSafeInteger(d.frames)&&d.frames>0&&Number.isSafeInteger(d.dropped)&&d.dropped>=0&&d.dropped<=d.frames,"invalid video counter delta");
    assert.ok(v.sameElement&&v.visibleAtEnd&&Number.isFinite(v.minRatio)&&v.minRatio>=.99,"video element replaced or outside viewport during sample");
    assert.ok(Number.isSafeInteger(v.callbacks)&&v.callbacks>=2&&Number.isFinite(v.mediaFirst)&&Number.isFinite(v.mediaLast)&&v.mediaLast>v.mediaFirst,"video stopped presenting advancing frames during animations");
  }
}
