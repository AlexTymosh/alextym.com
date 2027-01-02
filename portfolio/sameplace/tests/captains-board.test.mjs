import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url)),src=resolve(root,"portfolio/sameplace/frontend/src");
const host=createRequire(resolve(root,"frontend/package.json")),out=mkdtempSync(join(tmpdir(),"sameplace-captains-board-"));
let model,channelModule,avatars,art,SurfaceLifecycle,effectsModule,audioModule,finalBoard;
try{
  execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"activities/battle-of-captains-ui/board-view.ts"),join(src,"activities/realtime-channel.ts"),join(src,"activities/battle-of-captains-ui/avatar-model.ts"),join(src,"activities/battle-of-captains-ui/game-audio.ts"),join(src,"activities/battle-of-captains-ui/final-board.ts")]);
  ({finalBoard}=createRequire(import.meta.url)(join(out,"activities/battle-of-captains-ui/final-board.js")));
  const req=createRequire(import.meta.url);model=req(join(out,"activities/battle-of-captains-ui/board-model.js"));channelModule=req(join(out,"activities/realtime-channel.js"));avatars=req(join(out,"activities/battle-of-captains-ui/avatar-model.js"));art=req(join(out,"activities/battle-of-captains-ui/maritime-art.js"));({SurfaceLifecycle}=req(join(out,"activities/battle-of-captains-ui/surface-lifecycle.js")));effectsModule=req(join(out,"activities/battle-of-captains-ui/visual-effects.js"));audioModule=req(join(out,"activities/battle-of-captains-ui/game-audio.js"));
}finally{rmSync(out,{recursive:true,force:true});}
const {boardFrame,activeSeat,authority,heading,keyHeading,fit,pointerHeading,waterArea,SteeringInput,SEAT_COLORS}=model;
const {RealtimeChannel}=channelModule;
const {avatarRoster,avatarSource}=avatars;
const {avatarPose}=model;
test("maritime identities have one shared palette and eight motifs",()=>{assert.deepEqual(SEAT_COLORS,art.MARITIME_COLORS);assert.equal(new Set(art.MOTIFS).size,8);});
test("exposed edges omit internal lines and do not wrap rows",()=>{const grid={width:3,height:2,owners:[0,0,-1,-1,-1,0],protected:[]};const before=JSON.stringify(grid);const edges=art.exposedEdges(grid,0);assert.equal(edges.length,10);assert.ok(!edges.some(e=>e[0]===1&&e[2]===1&&Math.min(e[1],e[3])===0));assert.equal(JSON.stringify(grid),before);});
test("rounded boundary loops preserve every edge across all 512 binary 3x3 grids",()=>{
  for(let mask=0;mask<512;mask++){
    const grid={width:3,height:3,owners:Array.from({length:9},(_,i)=>mask&(1<<i)?0:-1),protected:[]};
    const original=JSON.stringify(grid),expected=art.exposedEdges(grid,0).map(e=>e.join(",")).sort(),actual=[];
    for(const loop of art.boundaryLoops(grid,0)){
      assert.deepEqual(loop[0],loop.at(-1));
      for(let i=1;i<loop.length;i++)actual.push([...loop[i-1],...loop[i]].join(","));
    }
    assert.deepEqual(actual.sort(),expected,`mask ${mask}`);assert.equal(JSON.stringify(grid),original);
  }
});
test("contour holes and diagonally touching territories remain separate",()=>{
  const hole={width:3,height:3,owners:[0,0,0,0,-1,0,0,0,0],protected:[]};
  const diagonal={width:2,height:2,owners:[0,-1,-1,0],protected:[]};
  assert.equal(art.boundaryLoops(hole,0).length,2);
  assert.equal(art.boundaryLoops(diagonal,0).length,2);
  assert.deepEqual(art.boundaryLoops(hole,7),[]);
});
const board=()=>({tick:3,remaining_ticks:3597,paused:false,finished:false,map_revision:0,width:4,height:4,owners:[0,0,-2,-1,...Array(12).fill(-1)],protected:[0,1],boats:[{seat:0,bot:null,status:"alive",position:[128,128],heading:0,area:2,path:[3],anchor:1,suspended:false,remaining_lives:null,protected_ticks:0,respawn_ticks:0,boost_ticks:0,cooldown_ticks:0,kills:0,deaths:0}]});
const snap=(projection=board(),extra={})=>({type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"running",role:"player",seat:0,generation:1,ack:-1,projection,...extra});
const state=snapshot=>({phase:"live",code:null,snapshot});
test("review accepts the saved dense chart without input authority; summaries and malformed poses stay blank",()=>{
  const result={ticks:3600,water:15,winners:[0],category:"training",reason:"time",
    players:[{seat:0,bot:null,status:"alive",area:2,peak:2,largest:0,kills:0,deaths:0}]};
  const chart={width:4,height:4,protected:[0,1],owners:"d1:220"+"1".repeat(13),poses:[[128,128,1.25]]};
  assert.equal(finalBoard(result,"a"),null);
  const frame=finalBoard({...result,chart},"a");
  assert.equal(frame.projection.board.boats[0].heading,1.25);
  assert.deepEqual(frame.projection.board.owners,board().owners);
  assert.equal(frame.projection.board.finished,true);
  assert.equal(authority(frame),null);
  for(const poses of [[],[null],[[128,128,16]],[[128,128,0,42]],[[128,128,0.1]]])
    assert.equal(finalBoard({...result,chart:{...chart,poses}},"a"),null);
});
const scope={room:"room",meeting:"meeting",connection:"conn",space:"space",activity:"activity",roomRevision:1,activityRevision:1};

