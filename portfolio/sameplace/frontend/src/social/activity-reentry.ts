/** Recover previously confirmed membership in the current mounted parent room.
 * Never resume a game, capture media, or replay a game command. */
export type RecoverySource = {key:string;meetingId:string;connectionId:string;membershipId:string;locationId:string};
export type ReentrySnapshot = { connection?: string; source: RecoverySource | null; child?: { id: string; state: string; module?: { module_id: string }; activity_id?: string | null } | null };
export type RecoveryProof = {request_id:string;meeting_id:string;connection_id:string;membership_id:string;location_id:string};
function recoveryProof(source:RecoverySource,requestId:string):RecoveryProof {
  return {request_id:requestId,meeting_id:source.meetingId,connection_id:source.connectionId,membership_id:source.membershipId,location_id:source.locationId};
}
type Request = (id: string, connection: string, signal: AbortSignal, existingOnly: boolean, transition:RecoveryProof) => Promise<unknown>;
type Schedule = (callback: () => void, delay: number) => () => void;
const schedule: Schedule = (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); };
const delays = [1500, 3000, 6000];
export function reentryDelay(error: unknown, attempt: number): number | null {
  if (attempt < 1 || attempt > delays.length) return null;
  const value = error && typeof error === "object" ? error as { status?: number; code?: string; retryAfterSeconds?: number } : {};
  const transient = typeof value.status !== "number" || value.status === 408 || value.status === 429 || value.status >= 500 ||
    value.status === 409 && ["RETRY_REALTIME", "LOBBY_PROMOTING", "STALE_VERSION", "JOIN_MEETING_REQUIRED"].includes(value.code ?? "");
  if (!transient) return null;
  const retry = typeof value.retryAfterSeconds === "number" && Number.isFinite(value.retryAfterSeconds) ? Math.max(0, value.retryAfterSeconds * 1000) : 0;
  // Do not start a background retry if the server requires a long cooldown.
  return retry > 30000 ? null : Math.max(delays[attempt - 1], retry);
}
export class ActivityReentry {
  private target: string | null = null;
  private existingOnly = false;
  private suppressed: string | null = null;
  private connection: string | null = null;
  private source: RecoverySource | null = null;
  private requestId: string | null = null;
  private returning = false;
  private attempts = 0;
  private active: AbortController | null = null;
  private cancelTimer: (() => void) | null = null;
  private cancelDeadline: (() => void) | null = null;
  private disposed = false;
  constructor(private request: Request, private failed: () => void, private later: Schedule = schedule) {}
  private clear() {
    this.cancelTimer?.(); this.cancelTimer = null;
    this.cancelDeadline?.(); this.cancelDeadline = null;
    const active = this.active; this.active = null; active?.abort();
  }
  cancel() { this.clear(); this.target = null; this.existingOnly = false; this.suppressed = null; this.connection = null; this.source = null; this.requestId = null; this.returning = false; this.attempts = 0; }
  leaveIntent(id?: string) { const target = id ?? this.target ?? this.suppressed; this.cancel(); this.suppressed = target; }
  isLeaving(id: string): boolean { return this.suppressed === id; }
  dispose() { this.disposed = true; this.cancel(); }
  restoreHint(id:string,existingOnly:boolean) {
    if(this.disposed||!(/^[a-f0-9]{32}$/).test(id))return;
    this.cancel();this.target=id;this.existingOnly=existingOnly;this.returning=true;
  }
  disconnected() {
    if (this.disposed) return;
    this.clear(); this.connection = null; this.source = null; this.requestId = null;
    if (this.target) { if (!this.returning) this.attempts = 0; this.returning = true; }
  }
  observe(value: ReentrySnapshot) {
    if (this.disposed) return;
    if (value.child?.state === "joined") {
      // A delayed pre-leave snapshot must not restore reconnect intent.
      if (value.child.id === this.suppressed) return;
      if (!value.source || value.source.locationId !== value.child.id || value.source.connectionId !== value.connection) {
        if (this.returning) this.fail(); else this.cancel();
        return;
      }
      this.cancel(); this.target = value.child.id;
      this.existingOnly = value.child.activity_id === null; return;
    }
    if (value.child || !this.returning) { this.cancel(); return; }
    if (!this.target || !value.connection) return;
    // A reconnect is an authorization attempt from the newly admitted lounge,
    // never permission to override a current conversation or another location.
    const source = value.source;
    if (!source || source.connectionId !== value.connection || source.locationId !== "lounge") { this.fail(); return; }
    if (this.connection !== value.connection) {
      this.clear(); this.connection = value.connection; this.source = source; this.requestId = crypto.randomUUID();
    } else if (this.source?.key !== source.key) {
      // A-B-A on the same connection is a new membership, not a retry.
      this.fail(); return;
    }
    if (!this.active && !this.cancelTimer) this.start();
  }
  private fail() { this.cancel(); if (!this.disposed) this.failed(); }
  private start() {
    if (this.disposed || !this.returning || !this.target || !this.connection || !this.source || !this.requestId || this.active) return;
    if (this.attempts >= 4) { this.fail(); return; }
    const target = this.target, connection = this.connection, existingOnly = this.existingOnly, controller = new AbortController();
    const transition = recoveryProof(this.source,this.requestId);
    this.active = controller; this.attempts++;
    const current = () => !this.disposed && this.active === controller && this.target === target && this.connection === connection && this.returning;
    const finish = (delay: number | null) => {
      if (!current()) return;
      this.cancelDeadline?.(); this.cancelDeadline = null; this.active = null; controller.abort();
      if (delay === null) { this.fail(); return; }
      this.cancelTimer = this.later(() => { this.cancelTimer = null; this.start(); }, delay);
    };
    this.cancelDeadline = this.later(() => finish(reentryDelay({ status: 408 }, this.attempts)), 10000);
    void Promise.resolve().then(() => current() ? this.request(target, connection, controller.signal, existingOnly, transition) : undefined).then(() => {
      // The authoritative joined snapshot, not the HTTP response, confirms membership.
      finish(5000);
    }, error => finish(reentryDelay(error, this.attempts)));
  }
}

