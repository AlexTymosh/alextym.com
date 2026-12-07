import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities");
const out=mkdtempSync(join(tmpdir(),"sameplace-oligarch-scene-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const host=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES2020","--lib","ES2020,DOM","--module","commonjs","--rootDir",source,"--outDir",out,resolve(source,"oligarch-ui/scene-effects.ts")],{stdio:"inherit"});
const local=createRequire(join(out,"entry.cjs"));
const {AnimationRuntime}=local("./animation-runtime.js");
const {readBoard}=local("./oligarch-ui/board-model.js");
const {participantFor,presentPerson,cameraFor,revisionEvents,currentDice,currentDraw,movementRoute,routeKeyframes}=local("./oligarch-ui/scene-model.js");
const {installSceneEffects,playEffect}=local("./oligarch-ui/scene-effects.js");
const fixture=JSON.parse(readFileSync(new URL("./oligarch-finance.fixture.json",import.meta.url),"utf8"));
const board=readBoard(fixture.views.alice);
assert.ok(board);
const alice=board.players[0].seat,bob=board.players[1].seat;
const event=(kind,args,seat=alice,revision=2,ordinal=0,activity_id="a")=>({kind,activity_id,revision,ordinal,payload:{seat,args}});
const frame=(b=board,revision=2,activityId="a")=>({board:b,revision,activityId});
const setPosition=(b,seat,position)=>({...b,players:b.players.map(p=>p.seat===seat?{...p,position,jailed:false}:p)});
const cellId=(b,i)=>b.cells[i].asset?.cell??`nonasset_${i}`;
const path=(from,to,distance,ordinal=0)=>event("moved",[cellId(board,from),cellId(board,to),distance],alice,2,ordinal);

test("seat bindings survive reordering, but reject replacement mismatch, duplicate identities and bots",()=>{
  const views=[{seat_id:"s1",participant_id:"p1",controller:"human"},{seat_id:"s2",participant_id:"p2",controller:"human"}];
  const sessions=[{seat_id:"s2",participant_id:"p2"},{seat_id:"s1",participant_id:"p1"}];
  assert.equal(participantFor("s1",views,sessions),"p1");
  assert.equal(participantFor("s1",views,[...sessions,{seat_id:"s1",participant_id:"p3"}]),null);
  assert.equal(participantFor("s1",views,[sessions[0],{seat_id:"s1",participant_id:"new"}]),null);
  assert.equal(participantFor("s1",[{...views[0],controller:"bot"},views[1]],sessions),null);
  assert.equal(participantFor("s1",[views[0],{...views[1],participant_id:"p1"}],sessions),null);
  assert.equal(participantFor("s1",[],sessions),null);
  assert.equal(participantFor("s1",[{...views[0],participant_id:null}],sessions),null);
  assert.equal(participantFor("s1",[{...views[0],participant_id:"new"},views[1]],[sessions[0],{seat_id:"s1",participant_id:"new"}]),"new");
});
test("only current presence and camera-on peers can attach media, never a retained old stream",()=>{
  const people=[{id:"p1",self:true},{id:"p2",self:false}],self=presentPerson("p1",people),other=presentPerson("p2",people);
  const localStream={name:"self"},remoteStream={name:"remote"},oldStream={name:"old"};
  const media={state:{joined:true,peers:[{id:"p2",camera:true}]},local:localStream,camera:true,remote:{p2:remoteStream,old:oldStream}};
  assert.equal(cameraFor(self,media,true),localStream);
  assert.equal(cameraFor(other,media,true),remoteStream);
  assert.equal(cameraFor(other,media,false),null);
  assert.equal(cameraFor(presentPerson("old",people),media,true),null);
  assert.equal(cameraFor(other,{...media,state:{joined:true,peers:[]}},true),null);
  assert.equal(cameraFor(other,{...media,state:{joined:true,peers:[{id:"p2",camera:false}]}},true),null);
  assert.equal(cameraFor(other,{...media,state:{joined:false,peers:media.state.peers}},true),null);
  assert.equal(cameraFor(self,{...media,camera:false},true),null);
  assert.equal(cameraFor(other,{...media,remote:{}},true),null);
  assert.equal(presentPerson("p2",[...people,other]),null);
  assert.equal(presentPerson("p1",[...people,{id:"duplicate",self:true}]),null);
  assert.equal(cameraFor(other,{...media,state:{joined:true,peers:[...media.state.peers,...media.state.peers]}},true),null);
});
test("dice and drawn card use only current, valid public events with exact confirmed values",()=>{
  const roll=event("rolled",[2,5]),utility=event("utility_roll",[6,1],alice,2,2),draw=event("card_drawn",["city","a01",bob],alice,2,1);
  assert.deepEqual(currentDice(frame(),[utility,roll,draw]),{kind:"utility_roll",seat:alice,values:[6,1]});
  assert.deepEqual(currentDraw(frame(),[roll,draw]),{seat:alice,deck:"city",card:"a01",guest:bob});
  assert.equal(currentDice(frame(),[event("rolled",[0,5])]),null);
  assert.equal(currentDice(frame(),[event("rolled",[2,5],"unknown")]),null);
  assert.equal(currentDice(frame(),[event("rolled",[2,5],alice,1)]),null);
  assert.equal(currentDice(frame(),[event("rolled",[2,5],alice,2,0,"other")]),null);
  assert.equal(currentDraw(frame(),[event("card_drawn",["city","a01",alice])]),null);
  assert.equal(currentDraw(frame(),[event("card_drawn",["city","<script>",null])]),null);
  assert.equal(currentDraw(frame(),[event("trade_propose",["city","a01",null])]),null);
  assert.deepEqual(revisionEvents("a",2,[roll,roll,draw]),[draw]);
});
test("movement follows exact adjacent snapshots, including wrap and reverse, with stable final positions",()=>{
  const n=board.cells.length,prev=frame(setPosition(board,alice,n-2),1),next=frame(setPosition(board,alice,1));
  const move=path(n-2,1,3);
  assert.deepEqual(movementRoute(prev,next,move,[move]),[n-2,n-1,0,1]);
  const reverse=path(1,n-2,-3);
  assert.deepEqual(movementRoute(frame(next.board,1),frame(prev.board),reverse,[reverse]),[1,0,n-1,n-2]);
  assert.deepEqual(routeKeyframes(n,[n-1,0,1]).map(k=>k.offset),[0,.5,1]);
  assert.deepEqual(routeKeyframes(n,[0,n]),[]);
  assert.deepEqual(routeKeyframes(n,[0]),[]);
  assert.equal(next.board.players.find(p=>p.seat===alice).position,1);
});
test("never invent a movement across a revision gap, chained card, jail, wrong cell or stale snapshot",()=>{
  const prev=frame(setPosition(board,alice,1),1),next=frame(setPosition(board,alice,4)),move=path(1,4,3);
  assert.deepEqual(movementRoute(null,next,move,[move]),[]);
  assert.deepEqual(movementRoute({...prev,revision:0},next,move,[move]),[]);
  assert.deepEqual(movementRoute(prev,{...next,activityId:"b"},move,[move]),[]);
  assert.deepEqual(movementRoute(prev,next,move,[move,path(4,5,1,1)]),[]);
  assert.deepEqual(movementRoute(prev,next,move,[move,event("jailed",["jail"],alice,2,1)]),[]);
  assert.deepEqual(movementRoute(prev,next,move,[move,move]),[]);
  assert.deepEqual(movementRoute(prev,frame(setPosition(board,alice,5)),move,[move]),[]);
  const wrong=event("moved",["wrong",cellId(board,4),3]);
  assert.deepEqual(movementRoute(prev,next,wrong,[wrong]),[]);
  assert.deepEqual(movementRoute(prev,frame({...next.board,retired:[alice]}),move,[move]),[]);
});