test("all 16 server headings are clockwise from east",()=>{for(let i=0;i<16;i++)assert.equal(heading(Math.cos(i*Math.PI/8),Math.sin(i*Math.PI/8)),i);assert.equal(heading(0,0),null);assert.equal(heading(NaN,0),null);});
test("WASD arrows combine without duplicate direction weighting",()=>{assert.equal(keyHeading(new Set(["KeyD","ArrowRight","KeyW"])),14);assert.equal(keyHeading(new Set(["KeyA","KeyD"])),null);assert.equal(keyHeading(new Set(["KeyS","KeyA"])),6);assert.equal(keyHeading(new Set(["constructor","Escape"])),null);});
test("fit letterboxes without stretching the board",()=>{assert.deepEqual(fit(800,400,40,40),{x:200,y:0,scale:10});assert.deepEqual(fit(400,800,40,40),{x:0,y:200,scale:10});assert.equal(fit(0,400,40,40),null);});
test("pointer maps through letterboxing, rejects dead zone and outside board",()=>{const rect={left:20,top:30,width:800,height:400},p=[20*256,20*256];assert.equal(pointerHeading(rect,40,40,p,520,230),0);assert.equal(pointerHeading(rect,40,40,p,420,130),12);assert.equal(pointerHeading(rect,40,40,p,40,230),null);assert.equal(pointerHeading(rect,40,40,p,420,230),null);});
test("water denominator excludes land, includes protected bases",()=>{assert.equal(waterArea(board().owners),15);assert.equal(new Set(SEAT_COLORS).size,8);});
test("no data crosses activity, phase or tick fences",()=>{assert.ok(boardFrame(state(snap()),"activity"));assert.equal(boardFrame(state(snap()),"other"),null);assert.equal(boardFrame({...state(snap()),phase:"attaching"},"activity"),null);assert.equal(boardFrame(state(snap(board(),{tick:4})),"activity"),null);assert.equal(boardFrame({...state(snap()),code:"RETRY_REALTIME"},"activity"),null);});
test("spectator summary cannot become an input authority",()=>{const projection={tick:3,remaining_ticks:3597,areas:[2],boats:[{seat:0,status:"alive",kills:0}]};const summary={type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"running",role:"spectator",projection};const f=boardFrame(state(summary),"activity");assert.equal(f.projection.kind,"summary");assert.equal(activeSeat(f),null);assert.equal(authority(f),null);assert.equal(boardFrame(state(snap(projection)),"activity"),null);});
test("full board spectator is read only; a bot cannot be a human seat",()=>{const b=board();const s={type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"running",role:"spectator",projection:b};assert.equal(activeSeat(boardFrame(state(s),"activity")),null);b.boats[0].bot="Easy";assert.equal(boardFrame(state(snap(b)),"activity"),null);});
test("pause, respawn, finished or retirement blocks steering",()=>{assert.equal(activeSeat(boardFrame(state(snap(board(),{phase:"paused"})),"activity")),null);for(const status of ["respawning","eliminated","dnf"]){const b=board();b.boats[0].status=status;b.boats[0].position=null;assert.equal(activeSeat(boardFrame(state(snap(b)),"activity")),null);}const b=board();b.finished=true;assert.equal(activeSeat(boardFrame(state(snap(b)),"activity")),null);});
test("hold turns relative to current course; release keeps the latest heading",()=>{
  const input=new SteeringInput(),sent=[];const send=x=>{sent.push(x);return true;};
  input.setAuthority("a");input.keyDown("KeyD");assert.ok(input.flush(8,send,0));
  input.keyDown("KeyD",true);assert.equal(input.flush(8,send,10),false);
  assert.ok(input.flush(8,send,50));input.keyUp("KeyD");assert.equal(input.flush(8,send,100),false);
  assert.equal(sent.length,2);assert.ok(sent[0].heading>8&&sent[1].heading>sent[0].heading&&sent[1].heading<9);
  input.point(15.75);assert.ok(input.flush(8.125,send));assert.equal(sent.at(-1).heading,15.75);
  const target=pointerHeading({left:0,top:0,width:400,height:316},40,40,[5120,5120],300,197.5,.79);
  assert.equal(target,heading(10,5));assert.ok(!Number.isInteger(target));
});
test("retries only latest heading after backpressure; drops rejected boost",()=>{const input=new SteeringInput(),sent=[];input.setAuthority("a");input.keyDown("KeyD");input.keyDown("Space");assert.equal(input.flush(8,()=>false),false);input.keyUp("KeyD");input.keyDown("KeyW");assert.ok(input.flush(8,x=>{sent.push(x);return true;}));assert.deepEqual(sent,[{heading:12,boost:false}]);});
test("one boost per press; keyboard repeat cannot boost again",()=>{const input=new SteeringInput(),sent=[];input.setAuthority("a");input.keyDown("Space");input.flush(4,x=>{sent.push(x);return true;});input.keyDown("Space",true);assert.equal(input.flush(4,()=>true),false);assert.deepEqual(sent,[{heading:4,boost:true}]);});
test("fence changes and focus clear cancel pending local input",()=>{const input=new SteeringInput();input.setAuthority("a");input.keyDown("KeyA");input.keyDown("Space");input.setAuthority("b");assert.equal(input.flush(8,()=>true),false);input.keyDown("KeyS");input.clear();assert.equal(input.flush(8,()=>true),false);input.setAuthority(null);assert.equal(input.keyDown("KeyD"),false);});
test("actual RealtimeChannel receives commands with correct generation/seq; never replays on revision",()=>{let now=0;const sent=[];const channel=new RealtimeChannel(x=>{sent.push(x);return true;},undefined,()=>now);channel.setScope(scope);channel.attach();channel.receive(snap());const input=new SteeringInput();input.setAuthority(authority(boardFrame(channel.state,"activity")));input.keyDown("KeyD");assert.ok(input.flush(8,x=>channel.input(x)));assert.deepEqual(sent.at(-1).payload,{heading:8+68/256,boost:false});assert.equal(sent.at(-1).seq,0);channel.setScope({...scope,roomRevision:2});input.setAuthority(authority(boardFrame(channel.state,"activity")));now+=100;assert.equal(input.flush(8,x=>channel.input(x)),false);channel.receive(snap(board(),{generation:2}));input.setAuthority(authority(boardFrame(channel.state,"activity")));assert.equal(input.flush(8,x=>channel.input(x)),false);input.keyDown("KeyW");assert.ok(input.flush(8,x=>channel.input(x)));assert.equal(sent.at(-1).seq,0);assert.equal(sent.at(-1).epoch,"epoch");});

