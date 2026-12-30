/** On-demand, local-only statistics from negotiated music senders/receivers.
 * No identifiers or raw reports escape; no timer, transport or track mutation. */
type Direction = "inbound" | "outbound";
export type QualityEndpoint = { direction: Direction; identity: object; read: () => Promise<RTCStatsReport>; current: () => boolean };
export type MusicQuality = { inbound: QualitySummary; outbound: QualitySummary };
type QualitySummary = { streams: number; measured: number; bitrateKbps: number | null; packetLossPercent: number | null; jitterMaxMs: number | null };
type Counter = { id: string; ssrc: number; timestamp: number; bytes: number; received: number | null; lost: number | null; jitter: number | null };
type Interval = { kbps: number; received: number | null; lost: number | null; jitter: number | null };
const MAX_ENDPOINTS = 10;
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const natural = (n: unknown): n is number => finite(n) && Number.isSafeInteger(n) && n >= 0;
const round = (n: number) => Math.round(n * 100) / 100;
function counter(report: RTCStatsReport, direction: Direction): Counter | null {
  let found: Counter | null = null, count = 0;
  report.forEach(s => {
    if (s.type !== `${direction}-rtp` || (s.kind ?? s.mediaType) !== "audio") return;
    count++;
    const bytes = direction === "inbound" ? s.bytesReceived : s.bytesSent;
    if (typeof s.id !== "string" || !natural(s.ssrc) || s.ssrc > 0xffffffff || !finite(s.timestamp) || !natural(bytes)) return;
    found = { id: s.id, ssrc: s.ssrc, timestamp: s.timestamp, bytes,
      received: natural(s.packetsReceived) ? s.packetsReceived : null,
      // RFC 3550 loss counters can be negative or decrease with late arrival.
      lost: finite(s.packetsLost) && Number.isSafeInteger(s.packetsLost) ? s.packetsLost : null,
      jitter: finite(s.jitter) && s.jitter >= 0 && s.jitter <= 60 ? s.jitter * 1000 : null };
  });
  return count === 1 ? found : null;
}
function interval(a: Counter | undefined, b: Counter): Interval | null {
  if (!a || a.id !== b.id || a.ssrc !== b.ssrc) return null;
  const ms = b.timestamp - a.timestamp;
  if (ms < 250 || ms > 30000 || b.bytes < a.bytes) return null;
  const kbps = (b.bytes - a.bytes) * 8 / ms;
  if (!Number.isFinite(kbps) || kbps > 10000) return null;
  const received = a.received !== null && b.received !== null ? b.received - a.received : null;
  const lost = a.lost !== null && b.lost !== null ? b.lost - a.lost : null;
  return {kbps, received: received !== null && received >= 0 ? received : null,
    lost: lost !== null && lost >= 0 ? lost : null, jitter: b.jitter};
}
function summary(streams: number, values: Interval[], direction: Direction): QualitySummary {
  const measured = values.length;
  const complete = measured > 0 && measured === streams;
  const counts = direction === "inbound" && complete && values.every(v => v.received !== null && v.lost !== null);
  const received = values.reduce((n,v) => n+(v.received ?? 0),0), lost = values.reduce((n,v) => n+(v.lost ?? 0),0);
  const jitter = values.map(v=>v.jitter).filter((v):v is number=>v!==null);
  return {streams, measured, bitrateKbps: complete ? round(values.reduce((n,v)=>n+v.kbps,0)) : null,
    packetLossPercent: counts && received+lost>0 ? round(100*lost/(received+lost)) : null,
    jitterMaxMs: direction === "inbound" && complete && jitter.length===measured ? round(Math.max(...jitter)) : null};
}
export class MusicQualitySampler {
  private grant: object | null = null;
  private baseline = new Map<object, {direction: Direction; value: Counter}>();
  private busy = false;
  private version = 0;
  reset() { this.grant=null; this.baseline.clear(); this.version++; }
  async sample(grant: object, endpoints: QualityEndpoint[], current: () => boolean): Promise<MusicQuality | null> {
    if (this.busy) return null;
    if (!current() || !endpoints.length || endpoints.length>MAX_ENDPOINTS || new Set(endpoints.map(e=>e.identity)).size!==endpoints.length) { this.reset(); return null; }
    if (grant!==this.grant) {this.reset();this.grant=grant;}
    this.busy=true;
    const version=this.version;
    try {
      const next=new Map<object,{direction:Direction;value:Counter}>();
      const values: Record<Direction,Interval[]> = {inbound:[],outbound:[]};
      // A failed or unsupported report is unknown, not zero; no raw error text.
      const reports=await Promise.all(endpoints.map(async e=>{
        try{return counter(await e.read(),e.direction);}catch{return null;}
      }));
      if (version!==this.version || !current() || !endpoints.every(e=>e.current())) {if(version===this.version)this.reset();return null;}
      endpoints.forEach((e,i)=>{
        const value=reports[i];if(!value)return;
        const old=this.baseline.get(e.identity);
        const delta=interval(old?.direction===e.direction?old.value:undefined,value);
        if(delta)values[e.direction].push(delta);
        // Preserve a recent valid baseline for rapid repeated calls (<250 ms).
        const keep=old?.direction===e.direction&&old.value.id===value.id&&old.value.ssrc===value.ssrc&&value.bytes>=old.value.bytes&&value.timestamp>=old.value.timestamp&&value.timestamp-old.value.timestamp<250;
        next.set(e.identity,{direction:e.direction,value:keep?old.value:value});
      });
      this.baseline=next;
      return {inbound:summary(endpoints.filter(e=>e.direction==="inbound").length,values.inbound,"inbound"),outbound:summary(endpoints.filter(e=>e.direction==="outbound").length,values.outbound,"outbound")};
    } finally {this.busy=false;}
  }
}
