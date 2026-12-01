# SP07.5 candidate: real-time presentation and streamlined start

Base: 2960a5ba661f0a4924e251968073b79a9e0a264a (#337). Status: integration candidate, not release acceptance.

## Authority and transport

Room SDK retains durable admission, and the Hub retains live presence. The existing authenticated socket publishes a connection-specific `activity.update` after a committed revision. The packet contains the authorized view, session summary and bounded current-revision public event descriptors. No raw engine state or shared private view is broadcast. The server checks child-room admission, room ACL, entitlement, controller generation, and live proof; the browser checks room, meeting, connection, space, activity and room revision. A failed authorization clears the private projection. A normal game revision retains the last authorized scene with input disabled pending the fresh projection. Reconnection or room fence clears it. The one-second fallback tick remains for maintenance and missed notifications; a process-local event wakes sockets immediately after a commit. No new socket, service, provider, or extra polling loop. Commands remain idempotent HTTP requests, with Firestore authoritative.

## Setup

Accepting a game invitation and entering the space is consent to be eligible for a seat. The organizer selects pool target and dealer on the table; three present participants are selected automatically. Extra participants require explicit roster selection. The atomic create/start transaction validates grants, live connections, module rules, entitlements and active seat locks before persisting state. Multiple tabs for a non-organizer controller fail closed rather than binding a random connection. Existing sessions and legacy HTTP setup remain compatible. Pool targets follow the current engine contract: even values from 2 to 40.

## Presentation

The existing frozen-derived GameTable retains its original local animations. Scene anchors are scoped to the workspace and identify seats, center, hand and score sheet. The reusable event queue deduplicates ordinal values, drops gaps rather than replaying hidden state, cancels old work, respects reduced motion and never controls game authority. A score-sheet pulse demonstrates event registration; other existing animations remain snapshot-difference driven. New command controls use semantic payloads, not JSON editors. Menu settings and self media controls are moved into the workspace. Four palette foundations remain, with corrected header contrast.

## Acceptance and remaining parity

- Three actual browser users: invitations, single start, bidding, defense, discard, tricks, settlement, pause/resume, re-entry, spectator privacy.
- Verify no status/view HTTP calls on ordinary streamed moves; measure action-to-remote-render p50/p95. Target 300/800 ms on warm stable infrastructure, not a guarantee.
- Simulate concurrent action, stale revision, access revocation, duplicate start, missing player, two tabs, reconnect and lost frames. Verify no private projection survives a room fence or departure.
- Compare each original UI feature against the adapter. Remaining gaps include shared replay/overlays, full notebook ledger, exact menu and specialized dialogs, full migration of original motion into the shared queue and comprehensive platform-wide visual redesign. Do not mark SP07.5 accepted on isolated tests alone.
- Full CI, Firestore Emulator and three-client browser acceptance are required. No deployment change is authorized by this candidate.
