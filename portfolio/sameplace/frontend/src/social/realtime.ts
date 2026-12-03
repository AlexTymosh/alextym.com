import { roomRequest, RoomRequestError } from "../rooms/client";
import type { Snapshot } from "./types";
import {validSpace} from "../activities/space-model";
import {validHints} from "../activities/defense-hints";
import {validActivityUpdate,type ActivityUpdate} from "../activities/live-projection";
import { parseMedia, type MediaFrame, type Send } from "../media/types";
export type ConnectionStatus = "connecting" | "online" | "waiting" | "degraded" | "disabled" | "auth_required";
export type DisconnectDiagnostics = {code:string;closeCode:number|null;pongAgeMs:number|null;timerLagMs:number;onlineMs:number;atMs:number;lastFrameAgeMs:number|null;visibility:string;browserOnline:boolean};
type Ticket = { ticket: string; ws_url: string; protocol_version: number };
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
function validSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== "object") return false;
  const v = value as Snapshot;
  const activity=v.activity_runtime;
  if(activity!==undefined&&(!activity||typeof activity!=="object"||typeof activity.connection_id!=="string"||!/^[a-f0-9]{32}$/.test(activity.connection_id)||!Number.isSafeInteger(activity.revision)||activity.revision<0||(activity.invitation!==undefined&&activity.invitation!==null&&(typeof activity.invitation!=="string"||!/^[a-f0-9]{32}$/.test(activity.invitation)))))return false;
  if(activity&&(activity.spaces!==undefined&&typeof activity.spaces!=="boolean"||activity.live_views!==undefined&&typeof activity.live_views!=="boolean"||activity.space!=null&&!validSpace(activity.space)))return false;
  if(activity?.hints!==undefined&&(!validHints(activity.hints)||activity.hints.runtime_revision!==activity.revision||activity.hints.activity_id!==activity.space?.activity_id||activity.space?.state!=="joined"))return false;
  return v.type === "room.snapshot" && v.protocol_version === 1 && typeof v.meeting_id === "string" && typeof v.room_id === "string" && Number.isSafeInteger(v.sequence) && Number.isSafeInteger(v.chat_revision) && Number.isSafeInteger(v.room_revision) && Number.isSafeInteger(v.inbox_revision) && Array.isArray(v.people) && v.people.length <= 10 && Array.isArray(v.proposals) && v.proposals.length <= 8;
}
export function openMeeting(slug: string, roomId: string, handlers: { snapshot: (value: Snapshot) => void; status: (status: ConnectionStatus, code?: string) => void; denied: () => void; diagnostics?: (value: DisconnectDiagnostics) => void; networkBad?:()=>boolean; media?: (frame: MediaFrame) => void; activity?: (frame: ActivityUpdate) => void; transport?: (send: Send | null) => void }): () => void {
  let stopped = false, attempts = 0, socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined, heartbeat: ReturnType<typeof setInterval> | undefined;
  let connectDeadline: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | undefined;
  let lastPong = 0, onlineSince=0, timerLagMs=0,lastFrame=0;
  function clearSocket() {
    if (heartbeat) clearInterval(heartbeat);
    if (connectDeadline) clearTimeout(connectDeadline);
    heartbeat = undefined; connectDeadline = undefined;
    const old = socket; socket = undefined;
    handlers.transport?.(null);
    if (old) { old.onopen = null; old.onmessage = null; old.onclose = null; old.onerror = null; old.close(); }
  }
  function diagnostic(code:string,closeCode:number|null=null){handlers.diagnostics?.({code,closeCode,pongAgeMs:lastPong?Math.max(0,Date.now()-lastPong):null,timerLagMs,onlineMs:onlineSince?Math.max(0,Date.now()-onlineSince):0,atMs:Date.now(),lastFrameAgeMs:lastFrame?Math.max(0,Date.now()-lastFrame):null,visibility:document.visibilityState,browserOnline:navigator.onLine});}
  function schedule(status: ConnectionStatus, code="REALTIME_UNAVAILABLE", minimumSeconds=0,closeCode:number|null=null) {
    if (stopped) return;
    diagnostic(code,closeCode);
    handlers.status(status, code);
    clearSocket();
    if (retry) clearTimeout(retry);
    const delay = Math.max(minimumSeconds*1000, document.visibilityState === "hidden" ? 60000 : 15000, Math.min(120000, 15000 * 2 ** Math.min(attempts++, 3)));
    retry = setTimeout(() => void connect(), delay + Math.floor(Math.random() * 2000));
  }
  async function connect() {
    if (stopped) return;
    lastPong=0;onlineSince=0;timerLagMs=0;lastFrame=0;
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
              handlers.transport?.(frame => {
                if (stopped || socket !== current || current.readyState !== WebSocket.OPEN || current.bufferedAmount > 262144) return false;
                const message = JSON.stringify(frame);
                if (new TextEncoder().encode(message).length > 32768) return false;
                current.send(message); return true;
              });
              lastPong = Date.now();onlineSince=lastPong;let expected=lastPong+25000;
              heartbeat = setInterval(() => {
                if (socket !== current) return;
                const now=Date.now();timerLagMs=Math.max(0,now-expected);expected=now+25000;
                if (now-lastPong>65000) { schedule("degraded","HEARTBEAT_TIMEOUT"); return; }
                if (current.readyState === WebSocket.OPEN) current.send(JSON.stringify(qualityReporting&&handlers.networkBad?{type:"ping",network_bad:handlers.networkBad()===true}:{type:"ping"}));
              }, 25000);
            }
            attempts = 0; handlers.status("online"); handlers.snapshot(data);
          } else if (validActivityUpdate(data) && data.room_id === roomId && data.meeting_id === lastMeeting) {
            handlers.activity?.(data);
          } else if (data && typeof data === "object" && "type" in data) {
            if (lastMeeting) { const media = parseMedia(data,lastMeeting); if (media) handlers.media?.(media); }
            if (data.type === "pong") lastPong = Date.now();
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
