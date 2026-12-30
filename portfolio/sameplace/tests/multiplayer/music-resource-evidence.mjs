// Test-only aggregate evidence. Never return identifiers or raw Prometheus labels.
import assert from "node:assert/strict";
const count=(value)=>Number.isSafeInteger(value)&&value>=0;
export function readCounters(payload){
 const families=["firestore_document_reads","firestore_document_writes","music_fallback","music_recovery"];
 for(const family of families)assert.ok(payload.includes(`# TYPE sameplace_${family}_total counter`),`Missing counter family: ${family}`);
 const result={reads:0,writes:0,deadlineFallbacks:0,recoveryFallbacks:0,restored:0};
 for(const line of payload.split(/\r?\n/)){
  const m=/^(sameplace_(?:firestore_document_reads|firestore_document_writes|music_fallback|music_recovery)_total)(?:\{([^}]+)\})?\s+(\d+)(?:\.0+)?$/.exec(line);
  if(!m)continue;
  const [,family,labels,n]=m,value=Number(n);assert.ok(count(value));
  if(family==="sameplace_firestore_document_reads_total")result.reads+=value;
  if(family==="sameplace_firestore_document_writes_total")result.writes+=value;
  if(family==="sameplace_music_fallback_total"&&/(?:^|,)reason="deadline"(?:,|$)/.test(labels??""))result.deadlineFallbacks+=value;
  if(family==="sameplace_music_recovery_total"&&labels==='outcome="fallback"')result.recoveryFallbacks+=value;
  if(family==="sameplace_music_recovery_total"&&labels==='outcome="restored"')result.restored+=value;
 }
 return result;
}
export function delta(before,after){
 const out={};for(const k of Object.keys(before)){assert.ok(count(before[k])&&count(after[k])&&after[k]>=before[k],`Invalid counter: ${k}`);out[k]=after[k]-before[k];}return out;
}
export function steadyEvidence(before,after){
 assert.equal(before.clients.length,6);assert.equal(after.clients.length,6);
 assert.ok(before.counters.reads>0,"Expected actual storage read observations");
 const counters=delta(before.counters,after.counters),store=delta(before.store,after.store);
 const musicRequests=after.clients.reduce((n,c,i)=>{assert.ok(count(c.requests)&&count(before.clients[i].requests)&&c.requests>=before.clients[i].requests);assert.equal(before.clients[i].sameSocket,true);assert.equal(before.clients[i].sameLinks,true);assert.equal(c.sameSocket,true);assert.equal(c.sameLinks,true);assert.equal(c.captureCalls,before.clients[i].captureCalls);return n+c.requests-before.clients[i].requests;},0);
 assert.equal(musicRequests,0,"Stable window caused extra music HTTP requests");assert.equal(store.writes,0,"Stable window caused durable writes");assert.equal(counters.writes,0,"Stable window caused storage write metrics");
 return {durationMs:after.at-before.at,musicRequests,store,counters,clients:6};
}
export function assertQuality(tx,rx){
 assert.equal(rx.length,5);assert.equal(tx?.outbound.streams,5);assert.equal(tx.outbound.measured,5);assert.ok(Number.isFinite(tx.outbound.bitrateKbps)&&tx.outbound.bitrateKbps>0);
 for(const q of rx){assert.equal(q?.inbound.streams,1);assert.equal(q.inbound.measured,1);assert.ok(Number.isFinite(q.inbound.bitrateKbps)&&q.inbound.bitrateKbps>0);}
 return {publisher:tx.outbound,listeners:rx.map(q=>q.inbound)};
}
