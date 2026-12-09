// Strict, bounded parser for the existing game-storage exposition; no new metrics.
import assert from "node:assert/strict";

export const counters = Object.freeze([
  "document_reads", "documents_returned", "document_write_attempts", "document_writes",
  "transaction_attempts", "transaction_retries", "transaction_failures", "transactions_committed",
]);
const prefix = "sameplace_game_firestore_";
const scopes = ["command", "projection"];
export const operations = Object.freeze([
  "activity_host", "assistant", "authorization", "calendar", "catalogue", "chat",
  "decor", "game_projection", "other", "profiles", "recovery", "room_core", "social",
]);
export const globalCounters = Object.freeze(counters.filter(name => name !== "transactions_committed"));

// The existing global exporter omits untouched series but always emits TYPE lines.
// Missing families, invalid counts and unknown labels are not accepted as zero.
export function parseGlobalMetrics(raw) {
  assert.ok(typeof raw === "string" && raw.length <= 262144, "Invalid metrics payload");
  const result = Object.fromEntries(operations.map(op => [op, Object.fromEntries(globalCounters.map(name => [name, 0]))]));
  const seen = new Set(), families = new Set();
  for (const line of raw.split(/\r?\n/)) {
    const type = /^# TYPE sameplace_firestore_([a-z_]+)_total counter$/.exec(line);
    if (type && globalCounters.includes(type[1])) {
      assert.ok(!families.has(type[1]), "Duplicate global metric family");
      families.add(type[1]);
      continue;
    }
    const metric = /^sameplace_firestore_([a-z_]+)_total(?:\{|\s|$)/.exec(line);
    if (!metric || !globalCounters.includes(metric[1])) continue;
    const match = /^sameplace_firestore_([a-z_]+)_total\{module="([a-z_]+)"\} (\d+)$/.exec(line);
    assert.ok(match, "Invalid global metric line");
    const [, name, operation, value] = match;
    assert.ok(operations.includes(operation), "Unknown global storage operation");
    const key = `${operation}.${name}`, n = Number(value);
    assert.ok(!seen.has(key), "Duplicate global counter");
    assert.ok(Number.isSafeInteger(n) && n >= 0, "Invalid global counter");
    seen.add(key); result[operation][name] = n;
  }
  for (const name of globalCounters) assert.ok(families.has(name), `Missing global metric family ${name}`);
  return result;
}

export function parseGameMetrics(raw) {
  assert.ok(typeof raw === "string" && raw.length <= 262144, "Invalid metrics payload");
  const result = {command: {}, projection: {}};
  for (const line of raw.split(/\r?\n/)) {
    const match = /^sameplace_game_firestore_([a-z_]+)_total\{game="oligarch",scope="(command|projection)"\} (\d+)$/.exec(line);
    if (!match || !counters.includes(match[1])) continue;
    const [, name, scope, value] = match;
    assert.ok(!Object.hasOwn(result[scope], name), "Duplicate game counter");
    const n = Number(value);
    assert.ok(Number.isSafeInteger(n) && n >= 0, "Invalid game counter");
    result[scope][name] = n;
  }
  for (const scope of scopes) for (const name of counters) {
    assert.ok(Object.hasOwn(result[scope], name), `Missing ${prefix}${name}_total for ${scope}`);
  }
  return result;
}

export function delta(before, after) {
  assert.equal(before.epoch, after.epoch, "Cannot subtract across process restart");
  const subtract = (a, b) => {
    assert.ok(Number.isSafeInteger(a) && a >= 0 && Number.isSafeInteger(b) && b >= a, "Counter decreased or invalid");
    return b - a;
  };
  const out = {transactions: subtract(before.transactions, after.transactions),
    syntheticWrites: subtract(before.writes, after.writes), game: {}, global: {}};
  for (const scope of scopes) {
    out.game[scope] = Object.fromEntries(counters.map(name => [name, subtract(before.game[scope][name], after.game[scope][name])]));
  }
  for (const op of operations) {
    out.global[op] = Object.fromEntries(globalCounters.map(name => [name, subtract(before.global[op][name], after.global[op][name])]));
  }
  return out;
}

export function assertQuietIdle(change, {connections, elapsedMs}) {
  assert.ok(Number.isInteger(connections) && connections >= 1 && connections <= 6);
  assert.ok(Number.isFinite(elapsedMs) && elapsedMs >= 0);
  assert.equal(change.syntheticWrites, 0, "Idle synthetic writes");
  for (const scope of scopes) for (const name of counters) {
    assert.equal(change.game[scope][name], 0, `Idle ${scope}.${name}`);
  }
  // Never exempt arbitrary room reads. The only accepted operations are the
  // existing periodic authorization reads (slug + room), with no writes/retries.
  const auth = change.global.authorization;
  for (const op of operations) for (const name of globalCounters) {
    if (op === "authorization" && ["transaction_attempts", "document_reads", "documents_returned"].includes(name)) continue;
    assert.equal(change.global[op][name], 0, `Idle ${op}.${name}`);
  }
  assert.equal(change.transactions, auth.transaction_attempts, "Idle unattributed synthetic transactions");
  assert.equal(auth.document_reads, 2 * auth.transaction_attempts, "Idle unexpected authorization reads");
  assert.equal(auth.documents_returned, auth.document_reads, "Idle authorization missing document");
  // Connections have independent 60s schedules. Allow boundary jitter, not
  // arbitrary recurring activity; the test separately checks stable presence.
  const maxAuth = connections * (Math.floor(elapsedMs / 60000) + 1);
  assert.ok(auth.transaction_attempts <= maxAuth, "Idle authorization frequency exceeded");
  return {authorizationTransactions: auth.transaction_attempts, authorizationReads: auth.document_reads,
    maximumAuthorizationTransactions: maxAuth, unexpectedTransactions: 0};
}

export function latencySummary(samples) {
  assert.ok(Array.isArray(samples) && samples.length <= 120 && samples.every(x => Number.isFinite(x) && x >= 0));
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = p => sorted.length ? Math.round(sorted[Math.ceil(sorted.length * p) - 1] * 100) / 100 : null;
  return {count: sorted.length, p50: percentile(.5), p95: percentile(.95), max: percentile(1)};
}
