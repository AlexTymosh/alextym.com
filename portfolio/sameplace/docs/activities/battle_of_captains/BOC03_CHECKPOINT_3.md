# BOC03 checkpoint 3 - full-roster transport faults and bot recovery

Base: PR370 `97c1ca15002d7b91a6564b839df3c48171bac069`, main
`b76a6d963cff26c1e14dc03ddc29aa1ff405d1cd`. All seven CP2 paths are present.
Backend CI run 48184823789, job 147896960341: Ruff passed (733 formatted
files), 2833 passed, 13 skipped, one warning. Both full-roster rematch cases
passed. Project, Docker and RAG passed; frontend remained in progress at the
last check. CP3 remains a candidate, not final BOC03 acceptance.

## Full-roster transport acceptance

Extend both existing real ASGI roster/rematch cases (six humans + two bots,
eight humans, each with an additional observer). In round one, block only
Bob's optional snapshot sends with the existing Peer harness. Alice must
receive a heartbeat response and a newer acknowledged input during that
stall. Release the stall and close Bob's old socket, reconnect through the
real admission/attach path, assert the unchanged activity epoch and seat ID,
new connection, increased controller generation, reset sequence acknowledgement,
updated durable lock and successful steering in the same running match.
Continue the existing result, explicit rematch consent, second-round and stale
activity tests. No test skips or relaxed assertions. The deadline acceleration
remains test-only. This checks slow receiver isolation and an ordinary
reconnect in the in-process ASGI transport, not real WAN latency, packet loss,
WebRTC, or 30-second deadline expiration. The latter remains covered by
existing focused SDK tests; real browser/network and AV acceptance is pending.

## Bot recovery

Existing choose_inputs only treated a long or suspended net as a reason to
return. A boat with an erased/invalidated net, or outside own water after
respawn protection, has no anchor to start a new capture. Its ordinary
attack/exploration policy did not prioritize returning. The new branch detects
alive bots outside their own water without a path and selects a first waypoint
on a shortest four-connected route to any owned water cell, excluding land.
All boats use their existing heading controls, no teleport or new boost,
no hidden information, no wall clock, no I/O. Recovery search is recalculated
from the current public board every three ticks, staggered by seat, and does
not store stale paths or modify state. Other decision logic and difficulties
are unchanged. It is a discrete waypoint policy, not a continuous navigation
or guaranteed avoidance solver; physical inertia and boat/net collisions
still apply. Difficulty balance, full simulation recovery and capture rate
are not claimed as verified by these decision-level tests.

## Evidence

Verified the original bots.py and geometry.py by exact Git blob SHA
`f173f21e3926f052bbf047ee441f23cde0328fd0` and
`cc72f8328b82dc080f5aa7e6b8f022fcafa9b046`. The eight new pytest cases used
that copied geometry and bot policy with a synthetic match and the exact Input
class contract, not the full repository: original policy 7 failed / 1 passed;
patched policy 8 passed. Tests check all three levels, land detour waypoint,
no boost, deterministic nonmutation, staggered cadence, inactive bots and
unchanged normal cadence. All four installer anchors occur exactly once in the
pinned GitHub sources. Python installer and inserted async fragment syntax
checked; full modified test module syntax is checked at installation.

Synthetic isolated decision benchmark: 90 calls, seven stranded Hard bots,
one human, all bases on the far edge of an open board, fixed positions, no
physics. Optimized indexed visitation at 74x74: median 3.668 ms, p95 5.370 ms,
max 6.612 ms; at the maximum supported 128x128: median 11.934 ms, p95 20.914 ms,
max 33.216 ms. The latter can exhaust a whole 30Hz tick before physics and
must be treated as a risk for future larger maps; do not expand the map size
before integrated profiling and, if needed, budgeted/incremental search.
Current tropical map max is 74x74. Measurements are container-local, no host
or end-to-end performance guarantee. Staggering, flat visited array and
cached adjacency reduce overhead without adding persistent state.

Full repository Ruff, existing engine regression cases and both extended
ASGI cases have not yet run on CP3. Run scoped Ruff before pushing and full
CI via existing PR370, not a duplicate local task ci. No changes to shared
SDK, task runner, other games, media, approved art, billing or publication.
Preserve branch, merge only origin/main, validate patch anchors before writing;
no merge to main or production activation. Further BOC03 work: measure bot
capture rate/difficulty on real full games and verify browser lifecycle;
BOC04 still uses the approved wooden maritime artwork and pattern reference.
