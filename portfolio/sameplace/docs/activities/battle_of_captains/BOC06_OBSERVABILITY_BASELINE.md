# BOC06 — instrumentation and private pilot gates

Base: PR #370, `2ffdfa20a406ce53c10891552e087d71971cd1b3`, tested Git tree
`3dd3e12ae078c7c47cd588f1398d3b618dae5576`. Local A–D component acceptance
on 2026-12-09: 25/25 stages passed, 2/6/8 clients. Full-room application,
real WAN/AV, art sign-off, production resource and soak evidence remain open.

## Instrumentation

Use the existing token-protected metrics endpoint, SamePlace storage telemetry
payload and provisioned Grafana directory. No new endpoint, provider,
dependency, remote data sink, Firestore access, client protocol or game rule. The separate pilot admission change below reuses
the existing platform-admin room-grant policy. The `sameplace_realtime_*` families are process-local shared
realtime SDK metrics (currently Captains), not per-room or per-game attribution.
Only constant allowlisted operation/outcome labels; never activity IDs, room
slugs, participant IDs, payload contents or media data. Counters reset on
process restart. Histograms use seconds, including the +Inf bucket.

- Engine advance p95/p99: actual time spent inside `engine.advance`, including
  exceptions; excludes terminal checks, authorization, storage and transport.
- Scheduler executed/dropped tick counters and reported/loop failures. Dropped
  debt is not paused time or clock debt discarded at an authorization barrier.
- Worker lock wait/hold histograms, sampled pending waiter gauge. Waiters
  cancelled before acquisition do not enter the wait histogram; held time
  includes cancellation cleanup. No new queue or change to serialization.
- Snapshot outcomes: busy send lock, failed final fence, ASGI send timeout,
  error, cancellation or completed send. A failed fence can include a busy
  worker; this is not necessarily revocation. Bytes count only completed ASGI
  sends, uncompressed UTF-8 payload, not actual wire or AV traffic. A successful
  ASGI send is not proof of receipt or presentation. Existing no-retry and
  bounded-age rules are unchanged.
- Active matches/reservations at last completed scheduler step, not exact
  lifecycle events; reservations include active and unresolved entries.
- Existing Firestore per-operation metrics are displayed alongside; game
  attribution is partial and provider metrics/billing are authoritative.

Grafana: `sameplace-realtime.json`. All measurements are aggregated, with no
new alerts or public endpoint. Confirm scrape and panel population on matched
backend before pilot. For room-only baseline use the existing SamePlace and
process CPU/RAM dashboards; realtime series should remain idle. Compare the
same roster, media settings, duration and network in room vs game, one match
at a time. Record browser FPS/frame times, input-to-ack and input-to-visible
latency, WebRTC RTT/loss/bitrate, Render CPU/RAM and actual Firestore operations
separately. Do not infer these from server advance or ASGI send durations.

## Proposed gates (not measured or approved yet)

30 Hz simulation means 33.33 ms nominal tick period. Investigate p95 engine
advance above 15 ms or p99 above 25 ms, repeated dropped ticks, growing
waiters, sustained scheduler errors, slow/failing sends or increasing RSS.
A short room-only vs game baseline and a staged 2/4/6/8-player pilot should
record percentiles and load; adjust thresholds to actual free-tier headroom
before expanding. Existing daily Firestore guard stays in force; do not
increase quotas or capacity. No speculative simulation/network optimisation
before a baseline. In particular the eight-client local loopback takes much
longer than six; real WAN evidence and separate per-client CPU are needed.

## Restricted room pilot

Captains now opts into the existing `requires_room_grant_for_new` policy,
identical to the Oligarch restricted preview. Publication plus room opt-in alone
is insufficient; a platform administrator must grant the specific room.
This is a free preview, not a paid licence. No new ACL, provider or environment
variable. The existing policy deliberately gates new launches, not access to
saved free sessions: removing the grant is not an emergency termination of
an active match. Review existing grants and overrides before deploying.
Tests extend the existing shared policy matrix and real Captains catalogue/ASGI
admission: publication and opt-in without a grant fail, ordinary room members
cannot grant, an admin grant enables launch, removal blocks new starts.
The existing multiplayer fixture explicitly grants its synthetic room.

## Superseded early-merge recommendation (historical only)

The Owner has explicitly retained the original release order. The early-merge
proposal below is not authorized. Complete BOC06 and mandatory BOC07
pre-merge acceptance, including art sign-off and required long-session evidence
in a safe matched test environment, before the final merge. A missing test
environment is a blocker, not a reason for an automatic early production merge.
After approval and merge, verify paired deployments and perform restricted
production smoke testing. No production publication without separate approval.
See `BOC06_LOCAL_PROFILE.md` for the first measured local baseline.

1. Push instrumentation to the existing PR, exact-head CI, review final diff
   and reconcile newest main. Review existing publishing overrides before any
   main merge; ensure default coming_soon/room_opt_in and no preexisting
   enabled override. Review full-room launch/admission and emergency stop.
2. BOC06 baseline and BOC07 pre-merge safety gate: local matched full-room
   app or isolated matched deployment where feasible, legitimate test users,
   bounded capacity, verify recovery/authorization and telemetry. Complete
   mandatory pre-merge evidence or document explicitly approved deferrals.
   No automatic merge, public release or enablement by this package.
3. With Owner approval, merge PR #370 to main while module disabled for
   general availability. Verify matched backend/frontend deployments and
   health; publish free/room_opt_in and grant only the selected private room via existing
   platform admin controls; opt in there. Check denial in another room.
4. Live private pilot: short 2/4/6/8-person tests, camera/mic, real room/local
   radio/chat and re-entry; collect metrics before and during repeated games;
   art sign-off; 6 people with video for 4–5h, separately 8 plus observers
   within verified capacity. Test weak network and recovery, check actual
   provider budget. On serious issue stop new starts, drain/interrupt as
   documented, disable availability, revert if necessary. Keep legacy games.
5. Only after evidence and approval, expand publication if desired. Public
   ranking and global availability remain off until separately approved.

This package adds first-stage server telemetry and restricted preview admission, not a measured performance
baseline, final release, browser FPS certification or a completed BOC06.
