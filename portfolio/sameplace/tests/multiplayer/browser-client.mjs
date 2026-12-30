import assert from "node:assert/strict";
import {setTimeout as sleep} from "node:timers/promises";
import {fencedPacket} from "./policy.mjs";

export async function until(label, probe, timeout = 45000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await probe();
    if (result) return result;
    await sleep(125);
  }
  throw new Error(`Timeout: ${label}`);
}

export class BrowserClient {
  constructor(context, page, origin, nonce, number) {
    Object.assign(this, {context, page, origin, nonce, number});
    this.uid = `harness-${number}`;
  }
  static async create(browser, origin, nonce, number) {
    const context = await browser.newContext({serviceWorkers:"block"});
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      return url.origin === origin ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    const client = new BrowserClient(context, page, origin, nonce, number);
    await client.openPage();
    return client;
  }
  async openPage() {
    await this.page.goto(this.origin, {waitUntil:"domcontentloaded",timeout:15000});
    await this.page.evaluate(({uid, nonce}) => {
      document.querySelector("h1").textContent = `SamePlace simulator: ${uid}`;
      window.harness = {snapshot:null, packet:null, media:null, updates:0, errors:[], socket:null, timer:null, socketSerial:0, socketCloses:[], authorization:`Harness ${nonce}:${uid}`};
      // Test adapter for the source-fenced production ActivityReentry controller.
      window.harness.recoverySource=s=>{
        const local=s?.local_chat,scope=s?.media_scope,connection=s?.activity_runtime?.connection_id;
        const opaque=value=>typeof value==="string"&&/^[a-f0-9]{32}$/.test(value);
        if(!local||!scope||scope.protocol!==2||scope.revision!==s.sequence||scope.location_id!==local.location_id||!opaque(s.meeting_id)||!opaque(connection)||connection!==local.connection_id||!opaque(local.membership_id)||(!["lounge","table","gossip"].includes(local.location_id)&&!opaque(local.location_id)))return null;
        return {key:`${s.meeting_id}:${connection}:${local.membership_id}`,meetingId:s.meeting_id,connectionId:connection,membershipId:local.membership_id,locationId:local.location_id};
      };
    }, {uid:this.uid, nonce:this.nonce});
  }
  async request(path, body, {retryRateLimit=true}={}) {
    assert.ok(path.startsWith("/") && !path.startsWith("//"));
    const request = () => this.page.evaluate(async ({path, body}) => {
      try {
        const response = await fetch(`/api/sameplace${path}`, {
          method:body === undefined ? "GET" : "POST", cache:"no-store",
          headers:{authorization:window.harness.authorization,"content-type":"application/json"},
          body:body === undefined ? undefined : JSON.stringify(body),
          signal:AbortSignal.timeout(15000),
        });
        return {status:response.status, body:await response.json().catch(()=>null)};
      } catch { return {status:0,body:null}; }
    }, {path, body});
    let result = await request();
    // Rate limits remain enabled. Do not silently bypass them or retry mutations
    // with uncertain outcomes. A 429 is an explicit rejection, not a lost receipt.
    if (retryRateLimit && result.status === 429) { await sleep(61000); result = await request(); }
    return result;
  }
  async ok(path, body) {
    const result = await this.request(path, body);
    assert.equal(result.status, 200, `Client ${this.number}: ${path} returned ${result.status} (${code(result)})`);
    return result.body;
  }
  async connect({joinMedia=true}={}) {
    const ticket = await this.ok("/rooms/harness-room/ticket", {origin:this.origin});
    await this.page.evaluate(ticket => {
      const h = window.harness;
      clearInterval(h.timer); h.snapshot=null; h.packet=null; h.media=null; h.errors=[]; h.updates=0;
      const ws = new WebSocket(`ws://${location.host}/api/sameplace/realtime`);
      const serial=++h.socketSerial,openedAt=performance.now();
      h.socket=ws;
      ws.onopen=()=>{
        h.mesh?.transport(frame=>{
          if(h.socket!==ws||ws.readyState!==WebSocket.OPEN||ws.bufferedAmount>262144)return false;
          const message=JSON.stringify(frame);
          if(new TextEncoder().encode(message).length>32768)return false;
          ws.send(message);return true;
        });
        ws.send(JSON.stringify({type:"auth",ticket}));
        h.timer=setInterval(()=>{if(ws.readyState===WebSocket.OPEN) ws.send('{"type":"ping"}');},10000);
      };
      ws.onmessage=e=>{
        if(h.socket!==ws)return;
        const f=JSON.parse(e.data);
        if(f.type==="room.snapshot") {
          h.snapshot=f;
          h.mesh?.applyRoomScope(f.media_scope,f.meeting_id,f.sequence);
          h.reentry?.observe({connection:f.activity_runtime?.connection_id,child:f.activity_runtime?.space,source:h.recoverySource(f)});
        }
        if(f.type==="activity.update") { h.packet=f; h.updates++; }
        if(f.type==="media.state")h.media=f;
        if(h.mesh&&h.snapshot&&h.parseMedia){const media=h.parseMedia(f,h.snapshot.meeting_id);if(media)h.mesh.receive(media);}
        if(f.type==="error"||f.type==="media.error") { h.errors.push(f.code); if(h.errors.length>20)h.errors.shift(); }
        const panel=document.querySelector("pre");
        if(panel){const snap=h.snapshot,view=h.packet?.view;panel.textContent=JSON.stringify({connected:ws.readyState===WebSocket.OPEN,people:snap?.people.length,location:snap?.people.find(p=>p.self)?.location,admission:snap?.activity_runtime?.space?.state??null,role:view?.role,phase:view?.lifecycle,revision:view?.revision,round:view?.view?.round_no,handCount:view?.view?.hand?.length,mediaPeers:h.media?.peers.length,updates:h.updates,errors:h.errors},null,2);}
      };
      ws.onclose=e=>{
        h.socketCloses.push({serial,code:e.code,clean:e.wasClean,reason:e.reason==="CLIENT_RECONNECT"?"CLIENT_RECONNECT":e.reason?"other":null,elapsedMs:Math.round(performance.now()-openedAt),errors:h.errors.filter(x=>typeof x==="string"&&/^[A-Z_]{3,64}$/.test(x)).slice(-20)});
        if(h.socketCloses.length>12)h.socketCloses.shift();
        if(h.socket===ws){h.mesh?.transport(null);h.reentry?.disconnected();clearInterval(h.timer);const panel=document.querySelector("pre");if(panel)panel.textContent="Disconnected";}};
    }, ticket.ticket);
    await until(`client ${this.number} initial snapshot`, async()=> (await this.state()).snapshot);
    if(joinMedia){
      await until(`client ${this.number} initial media state`,async()=>(await this.state()).media);
      await this.page.evaluate(()=>{const h=window.harness;if(h.mesh)h.mesh.join();else h.socket.send(JSON.stringify({type:"media.join",scope_protocol:2}));});
      await until(`client ${this.number} media signaling joined`,async()=>(await this.state()).media?.joined);
    }
  }
  async state() {
    return this.page.evaluate(()=>{const h=window.harness;return {snapshot:h.snapshot,packet:h.packet,media:h.media,updates:h.updates,errors:h.errors,socketState:h.socket?.readyState??3};});
  }
  async fresh() { const {snapshot, packet}=await this.state(); return fencedPacket(snapshot,packet); }
  async closeSocket() {
    await this.page.evaluate(()=>{const h=window.harness;clearInterval(h.timer);if(h.socket?.readyState<2)h.socket.close(4000,"CLIENT_RECONNECT");});
    await until(`client ${this.number} socket closed`,async()=>(await this.state()).socketState===3,10000);
  }
  /** Execute the compiled production dispatcher in this isolated browser, not a Node retry imitation. */
  async reliableCommand(command, moduleUrl) {
    return this.page.evaluate(async ({command,moduleUrl})=>{
      const h=window.harness;
      const {ReliableCommandDispatcher,commandFence}=await import(moduleUrl);
      const dispatcher=h.dispatcher??=new ReliableCommandDispatcher();
      const initial=h.snapshot?.activity_runtime?.connection_id;
      const fence=()=>{
        const s=h.snapshot,p=h.packet,rt=s?.activity_runtime,space=rt?.space;
        if(h.socket?.readyState!==WebSocket.OPEN||!p||p.code||!p.view||!p.session||!rt?.live_views||space?.state!=="joined"||
          rt.connection_id!==initial||p.connection_id!==initial||p.room_id!==s.room_id||p.meeting_id!==s.meeting_id||
          p.space_id!==space.id||p.activity_id!==space.activity_id||p.room_revision!==s.room_revision||p.runtime_revision>rt.revision||
          p.view.activity_id!==p.activity_id||p.session.activity_id!==p.activity_id||p.session.revision!==p.view.revision||p.session.lifecycle!==p.view.lifecycle)return null;
        return commandFence("harness-room",initial,p.view,p.runtime_revision===rt.revision);
      };
      const transport=async (exact,signal)=>{
        const response=await fetch("/api/sameplace/rooms/harness-room/activity/command",{
          method:"POST",cache:"no-store",headers:{authorization:h.authorization,"content-type":"application/json"},
          body:JSON.stringify({connection_id:initial,command:exact}),signal,
        });
        const body=await response.json().catch(()=>null);
        if(!response.ok||!body)throw Object.assign(new Error("HTTP"),{status:response.status,code:body?.detail,retryAfterSeconds:Number(response.headers.get("Retry-After"))||0});
        return body;
      };
      try{return {status:200,body:await dispatcher.dispatch(command,fence,transport,new AbortController().signal)};}
      catch(error){return {status:error.status??0,body:{detail:error.name==="CommandOutcomeUnknown"?"COMMAND_OUTCOME_UNKNOWN":typeof error.code==="string"?error.code:"DELIVERY_FAILED"}};}
    },{command,moduleUrl});
  }
  async enableAutomaticReentry(moduleUrl) {
    await this.page.evaluate(async moduleUrl=>{
      const h=window.harness;
      h.reentry?.dispose();h.reentryRequests=0;h.reentryFailed=false;
      const {ActivityReentry}=await import(moduleUrl);
      h.reentry=new ActivityReentry(async (id,connection,signal,existingOnly,transition)=>{
        h.reentryRequests++;
        const response=await fetch("/api/sameplace/rooms/harness-room/activity/space",{
          method:"POST",cache:"no-store",headers:{authorization:h.authorization,"content-type":"application/json"},
          body:JSON.stringify({connection_id:connection,action:"join",space_id:id,transition,...(existingOnly?{existing_only:true}:{})}),signal,
        });
        const body=await response.json().catch(()=>null);
        if(!response.ok)throw Object.assign(new Error("HTTP"),{status:response.status,code:body?.detail,retryAfterSeconds:Number(response.headers.get("Retry-After"))||0});
        return body;
      },()=>{h.reentryFailed=true;});
      h.reentry.observe({connection:h.snapshot?.activity_runtime?.connection_id,child:h.snapshot?.activity_runtime?.space,source:h.recoverySource(h.snapshot)});
    },moduleUrl);
  }
  async finishAutomaticReentry() {
    return this.page.evaluate(()=>{const h=window.harness;h.reentry?.dispose();h.reentry=null;return {requests:h.reentryRequests,failed:h.reentryFailed};});
  }
  async activity(path, payload, options) {
    const {snapshot}=await this.state();
    assert.ok(snapshot?.activity_runtime?.connection_id, "No confirmed connection");
    return this.request(`/rooms/harness-room/activity/${path}`, {connection_id:snapshot.activity_runtime.connection_id,...payload},options);
  }
  async activityOk(path,payload) {
    const r=await this.activity(path,payload);
    assert.equal(r.status,200,`Client ${this.number}: activity/${path} returned ${r.status} (${code(r)})`);
    return r.body;
  }
}
export function code(result) {
  const value=result.body?.detail??result.body?.code;
  if(typeof value==="string"&&/^[A-Z_]{3,64}$/.test(value))return value;
  if(typeof value?.code==="string"&&/^[A-Z_]{3,64}$/.test(value.code))return value.code;
  return "UNKNOWN";
}