function fakeNode(calls,{auto=true}={}){
  return {animate(frames,opts){let resolve,reject;const finished=new Promise((a,b)=>{resolve=a;reject=b;});const handle={finished,cancel(){calls.push({kind:"cancel"});reject(Error("cancelled"));}};calls.push({kind:"play",frames,opts,finish:resolve});if(auto)resolve();return handle;}};
}
function fakeLayer(calls,{auto=true}={}){
  const markers=new Set();
  return {markers,animate(){throw Error("layer is not animated")},ownerDocument:{createElement(){return {...fakeNode(calls,{auto}),dataset:{},style:{setProperty(){}},setAttribute(){},remove(){markers.delete(this);}};}},appendChild(marker){markers.add(marker);}};
}
const nextMicrotask=()=>new Promise(resolve=>setImmediate(resolve));
test("real runtime plays confirmed dice, movement, payment and card, then removes transient marker",async()=>{
  const calls=[],layer=fakeLayer(calls),nodes={"oligarch.dice":fakeNode(calls),"oligarch.motion":layer,"oligarch.card":fakeNode(calls),[`oligarch.cash.${alice}`]:fakeNode(calls)};
  const previous=frame(setPosition(board,alice,1),1),current=frame(setPosition(board,alice,4)),events=[event("rolled",[1,2]),path(1,4,3,1),event("card_drawn",["city","a01",null],alice,2,2),event("paid",[bob,10,"rent"],alice,2,3)];
  const runtime=new AnimationRuntime(name=>nodes[name]??null);
  installSceneEffects(runtime,()=>({previous,current,events}));
  runtime.accept("a",1,[]);runtime.accept("a",2,revisionEvents("a",2,events));await runtime.idle();
  assert.deepEqual(calls.map(c=>c.opts.duration),[700,345,500,280]);assert.equal(layer.markers.size,0);
  runtime.accept("a",2,events);await runtime.idle();assert.equal(calls.length,4);runtime.dispose();
});
test("movement marker is cancelled and removed on a newer revision or disposal",async()=>{
  const calls=[],layer=fakeLayer(calls,{auto:false}),previous=frame(setPosition(board,alice,1),1),current=frame(setPosition(board,alice,4)),events=[path(1,4,3)];
  const runtime=new AnimationRuntime(name=>name==="oligarch.motion"?layer:null);
  installSceneEffects(runtime,()=>({previous,current,events}));
  runtime.accept("a",1,[]);runtime.accept("a",2,events);await nextMicrotask();assert.equal(layer.markers.size,1);
  runtime.accept("a",3,[]);await nextMicrotask();assert.equal(layer.markers.size,0);assert.equal(calls.filter(c=>c.kind==="cancel").length,1);
  runtime.dispose();
});
test("initial snapshot, gaps, reduced motion and missing browser animation never block commands",async()=>{
  let played=0;
  const r=new AnimationRuntime(()=>({animate(){played++;throw Error("unexpected")}}),()=>true),events=[event("rolled",[2,3])];
  installSceneEffects(r,()=>({previous:null,current:frame(),events}));r.accept("a",1,[]);r.accept("a",2,events);await r.idle();assert.equal(played,0);r.dispose();
  const signal=new AbortController();await playEffect({},[{opacity:1}],100,signal.signal);signal.abort();await playEffect({animate(){throw Error("must not call")}},[{opacity:1}],100,signal.signal);
});
