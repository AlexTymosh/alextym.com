# BOC06 — local ASGI baseline (opt-in)

The existing production-registry integration test is unchanged in ordinary CI.
Explicitly set `CAPTAINS_PROFILE_DIR` to enable the measured windows. Use
`CAPTAINS_PROFILE_SECONDS=30` (10–60 seconds accepted). The existing two
scenarios are six humans plus two bots and an observer, and eight humans plus
an observer. The first window is the connected room before invitation; the
second is the second match, after all participants and the observer attach.
One reader per existing synthetic ASGI socket drains the queue; each human
sends paced input at up to 5 Hz, the observer sends none. All clients
use the same five-second heartbeat in both windows. All normal lifecycle,
chat, authorization, recovery, result and rematch assertions remain in place.
No artificial deadline acceleration is used during the measured window. The
existing test accelerates the deadline after that window. No new protocol,
provider, production route, permission or dependency is introduced.

The report captures process CPU time (percent of one logical core), sampled
RSS/working set when available, SDK histogram deltas, actual tick counts, drops,
ASGI sends/bytes/outcomes, per-client received snapshots, exact ack latency
samples summarized by nearest-rank p50/p95/p99/max, coalesced and outstanding
inputs, and buffered MemoryStore transactions/read/write counts by existing
bounded operation class. Histogram percentiles are reported as upper bucket
bounds; null may mean no sample or an unbounded final bucket. No identity,
room ID, epoch, raw media or frame content is written to the report.

Compare the two equal-length windows. Check failures, snapshot counts and ack
coverage per human before interpreting latency. RSS includes pytest and all
local ASGI peers, not the deployed server alone. Sampled peak is not true peak.
MemoryStore counts are logical buffer operations, not billed provider reads.
ASGI ack is not visual feedback latency. No real browser, AV, TURN or WAN.
Do not extrapolate this to capacity or costs. Verify the report's Git tree and
absence of unstaged changes. Store the reports outside committed source under
`.tmp/sameplace-captains-profile/`.

## Local checkpoint, 1 January 2027

The first eight-player run passed its measured window but failed with
`STALE_FENCE` after the cutoff. Every player still had one input in flight
when the fixture requested an accelerated finish. The fixture now waits
for an exact activity/epoch acknowledgement of each pending final input
before requesting that finish. This happens outside the timed window and
does not change the sampled outstanding counts or latency distribution.

Two subsequent complete runs passed on the same local snapshot
`cd63fc2c11703f0b4b100e6e0929dfc58a43d63a` (temporary Git index based on
`486c901`, no unstaged tracked edits at measurement, before documentation
updates). Each row compares a 30-second room window to a 30-second gameplay
window with one observer. The six-player case adds two bots. Other local
checks were running; these are diagnostic samples on a shared machine.

| Run / humans | Room / game CPU (% of one core) | Executed / dropped ticks | Tick p95 / p99 upper bounds (ms) | Slowest player ack p95 (ms) | Exact acks / inputs in window | Snapshot bytes sent |
| --- | --- | --- | --- | --- | --- | --- |
| 1 / 6 | 0.26 / 33.22 | 895 / 5 | 5 / 10 | 176.331 | 882 / 888 | 6,112,785 |
| 1 / 8 | 0.42 / 37.02 | 900 / 0 | 2 / 5 | 182.758 | 1,184 / 1,184 | 7,487,692 |
| 2 / 6 | 0.47 / 31.82 | 899 / 0 | 2 / 10 | 193.314 | 888 / 888 | 6,065,083 |
| 2 / 8 | 0.68 / 34.43 | 900 / 0 | 2 / 5 | 194.683 | 1,176 / 1,184 | 8,089,907 |

Room-only windows had no logical storage operations. Gameplay windows had
12 or 16 authorization reads plus six recovery reads, no writes and no
scheduler failures. No stale snapshots or ASGI send errors/timeouts. The
first six-player window had seven fenced sends and six coalesced inputs;
repeat measurements on dedicated hardware before attributing the drops.
The last eight-player window had eight pending inputs at cutoff; all were
confirmed before the forced finish. Repeat on the synchronized candidate.

Mandatory next evidence: actual browser frame time and WebRTC measurements,
matched complete room application and real provider budget in a safe isolated
environment; visual sign-off, controlled restart/reconnect and long repeated
match acceptance. If no isolated environment is available, record this as a
blocker, not a pass. All mandatory pre-merge gates and final review must be
completed before the single PR is merged. No early merge and no production
activation by this package. A post-deployment private smoke test remains a
separate rollout verification.
