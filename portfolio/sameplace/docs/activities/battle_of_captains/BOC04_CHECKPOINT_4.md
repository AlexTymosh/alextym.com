# BOC04 checkpoint 4 - ROOM01B navigation and scoped media integration

Base PR370: `4d7d81467a5223d02d70bf28b97a00b1734d9e82` (BOC04 CP3).
CP3 CI run 48204514055: all five jobs succeeded. CP2 run 48203488239
also succeeded. The next integration base is merged PR #389 (ROOM01B),
`7b814c1634bbf8420e99f70ba038f8341d51b87d`, after PR #388. The branch
was reported unmergeable after the new main revision arrived.

## Integration contract

The common Room SDK owns authoritative location navigation, media scope,
explicit departure intent and recovery. Retain every ROOM01B navigation,
preparation-recovery and media acceptance change. Do not replace the new
navigator with a Captains-specific route or move media optimistically. Keep
Oligarch active-seat support, solo realtime preparation, static registration,
realtime attach/start/pause, unanimous rematch and existing test commands.

- Merge `ActivitySpaces.tsx` and `MeetingPanel.tsx` using the reviewed new main
  source plus the existing realtime integration. Keep the new common
  `confirmGameDeparture` and `onLeaveRejected` path; the realtime game menu
  delegates to that same departure operation. Cancelled confirmation returns
  null rather than reporting a failed request. Only the definite 4xx rejection
  policy from ROOM01B restores recovery intent; ambiguous responses do not.
- The common LocationNavigator can read an optional departure context from
  the already-authorized realtime channel. Resolve it on click, using the
  latest room snapshot, exact room/meeting/connection/child/activity/revisions
  and a live snapshot with no error. A verified spectator does not need the
  player warning. Otherwise use the matching tabletop packet or the existing
  conservative policy. Do not add a per-tick room shell subscription.
- Retain the authorized board during local pending operations instead of
  destroying and recreating its media elements. The board wrapper is inert
  while busy/leaving; existing start/ready/watch/pause/attach controls remain
  suppressed. Stale scopes, missing fresh metadata and terminal states still
  remove the board. RealtimeChannel remains the server-bound authority; no
  additional media transport, capture, track ownership or signaling.
- A successful game-menu HTTP departure does not fabricate a destination.
  A local ref prevents duplicate game-menu requests; wait up to four seconds
  for the authoritative location change and clear the timer on unmount.
  The common navigator has its own ROOM01B bounded wait. A complete shared
  cross-entry-point transition coordinator and receipt/idempotency contract
  remain outstanding in ROOM01B; this integration does not claim to solve them.
- Keep both sets of Taskfile checks, including location-navigation, scoped
  media, Oligarch, realtime and the Captains browser fixture. Merge with main
  using reviewed source blobs, not a blanket ours/theirs policy. The installer
  validates exact overlapping paths, preserves unrelated auto-merged changes,
  backs up files before writing and stages only the reviewed integration.
  It will accept a later fetched main if the reviewed source paths are
  unchanged and the merge has no unexpected conflicts. Whitespace checking
  excludes only unchanged incoming blobs, not new local code.

## Verification

Pinned ten Git blobs and checked unique replacement anchors against published
source. The original realtime-party-model.ts was reproduced byte-for-byte
and verified against Git blob `5d3130a7eb093e8e5e773c500843214f5b3cc3a7`.
The patched model compiled under strict TypeScript ES5 with a structural
channel test double. Isolated assertions covered busy-state continuity,
control suppression, stale metadata and scope, live player and spectator
roles, revoked/unavailable state and rematch behavior. The actual repository
regression tests are updated to exercise the real RealtimeChannel, including
scope change and spectator revocation. Python installer syntax checked.
Full merge against the user's checkout, full React typecheck, repository lint,
actual browser navigation/AV checks, and new GitHub CI remain required.
No backend Python repository changes, no new npm dependency or lockfile change.

## Remaining gates

The PixiJS migration remains the next graphical gate; do not combine an
unverified dependency migration with the just-landed shared SDK integration.
The Canvas2D candidate, artwork, and previous HUD are unchanged. Live AV,
three-party RTP transition tests, real browser leave/cancel/reject/rejoin,
60/30 FPS, final sprites, tutorial, and closed pilot remain open. No production
activation or infrastructure change. Continue on PR370; no duplicate full
local task ci.
