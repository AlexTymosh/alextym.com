# BOC02 checkpoint 1 — isolated realtime runtime kernel

Base: PR #370, branch `feat/sameplace-battle-of-captains`, head
`9ce8117b7948a3be5a95bddc53d402844a434c61`. This is a candidate, not BOC02
completion. BOC01 checkpoint 2 was pushed to the correct branch. At preparation,
its Backend/Project/RAG/Docker jobs passed; frontend was still running.
The Domino observability PR #372 is separate; its updated CI passed, but it is
not merged into this branch. No existing source or configuration is replaced.

## Scope

- `activities/realtime/runtime.py`: generic typed engine port, single-owner RAM
  session, monotonic rational tick accumulator, bounded catch-up, latest-wins
  input and merged one-shot boost edge via the engine port, per-controller
  token bucket, sequence and connection/generation/epoch checks, grace,
  pause, retirement, terminal stop, detached domain result and bounded pool.
- `games/battle_of_captains_activity/runtime_adapter.py`: first internal adapter,
  accepts only human bindings matching the actual domain roster; bots remain
  domain-owned, not fake authenticated users. Game engine remains independent
  of SDK. No import or registration into the production composition.
- `tests/test_realtime_runtime.py`: 24 new pytest cases with real Captains domain
  and injected time; no Firebase, network, wall-clock sleeps or provider calls.

## Provisional kernel decisions

30 Hz uses integer nanoseconds multiplied by Hz, retaining fractional credit,
not an accumulated rounded 33 ms duration. Default maximum catch-up is 5 ticks
per pump. Excess whole tick debt is dropped and counted; game time therefore
slows relative to wall time during overload, while real-time grace keeps running.
Do not present this as a wall-clock deadline guarantee. BOC02/06 must choose a
bounded overload/interruption policy and drive the pump on a measured scheduler.
A host should pump at a control-event boundary before changing phase; the kernel
itself has no autonomous scheduler. Expirations are checked before a pump or
control call, not replayed across missed tick intervals. Deadline is exclusive:
rebind at 30 seconds expires the old seat. Repeated disconnect does not extend
it. Pending input is discarded on disconnect/pause/rebind; domain retains the
last applied heading. A generation increase permits a host-authorized rebind;
old sequences cannot become new input. Latest valid input replaces previous
heading but retains an accepted boost edge until the next simulation tick.
Acknowledgment denotes the highest sequence consumed by the simulation, not
receipt of every intermediate command. No queue per frame. Default rate 30/s,
capacity one second of tokens; budget survives reconnect. Pause blocks input,
freezes simulation/boost/respawn, retains runtime allocation, and drops pending
input. Real disconnect grace runs during pause. If every human is retired and
the engine has not produced a terminal result, stop as interrupted (provisional
policy to prevent bot-only orphan runtime). Completed results cannot be
interrupted. Engine exception during mutation stops the runtime rather than
retrying a potentially partially mutated state. No durable result on interruption.

The pool defaults to one admitted runtime; maximum configurable 16 is an
engineering bound, not a supported production concurrency promise. Completed
or interrupted sessions remain allocated until the trusted host removes them;
no automatic eviction or durable identity reuse prevention at this layer.

## Authority boundary / NOT implemented

This kernel is intentionally an internal API. Binding values are not credentials;
comparisons here cannot prove membership, entitlement, same-human identity or
permission to pause. Do not call it directly with browser-supplied bindings.
Host-owned state, scope and authorization must be established before each
call and synchronously invalidated on ACL/entitlement/child/controller changes.
No public routes, wire DTOs, registration, WebSocket frames, durable start or
finish markers, room/seat locks, organizer transfer, actual scheduler or
snapshot fanout. `snapshot()` is an internal domain projection, not an authorized
viewer response; adapter currently emits a full map and no snapshot rate/byte
contract. The kernel relies on a single serialized owner; it is not thread-safe.
No production use until these seams and their regression/security tests exist.
No Firestore operations are introduced by the kernel; this is not a measured
end-to-end Firestore zero-operation guarantee for future integrated runtime.
No extra provider, socket, dependency, paid resource or flag change.

## Evidence

Python 3.13.5, isolated source from previous package (game.py/maps.py compared
against pinned remote with whitespace/trailing comma normalization; other
modules from previous package, not an exact full checkout). Domain + motion +
runtime tests: `76 passed in 7.01s` (52 previous + 24 new). Synthetic eight-slot
benchmark, one human and seven bots, seeded tropical(8), 3600 unpaced pumps with
injected 30 Hz time: 3600 ticks, 0 dropped; measured `pump` median 0.531 ms,
p95 6.155 ms, max 18.795 ms, zero >33.333 ms. No network, render, serialization,
AV, provider or concurrent-room work; not Render evidence. Ruff not installed
in authoring environment. Run scoped Ruff and exact-head GitHub CI. Full local
`task ci` not requested. Existing domain numerical limitations in BOC01
checkpoint 2 remain; balance and visual/hull precision require later tests.

## Next checkpoint

Review shared ActivityHost, Room SDK, revocation and transport from updated
main before modifying existing files. Implement durable start/finish and
interruption/locks, explicit virtual seat roster, host authorization fence and
scheduler with bounded error handling; then negotiate versioned frames, scoped
projection, byte limits and latest-wins send queues. Keep tabletop lifecycle and
wire contracts unchanged. Check #372 merge and take approved main changes only.
No separate PR; keep #370 open. Do not mark BOC02 complete until integration,
security, compatibility and counted-store tests pass.
