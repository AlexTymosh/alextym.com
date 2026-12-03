/** One bounded probe after a suspended browser wakes; never extend server leases. */
export const PONG_LIMIT_MS=65_000;
export const WAKE_PROBE_MS=8_000;
export function heartbeatDecision(now:number,lastPong:number,lag:number,probeAt:number|null,wakeup:boolean):"ping"|"probe"|"wait"|"close"{
  if(now-lastPong<=PONG_LIMIT_MS)return "ping";
  if(probeAt!==null)return now-probeAt>=WAKE_PROBE_MS?"close":"wait";
  return wakeup||lag>=5_000?"probe":"close";
}
