/** Process-local client for the experimental realtime envelope.
 * No socket, timers, storage, renderer or game-specific assumptions.
 * The room transport owns identity, connection and current scope.
 */
import type {RealtimeAttach,RealtimeError,RealtimeInput,RealtimePause,RealtimePlayerSnapshot,RealtimeSpectatorSnapshot,RealtimeStart,RealtimeUnavailable} from "./wire.generated";

export const REALTIME_PREFIX = "activity.realtime.";
const MAX_FRAME_BYTES = 95_000;
const MAX_INPUT_BYTES = 512;
const MIN_INPUT_INTERVAL_MS = 1000 / 30;
const encoder = new TextEncoder();

type ObjectValue = Record<string, unknown>;
type Send = (frame: object) => boolean;
export type RealtimeSnapshot = RealtimePlayerSnapshot | RealtimeSpectatorSnapshot;
export type RealtimeFrame = RealtimeSnapshot | RealtimeUnavailable | RealtimeError;
type ClientFrame = RealtimeStart | RealtimeAttach | RealtimePause | RealtimeInput;
export type RealtimeScope = {
  room: string; meeting: string; connection: string; space: string; activity: string;
  roomRevision: number; activityRevision: number;
};
export type RealtimeState = Readonly<{
  phase: "idle" | "attaching" | "live" | "unavailable";
  snapshot: RealtimeSnapshot | null;
  code: string | null;
}>;
const idle = (): RealtimeState => ({phase: "idle", snapshot: null, code: null});
function object(value: unknown): value is ObjectValue {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function id(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}
function integer(value: unknown, minimum = 0): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
}
function code(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z_]{3,50}$/.test(value);
}
function exact(value: ObjectValue, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
}
function boundedJson(value: unknown, limit: number): boolean {
  try {
    const json = JSON.stringify(value);
    return typeof json === "string" && encoder.encode(json).length <= limit;
  } catch { return false; }
}
export function isRealtimeFrame(value: unknown): boolean {
  return object(value) && typeof value.type === "string" && value.type.startsWith(REALTIME_PREFIX);
}
export function parseRealtimeFrame(value: unknown): RealtimeFrame | null {
  if (!object(value)) return null;
  if (value.type === "activity.realtime.error") {
    return exact(value, ["type", "code"]) && code(value.code) ? {type: value.type, code: value.code} : null;
  }
  if (value.type === "activity.realtime.unavailable") {
    return exact(value, ["type", "activity_id", "code"]) && id(value.activity_id) && code(value.code)
      ? {type: value.type, activity_id: value.activity_id, code: value.code} : null;
  }
  if (value.type !== "activity.realtime.snapshot" || !id(value.activity_id) || !id(value.epoch) ||
      !integer(value.tick) || (value.phase !== "running" && value.phase !== "paused") ||
      !object(value.projection)) return null;
  const keys = ["type", "activity_id", "epoch", "tick", "phase", "projection", "role"];
  if (value.role === "player") {
    if (!exact(value, [...keys, "seat", "generation", "ack"]) || !integer(value.seat) || value.seat > 7 ||
        !integer(value.generation, 1) || !integer(value.ack, -1)) return null;
  } else if (value.role !== "spectator" || !exact(value, keys)) return null;
  return boundedJson(value, MAX_FRAME_BYTES) ? value as RealtimeSnapshot : null;
}
/** Only the current joined scope, not a remembered board or an invitation. */
export function scopeFromRoom(value: unknown): RealtimeScope | null {
  if (!object(value) || value.type !== "room.snapshot" || !id(value.room_id) || !id(value.meeting_id) || !integer(value.room_revision)) return null;
  const runtime = value.activity_runtime;
  if (!object(runtime) || runtime.spaces !== true || !id(runtime.connection_id) || !integer(runtime.revision)) return null;
  const space = runtime.space;
  if (!object(space) || space.state !== "joined" || !id(space.id) || !id(space.activity_id)) return null;
  return {room: value.room_id, meeting: value.meeting_id, connection: runtime.connection_id,
    space: space.id, activity: space.activity_id, roomRevision: value.room_revision, activityRevision: runtime.revision};
}
function sameScope(a: RealtimeScope, b: RealtimeScope): boolean {
  return a.room === b.room && a.meeting === b.meeting && a.connection === b.connection && a.space === b.space && a.activity === b.activity;
}
const NONFATAL_INPUT = new Set(["INPUT_RATE_LIMIT", "INPUT_UNAVAILABLE", "INVALID_INPUT", "STALE_SEQUENCE", "INVALID_SEQUENCE"]);
const RETRY = new Set(["RETRY_REALTIME", "AUTHORIZATION_EXPIRED"]);

/** One channel per actual socket. No queued input or automatic mutation replay.
 * The renderer explicitly starts/attaches; room snapshots and disconnects fence it.
 * Module-specific projection validation and interpolation belong to its adapter.
 */
export class RealtimeChannel {
  private scope: RealtimeScope | null = null;
  private stateValue = idle();
  private requested = false;
  private disposed = false;
  private listeners = new Set<() => void>();
  private epoch: string | null = null;
  private tick = -1;
  private generation = 0;
  private sequence = -1;
  private acknowledged = -1;
  private playerSeat: number | null = null;
  private spectator = false;
  private lastInput = -Infinity;

