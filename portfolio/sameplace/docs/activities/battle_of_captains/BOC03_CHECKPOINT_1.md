# BOC03 checkpoint 1 - multiplayer roster and rematch acceptance

Base: PR370 `3ea0f99c604ebdd21e82d9caaa281c3ee3d9e5e9`; current main
`b76a6d963cff26c1e14dc03ddc29aa1ff405d1cd` (PR386 Domino polish). CP20 was
published with all five intended paths. Backend CI run 48133779319, job
147716669045: Ruff passed, 2822 passed, 13 skipped, one warning. Project,
Docker and RAG passed; frontend was still running during preparation. This
is a BOC03 candidate, not a claim that all BOC02 gates are accepted.

## Gap identified in the existing result route

`ActivityHost.result_view` already checks the saved activity, membership,
entitlement, history scope and viewer category. It only returns nonempty
result content when the module implements `project_result`. Captains saves a
real `game.result` but did not implement that port. The new implementation
uses the existing method without changing the shared host, access policy,
wire schema or durable storage. It validates the public result and each
boat row, rejects unknown/private fields and invalid counters, and returns
a detached copy. Statistics include area, peak, largest capture, deaths,
kills, winners, category and elapsed ticks. No names, tokens, UIDs, seed or
map in the result. No room/global ranking writes (ranking remains deferred).
No additional reads are required by the projector. No UI design change.

## Acceptance scenarios

Extend the existing real production-registry ASGI and MemoryStore coverage
with a separate two-round scenario, parametrized for six humans plus two
bots and eight humans without bots, with one additional observer in both
cases. Synthetic room capacity is seven or nine, within the existing ten
person policy ceiling. A real HTTP invitation and lobby are used, not
forged controller bindings. Verify explicit consent, ready on each round,
eight boats, all human socket acknowledgments, late observer access,
observer steering denial, exact completed result through the existing HTTP
result route, all human locks released, no observer lock or rank, same room
ID on restart, new activity ID/epoch, stale epoch input rejection, and
immutability of the first result after the second. The scenario uses a
threading Event to request the real domain deadline check after steering
and observation; it does not wait 120 seconds or alter production timing.
This tests completion plumbing, not match balance or real-time endurance.

Nine separate result projection pytest cases use actual engine output and
malformed result variants; two new ASGI parametrizations exercise two rounds
each. Existing CP20 tests remain unchanged. The test files are discovered by
the existing backend pytest testpaths; no Taskfile edit. The earlier
one-human-plus-bot and two-human launch, handoff, disconnect/reconnect, slow
consumer, authorization and provider-free tick tests remain mandatory.

## Evidence and limitations

Both exact module.py anchors were checked against blob
`2524c3100c4db7a8ea0d960ea3fdb2b26f4a962c`. All four payload paths are new
at the pinned head. Installer syntax, Python syntax and ZIP integrity are
checked. An isolated synthetic result-projection harness validates the new
pure projection without importing the full repository. The new full ASGI
scenarios and engine-derived pytest cases have not been executed in the
actual repository here, and Ruff is unavailable in the authoring environment.
Use scoped Ruff and full GitHub CI; do not count the new tests as passed
before execution. Media is deliberately disabled in the ASGI test. No real
browser, RTC, provider, TURN, rendering or performance acceptance claim.

## Scope and release

One branch and PR370, normal clean merge from origin/main; stop for actual
conflict or incompatible patch. No change to shared SDK, Domino, Oligarch,
Preferans, registry, Taskfile, dependency, catalogue defaults, billing or
approved maritime art. The existing result button may now obtain valid
content; final results presentation, room-local ranking and history UX remain
BOC05. Further BOC03 work includes browser lifecycle/rematch, actual network
fault injection, bot difficulty balance and soak preparation. No public
activation or merge to main.
