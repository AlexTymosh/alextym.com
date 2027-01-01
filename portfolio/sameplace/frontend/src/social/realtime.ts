import { roomRequest, RoomRequestError } from "../rooms/client";
import {heartbeatDecision,WAKE_PROBE_MS} from "./heartbeat-policy";
import type { Snapshot } from "./types";
import {validSpace} from "../activities/space-model";
import {validHints} from "../activities/defense-hints";
import {validActivityUpdate,type ActivityUpdate} from "../activities/live-projection";
import { parseMedia, type MediaFrame, type Send } from "../media/types";
import {RealtimeChannel,isRealtimeFrame,scopeFromRoom,type RealtimeState} from "../activities/realtime-channel";
export type ConnectionStatus = "connecting" | "online" | "waiting" | "degraded" | "disabled" | "auth_required";
export type DisconnectDiagnostics = {code:string;closeCode:number|null;pongAgeMs:number|null;timerLagMs:number;onlineMs:number;atMs:number;lastFrameAgeMs:number|null;visibility:string;browserOnline:boolean;traceId?:string;maxTimerLagMs?:number;lastPingAgeMs?:number|null;bufferedBytes?:number};
type Ticket = { ticket: string; ws_url: string; protocol_version: number };
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
function validSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== "object") return false;
  const v = value as Snapshot;
  const activity=v.activity_runtime;
  if(activity!==undefined&&(!activity||typeof activity!=="object"||typeof activity.connection_id!=="string"||!/^[a-f0-9]{32}$/.test(activity.connection_id)||!Number.isSafeInteger(activity.revision)||activity.revision<0||(activity.invitation!==undefined&&activity.invitation!==null&&(typeof activity.invitation!=="string"||!/^[a-f0-9]{32}$/.test(activity.invitation)))))return false;
  if(activity&&(activity.spaces!==undefined&&typeof activity.spaces!=="boolean"||activity.live_views!==undefined&&typeof activity.live_views!=="boolean"||activity.space!=null&&!validSpace(activity.space)))return false;
  if(activity?.pending_space!=null&&(!validSpace(activity.pending_space)||activity.pending_space.state!=="invited"||activity.space?.state!=="joined"||activity.space.retained!==true||activity.pending_space.id===activity.space.id))return false;
  if(activity?.hints!==undefined&&(!validHints(activity.hints)||activity.hints.runtime_revision!==activity.revision||activity.hints.activity_id!==activity.space?.activity_id||activity.space?.state!=="joined"))return false;
  return v.type === "room.snapshot" && v.protocol_version === 1 && typeof v.meeting_id === "string" && typeof v.room_id === "string" && Number.isSafeInteger(v.sequence) && Number.isSafeInteger(v.chat_revision) && Number.isSafeInteger(v.room_revision) && Number.isSafeInteger(v.inbox_revision) && Array.isArray(v.people) && v.people.length <= 10 && Array.isArray(v.proposals) && v.proposals.length <= 8;
}
export function openMeeting(slug: string, roomId: string, handlers: { snapshot: (value: Snapshot) => void; status: (status: ConnectionStatus, code?: string) => void; denied: () => void; diagnostics?: (value: DisconnectDiagnostics) => void; networkBad?:()=>boolean; media?: (frame: MediaFrame) => void; activity?: (frame: ActivityUpdate) => void; transport?: (send: Send | null) => void; realtime?: (state: RealtimeState) => void; realtimeChannel?: (channel: RealtimeChannel | null) => void }): () => void {
  let stopped = false, attempts = 0, socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined, heartbeat: ReturnType<typeof setInterval> | undefined;
  let connectDeadline: ReturnType<typeof setTimeout> | undefined;
  let wakeCleanup:(()=>void)|undefined;
  let request: AbortController | undefined;
  let lastPong = 0, onlineSince=0, timerLagMs=0,lastFrame=0,lastPing=0,maxTimerLagMs=0;
  let traceId="";
  let realtimeChannel: RealtimeChannel | undefined;
  function clearSocket(reason?:string) {
    wakeCleanup?.();wakeCleanup=undefined;
    if (heartbeat) clearInterval(heartbeat);
    if (connectDeadline) clearTimeout(connectDeadline);
    heartbeat = undefined; connectDeadline = undefined;
    const old = socket; socket = undefined;
    if(realtimeChannel){realtimeChannel.dispose();realtimeChannel=undefined;handlers.realtimeChannel?.(null);}
    handlers.transport?.(null);
    if (old) { old.onopen = null; old.onmessage = null; old.onclose = null; old.onerror = null;
      if(old.readyState===WebSocket.OPEN){const known=["HEARTBEAT_TIMEOUT","INVALID_SERVER_FRAME","WS_TRANSPORT_ERROR","SNAPSHOT_TIMEOUT"].includes(reason??"")?(reason??"CLIENT_RECONNECT"):"CLIENT_RECONNECT";old.close(reason?4000:1000,reason?known:"CLIENT_DISPOSED");}
      else old.close();
    }
  }
  function diagnostic(code:string,closeCode:number|null=null){handlers.diagnostics?.({code,closeCode,pongAgeMs:lastPong?Math.max(0,Date.now()-lastPong):null,timerLagMs,onlineMs:onlineSince?Math.max(0,Date.now()-onlineSince):0,atMs:Date.now(),lastFrameAgeMs:lastFrame?Math.max(0,Date.now()-lastFrame):null,visibility:document.visibilityState,browserOnline:navigator.onLine,traceId:traceId||undefined,maxTimerLagMs,lastPingAgeMs:lastPing?Math.max(0,Date.now()-lastPing):null,bufferedBytes:socket?.bufferedAmount??0});}
  function schedule(status: ConnectionStatus, code="REALTIME_UNAVAILABLE", minimumSeconds=0,closeCode:number|null=null) {
    if (stopped) return;
    diagnostic(code,closeCode);
    handlers.status(status, code);
    clearSocket(code);
    if (retry) clearTimeout(retry);
    const delay = Math.max(minimumSeconds*1000, document.visibilityState === "hidden" ? 60000 : 15000, Math.min(120000, 15000 * 2 ** Math.min(attempts++, 3)));
    retry = setTimeout(() => void connect(), delay + Math.floor(Math.random() * 2000));
  }
  async function connect() {
    if (stopped) return;
    lastPong=0;onlineSince=0;timerLagMs=0;lastFrame=0;lastPing=0;maxTimerLagMs=0;traceId="";
    handlers.status("connecting"); request = new AbortController();
    const currentRequest=request;let ticketTimedOut=false;
    const ticketDeadline=setTimeout(()=>{ticketTimedOut=true;currentRequest.abort();},15000);
    try {
      const ticket = await roomRequest<Ticket>(`rooms/${slug}/ticket`, { origin: window.location.origin }, request.signal);
      clearTimeout(ticketDeadline);
      if (stopped) return;
      const url = new URL(ticket.ws_url);
      if (ticket.protocol_version !== 1 || !tokenPattern.test(ticket.ticket) || url.pathname !== "/api/sameplace/realtime" || url.search || url.hash || url.username || url.password || !["wss:", "ws:"].includes(url.protocol) || (url.protocol === "ws:" && !["localhost", "127.0.0.1"].includes(url.hostname))) throw new Error("Invalid realtime endpoint");
      const current = socket = new WebSocket(url);
      let lastMeeting = "", lastSequence = -1, lastInbox = -1;
      let qualityReporting=false;
      let probeAt:number|null=null,probeTimer:ReturnType<typeof setTimeout>|undefined;
      let lastError = "";
      connectDeadline = setTimeout(() => { if (socket === current) schedule("degraded","SNAPSHOT_TIMEOUT"); }, 20000);
      current.onopen = () => { if (socket === current) current.send(JSON.stringify({ type: "auth", ticket: ticket.ticket })); };
      current.onmessage = event => {
        if (stopped || socket !== current || typeof event.data !== "string" || event.data.length > 100000) return;
        try {
          const data: unknown = JSON.parse(event.data);lastFrame=Date.now();
          if (validSnapshot(data) && data.room_id === roomId) {
            if (data.meeting_id === lastMeeting && (data.sequence < lastSequence || (data.sequence === lastSequence && data.inbox_revision === lastInbox))) return;
            lastMeeting = data.meeting_id; lastSequence = data.sequence; lastInbox = data.inbox_revision;
            qualityReporting=data.quality_reporting===true;
            if (connectDeadline) { clearTimeout(connectDeadline); connectDeadline = undefined; }
            if (!heartbeat) {
              const connection=data.activity_runtime?.connection_id;
              if(connection&&globalThis.crypto?.subtle)void crypto.subtle.digest("SHA-256",new TextEncoder().encode(connection)).then(hash=>{if(socket===current)traceId=Array.from(new Uint8Array(hash)).slice(0,6).map(n=>n.toString(16).padStart(2,"0")).join("");}).catch(()=>undefined);
              const send:Send = frame => {
                if (stopped || socket !== current || current.readyState !== WebSocket.OPEN || current.bufferedAmount > 262144) return false;
                const message = JSON.stringify(frame);
                if (new TextEncoder().encode(message).length > 32768) return false;
                current.send(message); return true;
              };
              handlers.transport?.(send);
              if(handlers.realtime||handlers.realtimeChannel){
                // Reuse the room socket; leave more room for ping and media signaling.
                realtimeChannel=new RealtimeChannel(frame=>current.bufferedAmount<=16384&&send(frame),handlers.realtime);
                realtimeChannel.setScope(scopeFromRoom(data));
                handlers.realtimeChannel?.(realtimeChannel);
              }
              lastPong = Date.now();onlineSince=lastPong;let expected=lastPong+25000;
              const tick=(wakeup=false)=>{
                if(socket!==current||stopped)return;
                const now=Date.now();if(!wakeup){timerLagMs=Math.max(0,now-expected);maxTimerLagMs=Math.max(maxTimerLagMs,timerLagMs);expected=now+25000;}
                const decision=heartbeatDecision(now,lastPong,timerLagMs,probeAt,wakeup);
                if(decision==="close"){schedule("degraded","HEARTBEAT_TIMEOUT");return;}
                if(decision==="wait"||current.readyState!==WebSocket.OPEN||now-lastPing<1000)return;
                if(decision==="probe"){probeAt=now;probeTimer=setTimeout(()=>{if(socket===current&&probeAt!==null)schedule("degraded","HEARTBEAT_TIMEOUT");},WAKE_PROBE_MS);}
                try{lastPing=now;current.send(JSON.stringify(qualityReporting&&handlers.networkBad?{type:"ping",network_bad:handlers.networkBad()===true}:{type:"ping"}));}catch{schedule("degraded","WS_TRANSPORT_ERROR");}
              };
              const wake=()=>{if(document.visibilityState==="visible"&&navigator.onLine)tick(true);};
              document.addEventListener("visibilitychange",wake);window.addEventListener("online",wake);window.addEventListener("focus",wake);
              wakeCleanup=()=>{document.removeEventListener("visibilitychange",wake);window.removeEventListener("online",wake);window.removeEventListener("focus",wake);if(probeTimer)clearTimeout(probeTimer);};
              heartbeat=setInterval(()=>tick(),25000);
            }
            realtimeChannel?.setScope(scopeFromRoom(data));
            attempts = 0; handlers.status("online"); handlers.snapshot(data);
          } else if (isRealtimeFrame(data)) {
            realtimeChannel?.receive(data);
          } else if (validActivityUpdate(data) && data.room_id === roomId && data.meeting_id === lastMeeting) {
            handlers.activity?.(data);
          } else if (data && typeof data === "object" && "type" in data) {
            if (lastMeeting) { const media = parseMedia(data,lastMeeting); if (media) handlers.media?.(media); }
            if (data.type === "pong") {lastPong=Date.now();probeAt=null;if(probeTimer){clearTimeout(probeTimer);probeTimer=undefined;}}
            if (data.type === "error" && "code" in data && typeof data.code === "string" && /^[A-Z_]{3,50}$/.test(data.code)) lastError = data.code;
          }
        } catch { schedule("degraded","INVALID_SERVER_FRAME"); }
      };
      current.onclose = event => {
        if (stopped || socket !== current) return;
        const reason=lastError||`WS_CLOSED_${event.code}`;
        if (["ROOM_NOT_FOUND", "ACCESS_DENIED"].includes(lastError)) { diagnostic(reason,event.code);clearSocket();handlers.denied();return; }
        schedule(["WAIT_CAPACITY", "OTHER_MEETING", "TAB_LIMIT"].includes(lastError) ? "waiting" : "degraded",reason,0,event.code);
      };
      current.onerror = () => { if (socket === current && current.readyState === WebSocket.CLOSED) schedule("degraded","WS_TRANSPORT_ERROR"); };
    } catch (cause) {
      if (stopped) return;
      if (cause instanceof RoomRequestError) {
        if (cause.status === 401) { diagnostic("AUTH_REQUIRED");clearSocket();handlers.status("auth_required","AUTH_REQUIRED");return; }
        if (cause.status === 404) { handlers.denied(); return; }
        if (cause.code === "REALTIME_DISABLED") { handlers.status("disabled", cause.code); return; }
        if (cause.status === 403) { handlers.denied(); return; }
      }
      const code=ticketTimedOut?"TICKET_TIMEOUT":cause instanceof RoomRequestError&&/^[A-Z_]{3,50}$/.test(cause.code)?cause.code:"REALTIME_UNAVAILABLE";
      schedule(["WAIT_CAPACITY","OTHER_MEETING","TAB_LIMIT"].includes(code)?"waiting":"degraded",code,cause instanceof RoomRequestError?cause.retryAfterSeconds:0);
    } finally {clearTimeout(ticketDeadline);}
  }
  queueMicrotask(() => { if (!stopped) void connect(); });
  return () => { stopped = true; request?.abort(); if (retry) clearTimeout(retry); clearSocket(); };
}