test("avatar mapping uses authoritative human order, never bots",()=>{
  const b=board();b.boats.push({...b.boats[0],seat:1,bot:"Easy",area:0,path:[],anchor:null});
  const f=boardFrame(state(snap(b)),"activity"),seats=[{participant_id:"human"}];
  assert.deepEqual(avatarRoster(f,seats,"human",["human"]),[{seat:0,participant:"human"}]);
  assert.deepEqual(avatarRoster(f,[...seats,{participant_id:"fake"}],"human",["human","fake"]),[]);
  assert.deepEqual(avatarRoster(f,seats,"other",["other","human"]),[]);
});
test("avatar roster fails closed on missing scope, summary, or duplicate seats",()=>{
  const f=boardFrame(state(snap()),"activity"),seats=[{participant_id:"human"}];
  assert.deepEqual(avatarRoster(null,seats,"human",["human"]),[]);
  assert.deepEqual(avatarRoster(f,seats,"human",[]),[]);
  assert.deepEqual(avatarRoster(f,[...seats,...seats],"human",["human"]),[]);
  const projection={tick:3,remaining_ticks:3597,areas:[2],boats:[{seat:0,status:"alive",kills:0}]};
  const summary=boardFrame(state({type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"running",role:"spectator",projection}),"activity");
  assert.deepEqual(avatarRoster(summary,seats,"human",["human"]),[]);
});
test("spectator roster omits absent and DNF participants without shifting seat numbers",()=>{
  const b=board();b.boats.push({...b.boats[0],seat:1,area:0,status:"dnf",position:null,path:[],anchor:null});
  const f=boardFrame(state({type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"running",role:"spectator",projection:b}),"activity");
  const seats=[{participant_id:"a"},{participant_id:"b"}];
  assert.deepEqual(avatarRoster(f,seats,"watch",["watch","a","b"]),[{seat:0,participant:"a"}]);
  assert.deepEqual(avatarRoster(f,seats,"watch",["watch","b"]),[]);
});
test("media uses only authorized scoped participant and current joined peer",()=>{
  const local={},remote={},people=[{id:"a",self:true,nickname:"A"},{id:"b",self:false,nickname:"B"}];
  const profiles=[{public_id:"b",display_name:"Captain B",photo_url:"photo"}];
  const media={local,remote:{b:remote},camera:true,state:{joined:true,peers:[{id:"b",camera:true}]}};
  assert.equal(avatarSource("a",people,profiles,media).stream,local);
  assert.deepEqual(avatarSource("b",people,profiles,media),{name:"Captain B",photo:"photo",stream:remote,camera:true});
  assert.equal(avatarSource("b",people.slice(0,1),profiles,media),null);
  assert.equal(avatarSource("b",people,profiles,{...media,state:{joined:true,peers:[]}}).stream,undefined);
  assert.equal(avatarSource("b",people,profiles,{...media,state:{joined:false,peers:media.state.peers}}).stream,undefined);
  assert.equal(avatarSource("b",people,profiles,{...media,restoring:true}).stream,undefined);
  assert.equal(avatarSource("a",people,profiles,{...media,camera:false}).stream,undefined);
  assert.equal(avatarSource("b",people,profiles,{...media,state:{joined:true,peers:[{id:"b",camera:false}]}}).photo,"photo");
});
test("avatar geometry uses CSS pixels, bounds, and top-edge flip",()=>{
  const a=fit(1600,800,40,40),p=avatarPose(3,[20,20],a,800,400,1600,800);
  assert.equal(p.seat,3);assert.equal(p.x,400);assert.ok(p.y<200);assert.ok(p.size>=26&&p.size<=48);
  const edge=avatarPose(0,[0,0],{x:0,y:0,scale:20},800,400,800,400);
  assert.ok(edge.x>=edge.size/2&&edge.y>=edge.size/2);
  assert.equal(avatarPose(0,[0,0],a,0,400,1600,800),null);
});
test("HUD uses exact water denominator and authoritative timer",()=>{
  const f=boardFrame(state(snap()),"activity"),hud=model.captainsHud(f);
  assert.equal(hud.clock,"2:00");assert.equal(hud.rows.length,1);
  assert.equal(hud.rows[0].share,200/15);assert.equal(hud.rows[0].mine,true);
  assert.equal(hud.rows[0].leading,true);assert.equal(model.captainsHud(null),null);
});
test("summary HUD uses cells, never guesses a percentage or bot identity",()=>{
  const projection={tick:3,remaining_ticks:29,areas:[3,4],boats:[{seat:0,status:"alive",kills:1},{seat:1,status:"alive",kills:0}]};
  const f=boardFrame(state({type:"activity.realtime.snapshot",activity_id:"activity",epoch:"epoch",tick:3,phase:"paused",role:"spectator",projection}),"activity");
  const hud=model.captainsHud(f);assert.equal(hud.clock,"0:01");assert.equal(hud.phase,"paused");
  assert.equal(hud.seat,null);assert.deepEqual(hud.rows.map(r=>[r.area,r.share,r.bot,r.mine]),[[3,null,null,false],[4,null,null,false]]);
});
test("area leadership excludes retired seats, does not declare a winner or break ties",()=>{
  const f={projection:{kind:"summary",summary:{tick:3,remaining_ticks:0,areas:[4,4,10,11],boats:[{seat:0,status:"alive",kills:4},{seat:1,status:"respawning",kills:0},{seat:2,status:"eliminated",kills:9},{seat:3,status:"dnf",kills:20}]}},phase:"running",seat:null};
  assert.deepEqual(model.captainsHud(f).rows.map(r=>r.leading),[false,false,false,false]);
  f.projection.summary.areas[0]=5;
  assert.deepEqual(model.captainsHud(f).rows.map(r=>r.leading),[true,false,false,false]);
});
test("eight-seat HUD retains bot slots and own seat in authoritative order",()=>{
  const b=board(),boat=b.boats[0];b.owners=[0,1,2,3,4,5,6,7,-2,...Array(7).fill(-1)];b.protected=[0,1];
  b.boats=Array.from({length:8},(_,i)=>({...boat,seat:i,bot:i===0?null:"Hard",area:1,path:[],anchor:null}));
  const hud=model.captainsHud(boardFrame(state(snap(b)),"activity"));
  assert.equal(hud.rows.length,8);assert.deepEqual(hud.rows.map(r=>r.seat),[0,1,2,3,4,5,6,7]);
  assert.equal(hud.rows[7].bot,"Hard");assert.deepEqual(hud.rows.filter(r=>r.mine).map(r=>r.seat),[0]);
  assert.ok(hud.rows.every(r=>r.share===100/15&&!r.leading));
});
// The optional compositor is independent of game and media authority.
test("optional renderer falls back and disposes once on drawing failure",async()=>{
  const surface=new SurfaceLifecycle();let draws=0,clears=0,disposes=0;
  await surface.start(async()=>({draw(){draws++;throw Error("lost");},clear(){clears++;},dispose(){disposes++;}}));
  surface.clear();assert.equal(clears,1);assert.equal(surface.draw({}),false);assert.equal(surface.draw({}),false);surface.dispose();surface.dispose();assert.equal(draws,1);assert.equal(disposes,1);
});
test("late renderer is never adopted after unmount",async()=>{
  let resolve,disposed=0,drawn=0;const surface=new SurfaceLifecycle();
  const pending=surface.start(()=>new Promise(done=>{resolve=done;}));await Promise.resolve();surface.dispose();
  resolve({draw(){drawn++;},clear(){},dispose(){disposed++;}});await pending;
  assert.equal(surface.draw({}),false);assert.equal(drawn,0);assert.equal(disposed,1);
});
test("failed initialization remains a Canvas2D fallback",async()=>{
  let failures=0,starts=0;const surface=new SurfaceLifecycle(()=>failures++);
  await surface.start(async()=>{starts++;throw Error("no WebGL");});await surface.start(async()=>{starts++;throw Error("unexpected retry");});
  assert.equal(surface.draw({}),false);assert.equal(failures,1);assert.equal(starts,1);surface.dispose();
});
test("revocation clears a mounted compositor before the next paint",async()=>{
  let visible=false;const surface=new SurfaceLifecycle();await surface.start(async()=>({draw(){visible=true;},clear(){visible=false;},dispose(){visible=false;}}));
  assert.equal(surface.draw({}),true);assert.equal(visible,true);surface.clear();assert.equal(visible,false);assert.equal(surface.draw({}),true);surface.dispose();assert.equal(visible,false);
});

