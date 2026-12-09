# BOC06 — ROOM01F recovery compatibility

Feature parent: `23282985b413e506ee914ac6ce27990353eeb191`.
Incoming SDK: PR #393, ROOM01F, `5181d86eb5dce21915766ebed771bc7ad43ee054`.
Common ancestor: `0210c28908730ef5634b84a8ee4907e25191f49d`.

ROOM01F changes the common frontend recovery/deferred-exit contract. It
requires an authoritative location membership, uses TransitionProof for
recovery, preserves a request ID within the same source, and aborts when
membership changes or another location/invitation takes priority. A pending
exit may be retried only for the original meeting and membership. A room
recovery authorizes location membership, not a realtime controller. The
existing Captains reconnect generation/epoch checks and explicit departure
context still apply; no independent recovery, socket or media provider.

The two overlapping files are MeetingPanel and Taskfile. Preserve all ROOM01F
changes and the feature's realtime channel imports, state, socket callback,
LocationNavigator departure resolver, workspace channel/audio props, six
Captains contract tests and renderer browser test. Include the new combined
ROOM01F/Captains regression in the existing contract task. All other clean
incoming changes are merged by Git. Only reviewed three-way conflict blobs
are eligible for explicit resolution. Unreviewed conflicts stop.

## Required local evidence

- Existing recovery-scope, activity-reentry, transition-proof,
  preferans-lifecycle, room-media-scope, location-navigation, local-chat,
  location-radio, realtime-channel, realtime-party and Captains ROOM01E/01F
  contract tests and frontend typecheck.
- New combined tests use the actual TypeScript recovery controller, location
  proof parser and realtime channel. HTTP success alone never grants steering;
  a server-confirmed joined scope and fresh authorized player snapshot are
  required. Verify same-proof retries, cancellation on membership change,
  private-location precedence, old-channel disposal, no game restart and
  membership-bound deferred leave. These are model-level tests, not a real
  MeetingPanel browser recovery or real WAN test.
- Existing backend ASGI reconnect, explicit departures, delivery boundary
  and multi-roster integration. CI on the integrated tree is required.

The BOC06 local ASGI baseline runner was committed before this SDK merge.
Do not infer measured CPU, ack, memory or throughput from the commit or CI.
Obtain both local JSON reports (`captains-profile-6.json` and
`captains-profile-8.json`) and check provenance/coverage before optimization.
ROOM01F is frontend-only; no intentional change to the measured server path.
Still retain its exact-tree provenance and repeat the relevant baseline on
any subsequent server changes. Frontend frame/RTP measurement and full-room
physical AV/real network remain open, as do art and long soak acceptance.

No early main merge. Finish mandatory BOC06/07 and all pre-release gates,
then obtain Owner approval for one final PR merge. Do not enable production.
