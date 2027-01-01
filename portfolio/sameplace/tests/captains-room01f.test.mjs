/** Cross-SDK regression: recovery authorizes location, not a game controller. */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const src = resolve(root, "portfolio/sameplace/frontend/src");
const host = createRequire(resolve(root, "frontend/package.json"));
const out = mkdtempSync(join(tmpdir(), "captains-room01f-"));
const req = createRequire(import.meta.url);
let recovery, chat, proof, realtime;
try {
  execFileSync(process.execPath, [process.env.SAMEPLACE_TEST_TSC || host.resolve("typescript/bin/tsc"),
    "--strict", "--target", "ES5", "--module", "commonjs", "--lib", "ES2020,DOM",
    "--rootDir", src, "--outDir", out, join(src, "social/activity-reentry.ts"),
    join(src, "social/transition-proof.ts"), join(src, "activities/realtime-channel.ts")], {stdio:"inherit"});
  recovery = req(join(out, "social/activity-reentry.js"));
  chat = req(join(out, "social/local-chat.js"));
  proof = req(join(out, "social/transition-proof.js"));
  realtime = req(join(out, "activities/realtime-channel.js"));
} finally { rmSync(out, {recursive:true, force:true}); }

const id = c => c.repeat(32);
const room = id("a"), meeting = id("b"), child = id("c"), activity = id("d"), epoch = id("e");
const oldLink = id("1"), newLink = id("2"), oldMember = id("3"), loungeMember = id("4"), newMember = id("5");
const flush = () => new Promise(r => setImmediate(r));
function snapshot({location=child, link=oldLink, member=oldMember, sequence=1, state="joined"} = {}) {
  return {type:"room.snapshot", room_id:room, meeting_id:meeting, sequence, room_revision:sequence,
    media_scope:{protocol:2,location_id:location,revision:sequence,peers:[]},
    local_chat:{location_id:location,membership_id:member,connection_id:link,revision:0},
    activity_runtime:{spaces:true,connection_id:link,revision:sequence,
      space:location===child ? {id:child,state,module:{module_id:"battle_of_captains"},activity_id:activity} : null}};
}
const frame = (generation, ack=-1) => ({type:"activity.realtime.snapshot", activity_id:activity,
  epoch, tick:20, phase:"running", role:"player", seat:1, generation, ack, projection:{}});
function fixture() {
  const requests=[], timers=[]; let failed=0;
  const controller=new recovery.ActivityReentry((target,link,signal,existingOnly,transition)=>
    new Promise((resolve,reject)=>requests.push({target,link,signal,existingOnly,transition,resolve,reject})),
    ()=>failed++, (run,delay)=>{const timer={run,delay,cancelled:false};timers.push(timer);return ()=>{timer.cancelled=true;};});
  function observe(s) {controller.observe({connection:s.activity_runtime.connection_id,child:s.activity_runtime.space,source:chat.localChatScope(s)});}
  async function fire(delay) {const timer=timers.find(t=>!t.cancelled&&t.delay===delay);assert.ok(timer);timer.cancelled=true;timer.run();await flush();}
  return {controller,requests,observe,fire,failed:()=>failed};
}

test("Captains recovery uses exact lounge proof and only a new authorized controller can steer", async () => {
  const f=fixture(), oldFrames=[], newFrames=[];
  const previous=new realtime.RealtimeChannel(x=>{oldFrames.push(x);return true;});
  const next=new realtime.RealtimeChannel(x=>{newFrames.push(x);return true;});
  try {
    const joined=snapshot();f.observe(joined);previous.setScope(realtime.scopeFromRoom(joined));
    assert.ok(previous.attach());previous.receive(frame(1));assert.ok(previous.input({heading:4}));
    f.controller.disconnected();previous.dispose();
    const lounge=snapshot({location:"lounge",link:newLink,member:loungeMember,sequence:2});
    next.setScope(realtime.scopeFromRoom(lounge));f.observe(lounge);await flush();
    assert.equal(f.requests.length,1);const first=f.requests[0];assert.equal(first.target,child);
    assert.equal(first.existingOnly,false);assert.deepEqual(first.transition,proof.transitionProof(lounge,first.transition.request_id));
    assert.equal(next.attach(),false);next.receive(frame(1));assert.equal(next.input({heading:4}),false);
    first.reject({status:503});await flush();await f.fire(1500);
    assert.deepEqual(f.requests[1].transition,first.transition);
    f.requests[1].resolve({});await flush();assert.equal(next.attach(),false);assert.equal(newFrames.length,0);
    const confirmed=snapshot({link:newLink,member:newMember,sequence:3});
    f.observe(confirmed);next.setScope(realtime.scopeFromRoom(confirmed));assert.ok(next.attach());
    assert.equal(next.input({heading:4}),false);next.receive(frame(2));assert.ok(next.input({heading:4}));
    assert.equal(next.state.snapshot.generation,2);assert.equal(newFrames[1].epoch,epoch);assert.equal(newFrames[1].seq,0);
    assert.deepEqual(newFrames.map(x=>x.type),["activity.realtime.attach","activity.realtime.input"]);
    assert.equal(previous.input({heading:4}),false);assert.equal(oldFrames.length,2);assert.equal(f.failed(),0);
  } finally {f.controller.dispose();previous.dispose();next.dispose();}
});

test("new private location or lounge membership aborts Captains recovery and blocks steering", async () => {
  for (const location of ["gossip","lounge"]) {
    const f=fixture(), sends=[];const ch=new realtime.RealtimeChannel(x=>{sends.push(x);return true;});
    try {
      f.observe(snapshot());f.controller.disconnected();
      const lounge=snapshot({location:"lounge",link:newLink,member:loungeMember,sequence:2});
      f.observe(lounge);await flush();assert.equal(f.requests.length,1);
      const changed=snapshot({location,link:newLink,member:newMember,sequence:3});
      ch.setScope(realtime.scopeFromRoom(changed));f.observe(changed);await flush();
      assert.ok(f.requests[0].signal.aborted);assert.equal(f.failed(),1);
      f.requests[0].resolve({});await flush();assert.equal(f.requests.length,1);
      assert.equal(ch.attach(),false);ch.receive(frame(2));assert.equal(ch.input({heading:4}),false);assert.equal(sends.length,0);
    } finally {f.controller.dispose();ch.dispose();}
  }
});

test("deferred Captains leave is not valid in a newly joined membership", () => {
  const data=new Map(), storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const original=chat.localChatScope(snapshot());assert.ok(original);
  recovery.rememberExit(storage,"exit",child,original);
  assert.equal(recovery.pendingExit(storage,"exit"),child);
  const same=chat.localChatScope(snapshot({link:newLink,sequence:2}));assert.ok(same);
  assert.ok(recovery.matchesExit(storage,"exit",child,same));
  const changed=chat.localChatScope(snapshot({link:newLink,member:newMember,sequence:3}));assert.ok(changed);
  assert.equal(recovery.matchesExit(storage,"exit",child,changed),false);
  assert.equal(recovery.matchesExit(storage,"exit",child,null),false);
});