const {VisualEffects,boostRings}=effectsModule;
function effectFrame(b,extra={}){return boardFrame({phase:"live",code:null,snapshot:snap(b,{tick:b.tick,...extra})},"activity");}
function effectBoard(tick=4,change={}){
  const b=board();b.tick=tick;b.remaining_ticks=3600-tick;Object.assign(b.boats[0],change);
  if(change.area===3)b.owners[3]=0;
  return b;
}
test("cosmetic pulses come from confirmed area and cut counters, not prediction",()=>{
  const e=new VisualEffects(),a=effectFrame(effectBoard()),b=effectFrame(effectBoard(5,{area:3,kills:1}));
  const before=JSON.stringify(b);e.observe(a,b,100);const initial=e.rings(99,false),later=e.rings(425,false);
  assert.equal(initial.length,2);assert.ok(later.every((r,i)=>r.radius>initial[i].radius&&r.alpha<initial[i].alpha));assert.equal(e.rings(750,false).length,0);assert.equal(JSON.stringify(b),before);
});
test("loss uses previous position and respawn uses new authorized position",()=>{
  const e=new VisualEffects(),a=effectFrame(effectBoard()),b=effectFrame(effectBoard(5,{status:"respawning",position:null,deaths:1}));
  e.observe(a,b,100);assert.deepEqual(e.rings(100,false).map(r=>[r.x,r.y]),[[.5,.5]]);
  const c=effectFrame(effectBoard(6,{position:[384,384],deaths:1}));e.observe(b,c,200);assert.ok(e.rings(200,false).some(r=>r.x===1.5&&r.y===1.5));
});
test("pause, stale tick, changed authorization, summary and reduced motion clear pulses",()=>{
  const a=effectFrame(effectBoard()),b=effectFrame(effectBoard(5,{area:3}));
  const summary=effectFrame({tick:6,remaining_ticks:3594,areas:[3],boats:[{seat:0,status:"alive",kills:0}]},{role:"spectator"});
  for(const next of [null,summary,effectFrame(effectBoard(6),{phase:"paused"}),effectFrame(effectBoard(6),{generation:2}),effectFrame(effectBoard(6),{epoch:"new"}),effectFrame(effectBoard(5)),effectFrame(effectBoard(12))]){
    const e=new VisualEffects();e.observe(a,b,100);assert.equal(e.rings(100,false).length,1);e.observe(b,next,150);assert.equal(e.rings(150,false).length,0);
  }
  const e=new VisualEffects();e.observe(a,b,100);assert.equal(e.rings(100,true).length,0);assert.equal(e.rings(101,false).length,0);
});
test("repeated gains remain bounded and boost marker is authoritative",()=>{
  const e=new VisualEffects();for(let i=0;i<50;i++)e.observe(effectFrame(effectBoard()),effectFrame(effectBoard(5,{area:3,kills:1})),i);
  assert.equal(e.rings(50,false).length,2);
  const boat=effectBoard(5,{boost_ticks:5}).boats[0],v={boat,position:[1,2]};
  assert.equal(boostRings([v]).length,1);assert.equal(boostRings([{...v,boat:{...boat,boost_ticks:0}}]).length,0);
});

