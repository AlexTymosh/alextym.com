# BOC02 checkpoint 2 — durable lifecycle coordination candidate

Base: PR #370, `956eb638f67ad7915f8dce16e6f98ff713ece1d5`.
Single branch `feat/sameplace-battle-of-captains`. Main observed at
`65b1bb738d17d7fe07be04e43d7122f88ae06924` (social/UI changes).
PR #372 (`0c67605f5e8db15f2477b95f3e0fb610def88dc4`) was still open at source
review. No shared ActivityHost, Room Core, registry, transport or existing
runtime files changed. No feature enabled; this is NOT BOC02 acceptance.

## Reviewed integration seams

At pinned main, `activities/host.py` owns `_activate`, `_recover_old_locks`,
`_finish_slot`, `_complete`, and the existing `create`/lifecycle transactions.
`activities/persistence.py` owns the activity/index records and exact human
seat locks (`claim`, `check_lock`, `release`, retirement). `rooms/store.py`
provides the buffered `Store.run` transaction boundary. Do not add a second
seat-lock system, second index, duplicate result collection or additional
per-tick Store call. Existing tabletop policy and saved formats are unchanged.
See [SDK proposal](REALTIME_ACTIVITY_SDK.md).

## Added implementation

- `activities/realtime/lifecycle.py`: internal typed durable port and
  serialized lifecycle coordinator; reserve bounded RAM before attempting
  start, keep exactly the same prepared session across uncertain commit,
  activate only after confirmation, reset tick credit after storage latency.
  Pending start counts against admission and can be removed only after the
  durable port confirms absence or interrupts the exact marker.
- `mark_started` and `mark_terminal`: transaction-only helpers stage a
  versioned `realtime_marker` in the existing activity record. Fence is the
  exact activity/room/meeting/process/runtime epoch/start request ID. Check
  active/unfinished index and phase. No durable physics or per-tick revisions.
  Terminal marker includes phase and SHA-256 of canonical result JSON, not
  a duplicate result payload. Exact duplicate completion skips the transition
  callback. Contradictory markers fail closed. Result JSON is bounded at
  8192 encoded bytes and rejects NaN/infinity/non-object payloads.
- `recover_interrupted`: for an exact old-process marker, stage interruption
  without recreating simulation; preserve valid already-committed terminal
  marker. The future host must prove current process ownership and verify the
  actual result document/lock state; marker checks are not authorization.
- `tests/test_realtime_lifecycle.py`: 24 additional tests, real Captains
  domain and copy-on-write transactional fake with failure-before-commit and
  lost-response-after-commit injection. No provider credentials or I/O.

## Decisions for review before integration

The `DurableLifecycle` port returns only after committed transaction or exact
receipt recovery. Calls must remain outside retryable callback side effects.
Preparation is invisible to clients, even after a commit response is lost.
A fresh monotonic timestamp is required for `activate_after_commit`.
Cancellation needs an atomic absence/terminal proof, not an age-based delete.
The pending and active coordinator is bounded, default one runtime, one per
room. When wiring, choose one authoritative registry (do not operate both
RuntimePool and this coordinator independently).

`interrupted` is a realtime internal terminal status. Candidate public record
uses existing `abandoned` lifecycle plus explicit marker phase, no winner or
ranking. This is a proposed compatibility mapping, not a released DTO change.
Successful completion freezes canonical result before retry; digest is used
for identity, not proof of authorization. Host must additionally verify the
existing result document, module schema, config/roster, current process/room
scope, exact locked controllers and result schema/node limits within its
transaction. `_finish_slot` needs realtime-aware handling of reserved paused
slots; do not reuse tabletop pause release behavior blindly. On restart,
never release another activity's lock or regenerate a lost match from seed.
No autonomous retry/scheduler is installed; explicit retries and cancellation
must be bounded in the future host. An unresolved entry stays bounded and
blocks admission until resolved or recovered. Pump never invokes the durable
port; terminal I/O is explicit via `flush_terminal`. `session()` exposes
trusted internal objects, not client views. Never publish a completed result
from `Session.snapshot()` before committed terminal receipt. Domain/host
exceptions must be isolated and terminalized, not silently ignored.

## Evidence and limitations

Python 3.13.5 / pytest, isolated sources from previous delivered packages:
100 passed in 6.26s (52 domain/motion + 24 runtime + 24 lifecycle). This is not
an exact full checkout or a Firestore Emulator/real ActivityHost integration
run. In particular the transactional fake models record/index changes and
idempotent callbacks, not actual seat locks, ranking writes, ACL revocation,
Firestore transaction semantics or network concurrency. Ruff unavailable in
authoring container; run scoped lint/format in checkout, then full GitHub CI
on exact new head. No additional dependencies, provider, flags or billing.

## Next checkpoint (blocking before BOC02 acceptance)

Synchronize approved main changes, including #372 if merged; review actual
ActivityHost, realtime hub, child scope and every revocation path. Implement
concrete durable port in existing Store transaction, bind exact human locks
and virtual bot roster, confirmed start/finish/cancel and restart cleanup.
Verify uncertain commit with existing MemoryStore and Firestore Emulator,
exact receipt, no duplicate ranking, lock release, paused reservation,
concurrency and restart without effect on Preferans/Domino. Add host-owned
live authorization, scheduler and bounded transport negotiation; no new socket
or per-input Store. No pilot until all security and compatibility gates pass.
