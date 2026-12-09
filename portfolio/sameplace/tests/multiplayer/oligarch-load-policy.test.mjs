import assert from "node:assert/strict";
import test from "node:test";
import {counters, globalCounters, parseGameMetrics, parseGlobalMetrics, delta, assertQuietIdle, latencySummary} from "./oligarch-load-policy.mjs";

function exposition(n=0) {
  return ["# TYPE sameplace_game_firestore_document_reads_total counter", ...["command", "projection"].flatMap(scope => counters.map(name => `sameplace_game_firestore_${name}_total{game="oligarch",scope="${scope}"} ${n}`)), 'sameplace_game_firestore_document_reads_total{game="domino",scope="command"} 999'].join("\n");
}
function globalExposition() {return globalCounters.map(name=>`# TYPE sameplace_firestore_${name}_total counter`).join("\n");}
function sample(n, epoch=1) {return {epoch, transactions:n, writes:n, game:parseGameMetrics(exposition(n)),global:parseGlobalMetrics(globalExposition())};}
const idleOptions={connections:6,elapsedMs:120113};
function idle(auth=0) {const d=delta(sample(1),sample(1));d.transactions=auth;d.global.authorization.transaction_attempts=auth;d.global.authorization.document_reads=2*auth;d.global.authorization.documents_returned=2*auth;return d;}
test("reads fixed existing game counters, ignores other modules",()=>assert.equal(parseGameMetrics(exposition(4)).command.document_reads,4));
test("missing or duplicate series is not treated as zero",()=>{assert.throws(()=>parseGameMetrics(""),/Missing/);assert.throws(()=>parseGameMetrics(exposition()+"\n"+exposition()),/Duplicate/);});
test("invalid counter cannot be accepted",()=>assert.throws(()=>parseGameMetrics(exposition().replace('} 0','} 9007199254740992')),/Invalid/));
test("delta computes same process counters",()=>{const d=delta(sample(2),sample(7));assert.equal(d.syntheticWrites,5);assert.equal(d.game.projection.document_reads,5);});
test("counter reset is not hidden",()=>{assert.throws(()=>delta(sample(1),sample(2,2)),/restart/);assert.throws(()=>delta(sample(2),sample(1)),/decreased/);});
test("global sparse counters and present series",()=>{const raw=globalExposition()+'\nsameplace_firestore_document_reads_total{module="authorization"} 24';const p=parseGlobalMetrics(raw);assert.equal(p.authorization.document_reads,24);assert.equal(p.recovery.document_reads,0);assert.throws(()=>parseGlobalMetrics(""),/Missing/);assert.throws(()=>parseGlobalMetrics(raw+'\nsameplace_firestore_document_reads_total{module="authorization"} 24'),/Duplicate/);});
test("global counters reject malformed, unknown and unsafe series",()=>{for(const line of ['sameplace_firestore_document_reads_total{module="authorization"} -1','sameplace_firestore_document_reads_total{module="unregistered"} 1','sameplace_firestore_document_reads_total{module="authorization"} 9007199254740992'])assert.throws(()=>parseGlobalMetrics(globalExposition()+"\n"+line));});
test("global delta detects a counter decrease",()=>{const a=sample(1),b=sample(2);a.global.authorization.document_reads=10;assert.throws(()=>delta(a,b),/decreased/);});
test("quiet idle accepts only accounted bounded authorization",()=>{assert.deepEqual(assertQuietIdle(idle(12),idleOptions),{authorizationTransactions:12,authorizationReads:24,maximumAuthorizationTransactions:18,unexpectedTransactions:0});assert.doesNotThrow(()=>assertQuietIdle(idle(),idleOptions));});
test("quiet idle rejects game activity, writes and other scopes",()=>{for(const mutate of [d=>d.game.projection.document_reads=1,d=>d.syntheticWrites=1,d=>d.global.authorization.document_write_attempts=1,d=>d.global.recovery.transaction_attempts=1,d=>d.global.other.document_reads=1,d=>d.global.authorization.transaction_retries=1,d=>d.global.authorization.transaction_failures=1]){const d=idle(12);mutate(d);assert.throws(()=>assertQuietIdle(d,idleOptions),/Idle/);}});
test("quiet idle rejects unexplained transactions and incorrect authorization read counts",()=>{let d=idle(12);d.transactions++;assert.throws(()=>assertQuietIdle(d,idleOptions),/unattributed/);d=idle(12);d.global.authorization.document_reads++;assert.throws(()=>assertQuietIdle(d,idleOptions),/authorization reads/);d=idle(12);d.global.authorization.documents_returned--;assert.throws(()=>assertQuietIdle(d,idleOptions),/missing document/);assert.throws(()=>assertQuietIdle(idle(19),idleOptions),/frequency/);});
test("nearest rank latency includes count and empty sample",()=>{assert.deepEqual(latencySummary([4,1,2,3]),{count:4,p50:2,p95:4,max:4});assert.deepEqual(latencySummary([]),{count:0,p50:null,p95:null,max:null});assert.throws(()=>latencySummary([NaN]));});