test("maritime texture sizes stay bounded and periodic water signal has no seam",()=>{
  assert.deepEqual(art.ART_RESOURCES,{water:{pixels:256,world:8},paper:{pixels:128,world:3.3},motif:{pixels:192,world:5.4}});
  let lo=Infinity,hi=-Infinity;
  for(let y=0;y<=32;y++)for(let x=0;x<=32;x++){
    const a=x/32,b=y/32,v=art.waterTone(a,b);
    assert.ok(Number.isFinite(v)&&Math.abs(v)<=19);
    assert.ok(Math.abs(v-art.waterTone(a+1,b))<1e-9);
    assert.ok(Math.abs(v-art.waterTone(a,b+1))<1e-9);
    lo=Math.min(lo,v);hi=Math.max(hi,v);
  }
  assert.ok(hi-lo>10,"visible but bounded surface variation");
  assert.ok(256**2+128**2+8*192**2<400000,"retained material pixels only");
});

const {cueBetween,cueWave,CuePlayer,GameFeedback}=audioModule;
test("sound cues use only consecutive authorized own-boat counters",()=>{
  const old=effectFrame(effectBoard());
  assert.equal(cueBetween(old,effectFrame(effectBoard(5,{area:3}))),"gain");
  assert.equal(cueBetween(old,effectFrame(effectBoard(5,{kills:1,area:3}))),"cut");
  assert.equal(cueBetween(old,effectFrame(effectBoard(5,{boost_ticks:10}))),"boost");
  const loss=effectFrame(effectBoard(5,{status:"respawning",position:null,deaths:1}));
  assert.equal(cueBetween(old,loss),"loss");
  assert.equal(cueBetween(loss,effectFrame(effectBoard(6,{deaths:1}))),"return");
  for(const next of [null,old,effectFrame(effectBoard(11,{kills:1})),effectFrame(effectBoard(5,{kills:1}),{generation:2}),effectFrame(effectBoard(5,{kills:1}),{phase:"paused"}),effectFrame(effectBoard(5,{kills:1}),{epoch:"another"}),{...old,seat:null}])assert.equal(cueBetween(old,next),null);
});
test("feedback clears immediately at revocation, hidden or departure and never replays",()=>{
  const cues=[];let stops=0;const f=new GameFeedback({play:cue=>cues.push(cue),stop:()=>stops++});
  f.observe(effectFrame(effectBoard()),true);f.observe(effectFrame(effectBoard(5,{kills:1})),true);
  assert.deepEqual(cues,["cut"]);const before=stops;f.observe(null,true);assert.ok(stops>before);
  f.observe(effectFrame(effectBoard(6,{kills:2})),true);f.observe(effectFrame(effectBoard(7,{kills:3})),false);f.observe(effectFrame(effectBoard(8,{kills:4})),true);
  assert.deepEqual(cues,["cut"]);f.observe(effectFrame(effectBoard(9,{kills:5})),true);assert.deepEqual(cues,["cut","cut"]);
});
function audioFixture(){
  let now=0,blocked=0;const pending=[],released=[],failures=[],played=[];
  const node={volume:0,muted:true,src:"",pause(){},removeAttribute(){this.src="";},load(){},play(){played.push(this.src);return new Promise((resolve,reject)=>pending.push({resolve,reject}));}};
  const p=new CuePlayer(node,()=>blocked++,value=>failures.push(value),cue=>`blob:${cue}`,url=>released.push(url),()=>now);
  const prefs={voices:85,music:45,ambient:15,game:50,masterMute:false,musicMute:false,duck:true,microphone:"",camera:"",output:""};
  return {p,node,prefs,pending,released,failures,played,blocked:()=>blocked,advance:()=>{now+=200;}};
}
test("local opt-in, game gain, throttling and master mute stop the old source",()=>{
  const f=audioFixture();f.p.configure(f.prefs);f.p.play("gain");assert.equal(f.played.length,0);
  f.p.setEnabled(true);f.p.play("gain");f.p.play("boost");assert.deepEqual(f.played,["blob:gain"]);assert.equal(f.node.volume,.125);
  f.p.configure({...f.prefs,musicMute:true});assert.equal(f.node.muted,false);f.p.configure({...f.prefs,masterMute:true});assert.equal(f.node.src,"");assert.equal(f.node.muted,true);assert.deepEqual(f.released,["blob:gain"]);f.advance();f.p.play("cut");assert.equal(f.played.length,1);
  f.p.configure({...f.prefs,game:0});assert.equal(f.node.muted,true);f.p.dispose();f.p.play("cut");assert.equal(f.played.length,1);
});
test("late play rejection cannot disable the new cue; current rejection requires reenable",async()=>{
  const f=audioFixture();f.p.configure(f.prefs);f.p.setEnabled(true);f.p.play("gain");f.advance();f.p.play("cut");f.pending[0].reject(Error("old"));await Promise.resolve();assert.equal(f.blocked(),0);assert.equal(f.node.src,"blob:cut");f.pending[1].reject(Error("current"));await Promise.resolve();assert.equal(f.blocked(),1);assert.equal(f.node.src,"");f.advance();f.p.play("gain");assert.equal(f.played.length,2);
});
test("requested unsupported output fails closed and stale device changes serialize",async()=>{
  const f=audioFixture();f.p.configure({...f.prefs,output:"headset"});f.p.setEnabled(true);await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(f.failures,[true]);f.p.play("gain");assert.equal(f.played.length,0);
  const g=audioFixture(),switches=[],pending=[];g.node.setSinkId=id=>{switches.push(id);return new Promise(resolve=>pending.push(resolve));};g.p.configure({...g.prefs,output:"A"});await Promise.resolve();g.p.configure({...g.prefs,output:"B"});g.p.setEnabled(true);g.p.play("gain");assert.equal(g.played.length,0);pending.shift()();await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(switches,["A","B"]);pending.shift()();await new Promise(resolve=>setImmediate(resolve));g.p.play("gain");assert.deepEqual(g.played,["blob:gain"]);g.p.dispose();
});
test("six original PCM cues are deterministic, distinct and bounded",async()=>{
  const signatures=[];for(const cue of ["ready","gain","cut","loss","return","boost"]){const wave=cueWave(cue),bytes=Buffer.from(await wave.arrayBuffer());assert.equal(wave.type,"audio/wav");assert.equal(bytes.toString("ascii",0,4),"RIFF");assert.equal(bytes.toString("ascii",8,12),"WAVE");assert.equal(bytes.readUInt32LE(40),bytes.length-44);assert.ok(bytes.length<=8364);assert.deepEqual(bytes,Buffer.from(await cueWave(cue).arrayBuffer()));signatures.push(bytes.toString("base64"));}assert.equal(new Set(signatures).size,6);
});

