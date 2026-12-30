import assert from "node:assert/strict";
import {test} from "node:test";
import {readCounters,delta,steadyEvidence,assertQuality} from "./music-resource-evidence.mjs";
test("aggregate existing counters only, omit raw labels and irrelevant metrics",()=>{
 const c=readCounters('# TYPE sameplace_firestore_document_reads_total counter\n# TYPE sameplace_firestore_document_writes_total counter\n# TYPE sameplace_music_fallback_total counter\n# TYPE sameplace_music_recovery_total counter\nsameplace_firestore_document_reads_total{module="social"} 3\nsameplace_firestore_document_reads_total{module="decor"} 4\nsameplace_music_fallback_total{reason="deadline",result="radio"} 2\nsameplace_music_recovery_total{outcome="fallback"} 2\nsameplace_music_recovery_total{outcome="restored"} 1\nother{private="sensitive"} 99\n');
 assert.deepEqual(c,{reads:7,writes:0,deadlineFallbacks:2,recoveryFallbacks:2,restored:1});assert.throws(()=>readCounters(""));
});
test("counter reset or missing sample is a failure",()=>{assert.throws(()=>delta({reads:2},{reads:1}));assert.throws(()=>delta({reads:2},{}));assert.deepEqual(delta({reads:2},{reads:5}),{reads:3});});
const sample=()=>({at:0,store:{transactions:5,writes:3},counters:{reads:10,writes:3},clients:Array.from({length:6},()=>({requests:4,sameSocket:true,sameLinks:true,captureCalls:2}))});
test("stable playback must not create requests, writes, sockets, connections or recapture",()=>{
 const a=sample(),b=sample();b.at=12000;b.counters.reads+=5;assert.equal(steadyEvidence(a,b).musicRequests,0);
 for(const alter of [s=>s.clients[0].requests++,s=>s.store.writes++,s=>s.counters.writes++,s=>s.clients[0].sameSocket=false,s=>s.clients[0].sameLinks=false,s=>s.clients[0].captureCalls++]){const changed=sample();alter(changed);assert.throws(()=>steadyEvidence(a,changed));}
});
test("quality requires all five actual outbound streams and five measured inbound streams",()=>{const tx={outbound:{streams:5,measured:5,bitrateKbps:480}},rx=Array.from({length:5},()=>({inbound:{streams:1,measured:1,bitrateKbps:96}}));assert.equal(assertQuality(tx,rx).listeners.length,5);assert.throws(()=>assertQuality({...tx,outbound:{...tx.outbound,measured:4}},rx));assert.throws(()=>assertQuality(tx,rx.slice(0,4)));});
