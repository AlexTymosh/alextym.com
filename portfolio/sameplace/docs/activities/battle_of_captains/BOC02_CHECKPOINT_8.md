# BOC02 Checkpoint 8 - serialized match owner and internal wire boundary

Base: `55fd17fcd5714fbf58b660df616a9d7d2509b1eb`, PR #370. The unified
catalogue and publication architecture (ADR 0016) remains authoritative.
This change does not publish or register Captains in production.

## Changes

- `MatchOwner` composes the existing start owner, durable lifecycle, HubAccess,
  policy barrier and transactional controller rebind. One bounded owner is to
  be driven by the composition, not by a separate loop for each socket.
- All-human durable proof on activation, revision changes, and proof expiry
  (60 seconds maximum); each connection also needs its own live grant. Saved
  access is checked independently of new-launch publication. Normal ticks,
  input and snapshot generation do not perform provider I/O. Policy mutations
  block simulation and invalidate pending inputs; elapsed authorization time
  is not added to simulation debt. Disconnect grace stays wall-clock based.
- Input envelope: `activity.realtime.input`, `activity_id`, `epoch`, `seq`,
  `payload`; no client-supplied user/seat/connection authority. Maximum
  serialized size 512 bytes. Captains accepts only `heading` (integer 0..15)
  and `boost` (boolean). Existing sequence and rate limits still apply.
- Full snapshots for controllers and public-board observers; a minimal summary
  for public-summary observers. No seed, private account identifiers, grants
  or connection IDs. Snapshot envelope includes tick, phase, role, and for
  controllers seat, generation and ack. Trusted per-connection cursor limits
  normal output to 10 Hz at 30 Hz; a phase transition bypasses the cadence.
  Maximum serialized size 95,000 bytes. `deliverable` rejects a queued packet
  when its grant, scope, phase or tick is no longer current. This is an
  internal boundary, not an implemented socket send guarantee.
- `step()` advances bounded matches and flushes terminal state separately.
  Failed terminal writes retain RAM and retry after 1, 2, 4, 8, then 10 seconds.
  If the host already committed interruption, an exact read-only proof permits
  discarding RAM without replacing an immutable result. No new datastore.
- Fix the previous regression test to expect RoomError from the new host-level
  realtime guard; still assert that the entire transaction rolls back.

## Validation

127 local isolated tests passed: 52 engine tests, 24 runtime tests, 24 lifecycle
 tests and 27 new owner tests. New owner tests use a temporary compatibility
harness for Hub/ActivityHost/storage; the delivered tests import the existing
repository fixtures instead. This harness is not part of the update. The full
repository and real socket/media paths were not exercised locally. Exact Git
blob IDs and full-line anchors were checked against the PR; all five source
transformations compile. The installer checks branch, base, working tree,
source blob, source text, Python syntax and Cyrillic before applying changes.
Ruff and full repository CI remain required. CP7 CI had 2648 passes, 13 skips,
and one failure because an old test expected ActivityError rather than RoomError.

## Remaining acceptance gates

No public registration, frontend integration, ASGI scheduler, or WebSocket
handler is enabled by this checkpoint. The next integration must use the one
existing authenticated socket and shared ActivityRuntime; no per-game ENV flag
or separate catalogue. Bind grants to actual socket identities, implement
idempotent dispatch/receipts and safe cancellation retry, ensure the scheduler
cannot multiply with clients, enforce a single-worker process fence, connect
connection departures and organizer transfer, verify all ACL mutation paths,
and close the authorization-to-actual-send race. Existing hub lock currently
covers bounded engine work/serialization; measure contention with media before
publication. The transport must implement bounded latest-only queues and
control priority. Verify complete terminal authorization and ranking policy
separately. Test real Hub/ActivityHost/Firestore emulator, concurrent games,
WebSocket/AV continuity, restart, and bandwidth on the actual deployment.