const {ownHelm}=model;
const helm=(changes={},extra={},blocked=false)=>ownHelm(effectFrame(effectBoard(4,changes),extra),blocked);
test("own helm shows unlimited or configured lives and server boost readiness",()=>{
  assert.deepEqual(helm(),[{key:"unlimited"},{key:"boost_ready"}]);
  assert.deepEqual(helm({remaining_lives:3}),[{key:"lives",count:3},{key:"boost_ready"}]);
});
test("own helm uses exact server ticks and active boost wins over cooldown",()=>{
  assert.deepEqual(helm({boost_ticks:31,cooldown_ticks:270}),[{key:"unlimited"},{key:"boost_active",count:2}]);
  assert.deepEqual(helm({cooldown_ticks:1}),[{key:"unlimited"},{key:"boost_cooldown",count:1}]);
  assert.deepEqual(helm({cooldown_ticks:0}),helm());
});
test("protection and suspended net are distinct and never imply boost ready",()=>{
  assert.deepEqual(helm({protected_ticks:89,suspended:true}),[{key:"unlimited"},{key:"protected",count:3},{key:"net_suspended"},{key:"boost_blocked"}]);
});
test("respawn zero waits for an actual alive projection and does not advertise boost",()=>{
  const dead={status:"respawning",position:null,remaining_lives:2,respawn_ticks:121};
  assert.deepEqual(helm(dead),[{key:"lives",count:2},{key:"respawn",count:5}]);
  assert.deepEqual(helm({...dead,respawn_ticks:0}),[{key:"lives",count:2},{key:"respawn_wait"}]);
  assert.equal(helm({...dead,respawn_ticks:30},{phase:"paused"}).some(i=>i.key==="paused"),true);
});
test("pause, pending departure and terminal boards do not advertise readiness",()=>{
  assert.deepEqual(helm({}, {phase:"paused"}),[{key:"unlimited"},{key:"paused"},{key:"boost_blocked"}]);
  assert.deepEqual(helm({}, {},true),[{key:"unlimited"},{key:"transition"},{key:"boost_blocked"}]);
  const b=effectBoard();b.finished=true;
  assert.deepEqual(ownHelm(effectFrame(b)),[{key:"finished"},{key:"unlimited"}]);
  const paused=effectBoard();paused.paused=true;
  assert.ok(ownHelm(effectFrame(paused)).some(i=>i.key==="paused"));
});
test("own helm never exposes another seat, a spectator summary or stale authority",()=>{
  assert.deepEqual(ownHelm(null),[]);
  const frame=effectFrame(effectBoard());assert.ok(frame);
  assert.deepEqual(ownHelm({...frame,seat:null,generation:null}),[]);
  assert.deepEqual(ownHelm({...frame,seat:7}),[]);
  assert.deepEqual(ownHelm(effectFrame(effectBoard(4,{status:"eliminated",position:null}))),[]);
  const summary={tick:4,remaining_ticks:3596,areas:[2],boats:[{seat:0,status:"alive",kills:0}]};
  assert.deepEqual(ownHelm({projection:{kind:"summary",summary},epoch:"epoch",tick:4,phase:"running",seat:null,generation:null}),[]);
});