  constructor(private readonly send: Send, private readonly changed: (value: RealtimeState) => void = () => {},
              private readonly clock: () => number = () => performance.now()) {}
  get state(): RealtimeState { return this.stateValue; }
  getSnapshot = (): RealtimeState => this.stateValue;
  subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  /** Identity only, for retaining room media while revisions change. Never authorises play. */
  matchesLocation(scope: RealtimeScope): boolean {
    return !this.disposed && !!this.scope && sameScope(this.scope, scope);
  }
  matchesScope(scope: RealtimeScope): boolean {
    const current = this.scope;
    return !!current && this.matchesLocation(scope) &&
      current.roomRevision === scope.roomRevision && current.activityRevision === scope.activityRevision;
  }
  private publish(phase: RealtimeState["phase"], snapshot: RealtimeSnapshot | null, error: string | null = null) {
    this.stateValue = {phase, snapshot, code: error};
    this.changed(this.stateValue);
    Array.from(this.listeners).forEach(listener => listener());
  }
  private reset() {
    this.requested = false; this.epoch = null; this.tick = -1; this.generation = 0;
    this.sequence = -1; this.acknowledged = -1; this.playerSeat = null; this.spectator = false; this.lastInput = -Infinity;
    this.publish("idle", null);
  }
  setScope(next: RealtimeScope | null): void {
    if (this.disposed) return;
    const previous = this.scope;
    this.scope = next ? {...next} : null;
    if (!previous || !next || !sameScope(previous, next)) {
      if (previous || next || this.requested) this.reset();
    } else if (previous.roomRevision !== next.roomRevision || previous.activityRevision !== next.activityRevision) {
      if (this.requested) this.publish("attaching", null);
    }
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.scope = null; this.reset(); this.listeners.clear();
  }
  private sendFrame(frame: ClientFrame): boolean {
    if (this.disposed || !this.scope || !boundedJson(frame, MAX_INPUT_BYTES)) return false;
    try { return this.send(frame); } catch { return false; }
  }
  private request(frame: RealtimeStart | RealtimeAttach): boolean {
    if (!this.sendFrame(frame)) return false;
    this.requested = true;
    this.publish("attaching", null);
    return true;
  }
  start(revision: number, requestId: string): boolean {
    return !!this.scope && integer(revision) && id(requestId) &&
      this.request({type: "activity.realtime.start", activity_id: this.scope.activity, revision, request_id: requestId});
  }
  attach(): boolean {
    return !!this.scope && this.request({type: "activity.realtime.attach", activity_id: this.scope.activity});
  }
  pause(paused: boolean): boolean {
    const snapshot = this.state.snapshot;
    return typeof paused === "boolean" && !!snapshot &&
      this.sendFrame({type: "activity.realtime.pause", activity_id: snapshot.activity_id, epoch: snapshot.epoch, paused});
  }
  input(payload: RealtimeInput["payload"]): boolean {
    const snapshot = this.state.snapshot;
    if (!snapshot || snapshot.role !== "player" || snapshot.phase !== "running" || !object(payload) || this.sequence >= Number.MAX_SAFE_INTEGER) return false;
    const now = this.clock();
    if (!Number.isFinite(now) || now - this.lastInput < MIN_INPUT_INTERVAL_MS) return false;
    const seq = this.sequence + 1;
    // Do not consume sequence or retain a command if the existing socket refuses it.
    if (!this.sendFrame({type: "activity.realtime.input", activity_id: snapshot.activity_id, epoch: snapshot.epoch, seq, payload})) return false;
    this.sequence = seq; this.lastInput = now;
    return true;
  }
  receive(value: unknown): void {
    if (this.disposed || !this.scope || !this.requested || !isRealtimeFrame(value)) return;
    const frame = parseRealtimeFrame(value);
    if (!frame) { this.requested = false; this.publish("unavailable", null, "INVALID_FRAME"); return; }
    if (frame.type === "activity.realtime.error") {
      if (NONFATAL_INPUT.has(frame.code) && this.state.snapshot) return;
      if (!RETRY.has(frame.code)) this.requested = false;
      this.publish("unavailable", null, frame.code); return;
    }
    if (frame.activity_id !== this.scope.activity) return;
    if (frame.type === "activity.realtime.unavailable") {
      if (!RETRY.has(frame.code)) this.requested = false;
      this.publish("unavailable", null, frame.code); return;
    }
    if ((this.epoch !== null && this.epoch !== frame.epoch) || frame.tick < this.tick) return;
    if (frame.role === "player") {
      // Retirement cannot be reversed in this epoch. A same-seat generation
      // increase is only accepted from a new server-authorized snapshot.
      if (this.spectator || (this.playerSeat !== null && this.playerSeat !== frame.seat) || frame.generation < this.generation) return;
      if (frame.generation > this.generation) {
        this.generation = frame.generation; this.sequence = frame.ack; this.acknowledged = frame.ack; this.lastInput = -Infinity;
      } else {
        if (frame.ack < this.acknowledged) return;
        this.acknowledged = frame.ack; this.sequence = Math.max(this.sequence, frame.ack);
      }
      this.playerSeat = frame.seat;
    } else {
      this.spectator = true;
    }
    this.epoch = frame.epoch; this.tick = frame.tick;
    this.publish("live", frame);
  }
}
