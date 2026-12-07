# BOC02 Checkpoint 9 — shared seat retirement

Consumer baseline: `9fa3ea953217d2b995c56d1d0323c62fa0a10f9b` (CP8, green CI).
Shared baseline: `cecdeed3cfe4a80566759dbf04c958567f5b012e` (PR #375, green CI).
Merge reviewed main into the product branch first. The installer checks both
ancestors and exact existing Git blobs; it does not rewrite ActivityHost or the
new shared controller_handoff policy. No second PR and no publication.

## Decisions

Follow ADR 0018 and ADR 0016. Same-account reconnect is not human replacement.
Captains keeps replace_controller disabled; no automatic substitute or bot
conversion, no revival of retired seats, no new occupancy history scheme.
Physical elimination and DNF are distinct. The engine reports permanent human
elimination through an optional pure hook; eliminated territory is preserved.
Respawning humans and virtual bot seats are not retired human controllers.
Retirement stops steering immediately; historical seat identity stays intact.
Use the existing `p.retire_seats` transaction for releasing only exact current
locks, preserving the administrative organizer exception. Once retired, a
non-organizer may observe only under the existing saved-session admission and
spectator policy. No new grants or direct Firebase access. Room policy, member
and entitlement checks on remaining controllers still apply. Ordinary ticks
perform no retirement transaction when the local and committed sets match.

The owner synchronizes the monotone set after pump, before further authorized
consumption, and before completed-result flush. Provider calls are outside
Hub.lock. Same-tick snapshots are invalidated by retirement; the eventual
transport must retain `last_retired` as part of its trusted snapshot cursor.
On active commit failure interrupt conservatively. On completed flush failure
retry through existing bounded terminal retries. An already finalized record
must still pass existing terminal verification, never overwrite a result.

## Validation and limitations

The archive contains four kernel tests and eight real SDK fixture scenarios.
Execute repository CI after merging main. No full repository checkout or
Firestore emulator was available in the packaging environment. This checkpoint
is not a public transport or hosted acceptance. Retired organizer role transfer,
visibility when spectator_mode is social_only, explicit departure while paused,
all-human disconnection policy, scheduler integration, network send fencing and
runtime registration remain gated by end-to-end acceptance. No changes to the
shared handoff policy, other modules, the registry, or deployment configuration.
