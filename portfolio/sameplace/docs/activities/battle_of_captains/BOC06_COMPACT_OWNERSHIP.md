# BOC06 — compact self-contained ownership projection

Baseline: staged tree `db3f6f860aed92e14c23a2c51f8d49eb9be5aee1`, 30-second
local ASGI windows on Windows, Python 3.12.10. Six humans + two bots + one
observer: 899 scheduler ticks, zero dropped, 34,649,476 snapshot bytes / 1813
sends, CPU 38.17% of one logical core, worst peer ack p95 181.768 ms. Eight
humans + one observer: 900 ticks, zero dropped, 43,160,673 bytes / 2238 sends,
CPU 42.85%, worst peer ack p95 205.437 ms. Engine p95 upper histogram bucket
5 ms in both. These are not WAN, provider or browser measurements. Both
windows passed; reports were collected before ROOM01F integration.

A full 74x74 grid has 5476 cells. Encoding an array of mostly -1 repeatedly
costs up to four ASCII bytes per cell. Instead, the Captains transport adapter
encodes `owners` as an independent full string. `d1:` is one ASCII digit per
cell (digit = owner + 2). `r1:` is a comma-separated series of digit:positive
count pairs in row-major order. Choose the shorter payload, including dense
fallback when runs would expand it. Size <= cells + 3 characters; no history,
cache, delta or cross-client state. The client validates format and length,
limits expansion to the known board dimensions (<= 16384 cells), then runs
all existing owner, protected cell, area and boat validations. Legacy arrays
remain accepted. Domain projections, fixtures, persisted results, role and
fence checks, tick/snapshot rates and SDK DTOs are unchanged. Public-summary
spectators never receive a board. The compact module projection requires a
matching frontend decoder; older builds cannot render it. Keep publication
closed during deployment and require matched backend/frontend before enabling.

Run scoped Ruff, codec tests, real ASGI integration and original domain/fixture
checks; then rerun the same 30-second measured windows. Compare average
payload size per successful send rather than raw bytes alone; provisional
acceptance target >= 50% smaller in both measured scenarios, no new dropped
ticks, scheduler errors or failed profile windows. Analyze latency/CPU rather
than guaranteeing their improvement. No tolerance increase. The local browser
component harness exercises compact frames through RealtimeChannel and the
real renderer; complete AV regression for 2/6/8 clients remains required.

Actual WAN bandwidth, CPU on deployed server, GPU, browser FPS, WebRTC and
Firestore billing remain open. No new main merge or public activation.
