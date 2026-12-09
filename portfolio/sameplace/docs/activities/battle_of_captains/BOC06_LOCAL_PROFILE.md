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

Mandatory next evidence: actual browser frame time and WebRTC measurements,
matched complete room application and real provider budget in a safe isolated
environment; visual sign-off, controlled restart/reconnect and long repeated
match acceptance. If no isolated environment is available, record this as a
blocker, not a pass. All mandatory pre-merge gates and final review must be
completed before the single PR is merged. No early merge and no production
activation by this package. A post-deployment private smoke test remains a
separate rollout verification.
