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
      window.harness = {snapshot:null, packet:null, media:null, updates:0, errors:[], socket:null, timer:null, authorization:`Harness ${nonce}:${uid}`};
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
  async connect() {
    const ticket = await this.ok("/rooms/harness-room/ticket", {origin:this.origin});
    await this.page.evaluate(ticket => {
      const h = window.harness;
      clearInterval(h.timer); h.snapshot=null; h.packet=null; h.media=null; h.errors=[]; h.updates=0;
      const ws = new WebSocket(`ws://${location.host}/api/sameplace/realtime`);
      h.socket=ws;
      ws.onopen=()=>{
        ws.send(JSON.stringify({type:"auth",ticket}));
        h.timer=setInterval(()=>{if(ws.readyState===WebSocket.OPEN) ws.send('{"type":"ping"}');},10000);
      };
      ws.onmessage=e=>{
        if(h.socket!==ws)return;
        const f=JSON.parse(e.data);
        if(f.type==="room.snapshot") h.snapshot=f;
        if(f.type==="activity.update") { h.packet=f; h.updates++; }
        if(f.type==="media.state")h.media=f;
        if(f.type==="error"||f.type==="media.error") { h.errors.push(f.code); if(h.errors.length>20)h.errors.shift(); }
        const panel=document.querySelector("pre");
        if(panel){const snap=h.snapshot,view=h.packet?.view;panel.textContent=JSON.stringify({connected:ws.readyState===WebSocket.OPEN,people:snap?.people.length,location:snap?.people.find(p=>p.self)?.location,admission:snap?.activity_runtime?.space?.state??null,role:view?.role,phase:view?.lifecycle,revision:view?.revision,round:view?.view?.round_no,handCount:view?.view?.hand?.length,mediaPeers:h.media?.peers.length,updates:h.updates,errors:h.errors},null,2);}
      };
      ws.onclose=()=>{if(h.socket===ws){clearInterval(h.timer);const panel=document.querySelector("pre");if(panel)panel.textContent="Disconnected";}};
    }, ticket.ticket);
    await until(`client ${this.number} initial snapshot`, async()=> (await this.state()).snapshot);
    await this.page.evaluate(()=>window.harness.socket.send(JSON.stringify({type:"media.join"})));
    await until(`client ${this.number} media signaling joined`,async()=>(await this.state()).media?.joined);
  }
  async state() {
    return this.page.evaluate(()=>{const h=window.harness;return {snapshot:h.snapshot,packet:h.packet,media:h.media,updates:h.updates,errors:h.errors,socketState:h.socket?.readyState??3};});
  }
  async fresh() { const {snapshot, packet}=await this.state(); return fencedPacket(snapshot,packet); }
  async closeSocket() {
    await this.page.evaluate(()=>{const h=window.harness;clearInterval(h.timer);if(h.socket?.readyState<2)h.socket.close(4000,"CLIENT_RECONNECT");});
    await until(`client ${this.number} socket closed`,async()=>(await this.state()).socketState===3,10000);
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
