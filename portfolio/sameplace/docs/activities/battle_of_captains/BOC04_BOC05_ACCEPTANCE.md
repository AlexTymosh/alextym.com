# BOC04–BOC05 — combined acceptance and ROOM01E integration

Feature parent: `2e5b2e79b8329444524bd2db6996f80046f398c1` (CP13).
Incoming SDK: PR #392 / ROOM01E, `0210c28908730ef5634b84a8ee4907e25191f49d`.
Do not start another feature PR or enable production. Cosmetic iterations are
paused in favor of acceptance and measured regressions.

## Merge contract

Retain the incoming transition-proof, bounded receipt ledger, recheck after
provider transaction, telemetry and dashboard. Preserve Captains' solo invite,
realtime reconnect retention and retirement, explicit departure hook, optional
audio preferences, realtime departure context, result module reference and
RealtimeBoard. Keep the generated realtime envelopes alongside TransitionProof.
Preserve membership-keyed navigator retry and snapshot-confirmed departure.
Do not add an independent socket, media provider, room directory or radio.
No new dependencies, services, Firestore records or writes per tick.

The installer checks the 21 reviewed source blobs at the known three revisions.
It merges current fetched main normally; only the actual conflicts at these
known three-stage hashes are resolved by the explicit reviewed deltas. Unrelated
clean changes are preserved. Unexpected actual conflicts stop for review.
One merge commit on the existing branch, no automatic push/merge to main.

## Evidence ladder (do not conflate these levels)

| Level | Scope | Required evidence |
| --- | --- | --- |
| A | Contract and code | Ruff, frontend typecheck, new 4 joint contract tests, existing transition/chat/radio/media/channel/model tests, GitHub CI |
| B | Actual HTTP and ASGI | Existing two-round scenarios with 6 humans + 2 bots and 8 humans + observer, now guarded invite/admission, replay, conflicting payload, stale transition, guarded terminal leave; existing result, ack, reconnect, lock and chat assertions |
| C | Actual browser rendering | Existing Canvas/Pixi browser regression with real npm dependency, keyboard and mouse, authorization, context loss, resource lifecycle |
| D | Local React and loopback media | New disposable Next app, actual CaptainsBoard, tutorial, result, MeshProvider, RemoteAudio, RadioOutput, WebGL; 2, 6, 8 simulated clients using real local WebRTC/virtual devices |
| E | Full room application | Real matched backend/frontend, private room with legitimate test identities, Room SDK transitions, invitation, launch policy, physical AV, local chat/radio and rematch |
| F | Art and performance | Owner acceptance against `reference/approved-concept.webp`; BOC06 measurements; BOC07 real 4–5h repeated-match pilot |

A–D are run by the local runner (not full task ci). B uses MemoryStore and ASGI,
not real Firestore, network or AV; it retains the pre-existing accelerated
server deadline. D is independent of B: it does not claim end-to-end RTP with
the actual backend or full MeetingPanel. E/F remain open; no production switch.

## Local browser scenarios

`node portfolio/sameplace/tests/browser/captains/run.mjs --players 2,6,8`

The runner builds one disposable Next application bound to 127.0.0.1, copies
only the SamePlace source and existing engine fixture, reuses the locked host
node_modules, strips inherited environment except basic OS variables, and uses
no site credentials. The Next fixture build skips its own typecheck, so the
repository typecheck is a separate mandatory step. Non-loopback page network
requests are rejected. No STUN/TURN or external station. Fake camera and mic
are Chromium devices; RTP transports, media elements, WebGL, React components
and scope-pruning logic are real. Authorized game frames and signaling routing
are synthetic. The fixture adapts bot flags to exercise the specified number of
humans; it is not a new game simulator or a bot balance benchmark.

For each size, fail on missing real Pixi surface, peer tracks or voice playback;
check all four video layouts with advancing requestVideoFrameCallback media
time, retain eight score rows, camera-off profile fallback and restoration,
visible map at 1366x768 and 1920x1080, steering/pause, rematch preserving actual
track identities and the radio source, spectator input rejection, scope exit
removing old peers, source change and rejoin, result table with server winner,
complete local tutorial without input, and release of tracks and DOM. A real
local demo WAV tests RadioOutput, not external radio reception. No physical
speaker audibility or final FPS claim. Browser screenshots contain only
synthetic data. Report stages are saved as they complete to
`.tmp/sameplace-captains-acceptance/`; the checkout runner records the staged
Git tree and every command's outcome. If a stage fails, preserve the report
and console and do not commit. Re-run only after review; do not reapply the
installer during an active merge.

## Owner sign-off and blockers

- Visual review: compare actual desktop screenshots with approved concept;
  current procedural art is not automatically approved. Full water map visible,
  all eight identities and nets distinguishable; no clipped video controls.
- In a private matched deployment or local emulator, confirm full room journey
  and valid/invalid transition proofs, source membership change on leave/rejoin,
  audio/video first packet and advancing frames, no old media/chat leakage,
  camera fallback, observer, two rematches, interrupted connection and recovery.
- BOC06: measured room-only vs game CPU/RAM, frame time, input ack, snapshot
  throughput, RTP RTT/loss/bitrate, Firestore budget and transition telemetry.
- BOC07: staged 2/4/6/8 participants then 6 users for 4–5 hours and separate
  8-user/observer acceptance. No additional paid service. Global rankings stay
  disabled unless separately approved; saved result and categories are shown.

Package environment: four new pure-model regressions passed with strict ES5
compilation of six verified runtime files (only necessary type-only declaration
subsets supplied in isolation). Runner/fixture syntax checked. Full checkout,
real browser build, ASGI extensions and the actual local RTP scenario have not
run in this environment: GitHub is accessible through its connector but direct
clone and npm dependencies are unavailable. Do not mark BOC04 or BOC05 done
until the remaining acceptance evidence exists.

## Desktop layout recovery after the first A–D run

The 2026-12-09 reports on staged tree `ad1220e05b7234fdbe9a01ced9c414e87a322600`
show all prior targeted checkout steps passed. The isolated production build,
two-client boot and all four real virtual-device video/RTP modes passed. The
1920x1080 screenshot was saved; the subsequent 1366x768 visibility assertion
failed before the remaining scenarios or 6/8-client runs. Do not reapply ROOM01E
or drop the failing assertion. Preserve the in-progress merge.

The external-HUD renderer now caps height by the measured canvas top, available
desktop viewport, constrained activity workspace and actual help-row height.
The bound is 160–720 CSS px; below the supported desktop budget, a scrollable
minimum is preferred to making the game unusably small. Narrow viewport sizing
remains unchanged. The map aspect, simulation, renderer backing-store cap,
input coordinates and AV authority are unchanged. No new frame loop, resize
listener, dependency or backend mutation. The existing paint loop remeasures
only after a changed cap and uses the resulting rectangle for Canvas, Pixi and
avatar positioning. New browser regressions exercise growing/shrinking headers
inside a constrained workspace. The loopback runner checks both header sizes at
both desktop resolutions for each client count, measures the actual input/Pixi
alignment, keeps strict visibility checks and captures failure geometry/screens.

The recovery is a layout candidate, not full room or visual acceptance. The
screenshot also exposes unused side space around the square map and small
vessels; changing arena shape, art scale or HUD composition is separate from
this correctness fix and must not distort the simulation. Re-run A–D on the
actual checkout, then E/F remain open. Do not enable production.