/** Recovery is a transport state, not a paused game or an incomplete projection. */
export function dominoRecoveryVisible(visit:boolean, status:string, reconnectPending:boolean, joined:boolean, denied:boolean, failed:boolean):boolean {
  return visit && !denied && !failed && (status === "connecting" || status === "degraded" || status === "online" && reconnectPending && !joined);
}
export type LocationHint={id:string;existingOnly:boolean};
export function readLocationHint(storage:Pick<Storage,"getItem">,key:string):LocationHint|null {
  try{const raw=storage.getItem(key);if(!raw)return null;const v=JSON.parse(raw) as LocationHint;return v&&typeof v.id==="string"&&/^[a-f0-9]{32}$/.test(v.id)&&typeof v.existingOnly==="boolean"?v:null;}catch{return null;}
}
export function rememberLocation(storage:Pick<Storage,"getItem"|"setItem"|"removeItem">,key:string,value:LocationHint|null):void {
  try{if(!value){storage.removeItem(key);return;}const raw=JSON.stringify(value);if(storage.getItem(key)!==raw)storage.setItem(key,raw);}catch{/* optional storage */}
}
type ExitIntent = {id:string;meetingId?:string;membershipId?:string};
function readExit(storage:Pick<Storage,"getItem">,key:string):ExitIntent|null {
  try {
    const raw=storage.getItem(key);if(!raw||raw.length>512)return null;
    if(!raw.startsWith("{"))return raw.length<=128?{id:raw}:null;
    const v=JSON.parse(raw) as ExitIntent;
    const opaque=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{32}$/.test(x);
    return v&&opaque(v.id)&&opaque(v.meetingId)&&opaque(v.membershipId)?v:null;
  } catch { return null; }
}
export function pendingExit(storage:Pick<Storage,"getItem">,key:string):string|null {
  return readExit(storage,key)?.id??null;
}
/** A persisted leave can be retried after socket replacement only if the
 * server still confirms the exact original membership. A legacy ID is merely
 * a recovery suppression hint, not authority to issue a new leave. */
export function matchesExit(storage:Pick<Storage,"getItem">,key:string,id:string,source:RecoverySource|null):boolean {
  const value=readExit(storage,key);
  return !!source&&source.locationId===id&&value?.id===id&&value.meetingId===source.meetingId&&value.membershipId===source.membershipId;
}
export function rememberExit(storage:Pick<Storage,"setItem"|"removeItem">,key:string,id:string|null,source?:RecoverySource|null):void {
  try {
    if(!id){storage.removeItem(key);return;}
    storage.setItem(key,source?.locationId===id?JSON.stringify({id,meetingId:source.meetingId,membershipId:source.membershipId}):id);
  } catch { /* Storage can be disabled; the live leave remains authoritative. */ }
}
