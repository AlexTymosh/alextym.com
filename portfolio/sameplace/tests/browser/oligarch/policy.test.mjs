import assert from "node:assert/strict";
import {test} from "node:test";
import {mediaState,pairId,participantId,relayTarget,percentile,summarizeFrames,assertMedia,assertLayout,assertPresentedVideo} from "./policy.mjs";
const tracks=Array.from({length:6},()=>({camera:true,microphone:true}));
const healthy=[{kind:"audio",ready:"live",muted:false},{kind:"video",ready:"live",muted:false}];
const good={camera:true,microphone:true,error:"",relayFailures:0,connections:Array(5).fill("connected"),local:healthy,remote:Array(5).fill(healthy)};
const videos=Array(6).fill({width:640,height:360,paused:false,frames:4});
const layout={cells:40,seats:6,documentWidth:390,viewportWidth:390,stageWidth:920,stageHeight:920,scrollClientWidth:380,scrollWidth:940};
test("six participants have 15 symmetric unique peer pairs and opposite offerers",()=>{
  assert.equal(mediaState(0,tracks).scope_revision,1);assert.equal(mediaState(0,tracks).mode,"location");
  const ids=new Set();for(let i=0;i<6;i++)for(let j=i+1;j<6;j++){const a=mediaState(i,tracks).peers.find(x=>x.id===participantId(j)),b=mediaState(j,tracks).peers.find(x=>x.id===participantId(i));assert.equal(a.pair,b.pair);assert.notEqual(a.offerer,b.offerer);ids.add(a.pair);}assert.equal(ids.size,15);
});
test("relay only a matching local pair; reject self and unknown peers",()=>{
  const f={type:"media.signal",target:participantId(2),pair:pairId(0,2),signal:{kind:"offer",sdp:"synthetic"}};assert.equal(relayTarget(0,f,6).target,2);assert.equal(relayTarget(0,f,6).frame.from,participantId(0));assert.throws(()=>relayTarget(0,{...f,pair:"bad"},6));assert.throws(()=>relayTarget(0,{...f,target:participantId(0)},6));assert.throws(()=>relayTarget(0,{...f,target:participantId(7)},6));
});
test("nearest rank quantiles and zero-length samples",()=>{assert.equal(percentile([40,10,20,30],.5),20);assert.equal(percentile([40,10,20,30],.95),40);assert.equal(percentile([],.95),null);assert.throws(()=>percentile([NaN],.95));});
test("frame rate derives from elapsed frame intervals, not timer count",()=>{const r=summarizeFrames({visible:true,hiddenEvents:0,elapsedMs:1000,intervals:Array(60).fill(1000/60),travelAdded:1,travelRemoved:1});assert.equal(r.fps,60);assert.equal(r.p95Ms,16.67);assert.equal(r.longTasks,null);});
test("reject hidden, tiny and invalid frame samples",()=>{const r={visible:true,hiddenEvents:0,elapsedMs:1000,intervals:Array(60).fill(16)};assert.throws(()=>summarizeFrames({...r,hiddenEvents:1}));assert.throws(()=>summarizeFrames({...r,intervals:[1]}));assert.throws(()=>summarizeFrames({...r,intervals:[...r.intervals,-1]}));});
test("media readiness needs every connection, audio, video and active playback",()=>{assert.doesNotThrow(()=>assertMedia(good,videos,6));assert.throws(()=>assertMedia({...good,remote:good.remote.slice(1)},videos,6));assert.throws(()=>assertMedia({...good,local:[healthy[0]]},videos,6));assert.throws(()=>assertMedia(good,[...videos.slice(1),{...videos[0],frames:0}],6));assert.throws(()=>assertMedia({...good,connections:["connected"]},videos,6));});
test("intentional inner board scrolling is accepted; document overflow is not",()=>{assert.doesNotThrow(()=>assertLayout(layout,6));assert.throws(()=>assertLayout({...layout,documentWidth:920},6));assert.throws(()=>assertLayout({...layout,cells:39},6));});

const presented=[{seat:"p1",callbacks:30,mediaFirst:1,mediaLast:3,minRatio:1,sameElement:true,visibleAtEnd:true},{seat:"p2",callbacks:29,mediaFirst:2,mediaLast:4,minRatio:1,sameElement:true,visibleAtEnd:true}];
const deltas=[{seat:"p1",frames:30,dropped:30},{seat:"p2",frames:30,dropped:2}];
test("independent composition evidence distinguishes all-dropped counter from frozen video",()=>{assert.doesNotThrow(()=>assertPresentedVideo(presented,deltas,2));assert.throws(()=>assertPresentedVideo([{...presented[0],callbacks:0},presented[1]],deltas,2));});
test("reject offscreen or replaced video",()=>{for(const patch of [{minRatio:0},{visibleAtEnd:false},{sameElement:false}])assert.throws(()=>assertPresentedVideo([{...presented[0],...patch},presented[1]],deltas,2));});
test("reject stagnant media time, duplicate seats and invalid deltas",()=>{assert.throws(()=>assertPresentedVideo([{...presented[0],mediaLast:1},presented[1]],deltas,2));assert.throws(()=>assertPresentedVideo([presented[0],presented[0]],deltas,2));for(const patch of [{frames:0},{dropped:-1},{dropped:31}])assert.throws(()=>assertPresentedVideo(presented,[{...deltas[0],...patch},deltas[1]],2));});
