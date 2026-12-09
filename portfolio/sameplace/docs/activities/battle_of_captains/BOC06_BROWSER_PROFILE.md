# BOC06 — browser / WebRTC performance evidence

Optional `CAPTAINS_BROWSER_PROFILE_SECONDS=12` (integer 5–30) activates a
measurement stage in the existing loopback browser acceptance runner. With
that variable absent, the ordinary test workflow is unchanged. Run with
`--players 6,8` for the two measured rosters. No production code or media SDK
changes; no network endpoint, credential, provider request or new dependency.

All fixture tabs receive compact full snapshots at nominal 10 Hz during the
four windows. They cycle the three noninitial domain-derived fixture frames
with increasing tick and map revision. This is a synthetic changing-board
workload, not a real network simulation or actual trajectory. All other tabs
retain their default video mode; the foreground tab is measured in panel,
both, boats, and hidden modes. A fresh synthetic epoch resets the fixture
before ordinary remaining checks; the media tracks are not replaced.

Record actual frame intervals from requestAnimationFrame, rate and percentiles,
long tasks where supported, optional Chromium JS heap, visible video frame
progress, and before/after real RTCPeerConnection.getStats counters. A
fixture-only constructor probe records existing connections, not extra peers.
Reports include bounded per-kind bitrate deltas, packet counters, video
encode/decode/drop counters, optional RTT/jitter observations and unmatched
stats. No peer addresses, candidate IDs, SDP, raw stats or media are exported
by the new measurement stage. Packet loss deltas can be negative under RTP
counter corrections; do not interpret as a literal negative loss rate.

Validity checks require foreground visibility, Pixi surface, active snapshot
feed, stable connected peers, positive inbound/outbound video bitrate and
progressing visible videos. Functional acceptance remains unchanged. Frame
cadence is not direct GPU completion or input-to-visible latency. SwiftShader
and multiple tabs on one machine are deliberately conservative but not a
production GPU or distributed-client benchmark. Heap is optional JS heap,
not process or GPU RAM. RTT/jitter are endpoint observations, not quantiles.
The actual achieved snapshot Hz and per-tab feed counts must be examined;
no FPS target is declared passed by this harness. No real Firestore/Render,
WAN/TURN or full MeetingPanel. Long soak, artistic approval and isolated
full-application deployment remain required before merge. No early merge.

Backend baseline: local 30-second ASGI windows, commit 47550cc, measured tree
26e124303a0e1a42aecf2700e5e58cc53ead9e90. Average snapshot bytes 19111.68 ->
3491.30 (6 humans + 2 bots + observer), 19285.38 -> 3209.74 (8 humans +
observer); zero dropped ticks and snapshot send errors. One-core process CPU
38.17 -> 33.75%, 42.85 -> 39.31%; worst per-player p95 ack 182 -> 177 ms and
205 -> 205 ms. Single short run; no production billing or capacity claim.

CI follow-up: 47550cc passed 703 regular Playwright tests, but the standalone
Canvas/Pixi check failed to initialize because its manual CommonJS loader did
not include the new ownership-wire module. Register it, exercise a compact
full board frame in the Canvas check, and surface script initialization errors.
This is a test-harness correction, not a production decoder change.
