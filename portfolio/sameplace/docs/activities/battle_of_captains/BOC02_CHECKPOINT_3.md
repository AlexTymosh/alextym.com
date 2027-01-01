# BOC02 — checkpoint 3: durable ActivityHost transaction port

Status: internal integration candidate, not an enabled game or completed BOC02.
Pinned feature head `58cc1231ced329ddb0440c12c61eff6a7b2715d3` contains main
`1080fae5b2d7ce433b085c3b100432ce3f87499e` (Firestore observability PR #372).
Continue on `feat/sameplace-battle-of-captains`, existing PR #370. No new PR.

## Implemented

- `activities/realtime/host_lifecycle.py` implements the existing DurableLifecycle
  port on the existing `ActivityHost.store.run` boundary. No additional document
  collection, persistent physics, worker, provider, polling or transport.
- `StartPlan` fingerprints the authorized ready record (including room/activity,
  process/meeting, module/version, config, seats/generations/connections, organizer,
  eligibility and spectator policy). The future host owner must create the RAM
  session from exactly that record before calling the port. A stale plan rejects
  start rather than running with changed rules or participants.
- A fresh injected server-captured MeetingProof is mandatory on every begin
  attempt. The transaction checks the durable global process fence, parent room
  authority, organizer, module availability, all human entitlements, readiness,
  exact child binding and grants, active slot and existing seat locks. Only a
  reviewed module with `kind=realtime` and explicit `supports_realtime_lifecycle`
  can use it. No takeover of old locks; explicit recovery must happen first.
- Start stages the existing lifecycle marker and claims human locks atomically.
  A retry confirms the exact marker, original ready fingerprint and existing
  locks without an additional mutation. Runtime activation still follows
  confirmed commit through LifecycleCoordinator; no RAM mutation inside a
  retryable storage callback. Start request identity is the marker request ID;
  wire receipt/dispatcher integration is not implemented in this checkpoint.
- Finish uses existing `_complete` / `_finish_slot`, result and activity records,
  room index and exact locks. Exact replay verifies the actual persisted result
  as well as the marker. Cancel before commit leaves the lobby intact; cancel
  after commit interrupts it. Old-process recovery never recreates physics,
  preserves completed results, releases only exact locks and refuses inconsistent
  records. Completed and interrupted replays do not rewrite results or indexes.
- No rating writes for this checkpoint: module rankings capability is rejected
  until room-only ranking policy is implemented (the existing host ranking
  helper also writes global rows). No new media, catalogue or game flag changes.

## Scope limits and remaining gates

This port imports existing persistence and uses actual ActivityHost methods, but
there is intentionally no production caller yet. It is not a second host or a
public route. No changes to `host.py`, `store.py`, registry, generated contracts,
Domino, Oligarch, Preferans or PR #372 files. There is no production registration
for Captains. Do not register a realtime module in the tabletop lifecycle until
its host dispatch, runtime owner and live authorization fences are implemented.

The proof is fresh at begin, but the live fence still needs a post-commit check
before activation and immediately before each input/projection. A durable
membership or entitlement read is not a permanent in-memory authorization.
Runtime pause remains RAM-only; the durable marker stays `running` and retains
locks. The bridge rejects a tabletop-style durable paused record. Lifecycle
port calls assume one trusted serialized owner; no new background jobs.

Next checkpoint must wire actual host dispatch (including room-policy changes,
meeting interruption, old lock recovery and reliable receipts), opt-in module
registration, virtual slots without fake UIDs, and current connection/generation
revocation. Then integrate bounded snapshot/input frames into the one existing
socket and test the real transport. Extend the bounded game metrics allowlist
and lifecycle attribution in the observability phase, without tick transactions.
Do not claim production safety, Firestore emulator acceptance, or no added
provider reads from the complete application before measurement.

## Verification

- Reconstructed isolated previous packages BOC01/BOC02 CP1/CP2: 100 tests passed.
- New source and tests compile. 20 new transaction scenarios passed on a temporary
  compatibility harness using test doubles for ActivityHost, registry and store.
  The harness is not included in the patch and is not real host acceptance.
- Delivered `tests/test_realtime_host_lifecycle.py` imports the repository's actual
  `World`, `FixtureModule`, ActivityHost, MemoryStore, persistence and child rooms.
  The 20 cases cover exact start/finish replay, stale revision/config, wrong scope,
  organizer, lost presence, entitlement/grant revocation, epoch, lock contention,
  rollback, uncertain commit, cancel, old process recovery, and corrupt result.
  Actual execution of these cases in the complete checkout remains pending GitHub
  CI; the source was inspected via GitHub, but full checkout is unavailable here.
- Ruff is unavailable in the authoring container. Run scoped Ruff on the two new
  Python files before commit; GitHub checks remain the full repository gate.
  No local full task ci required per Owner workflow. No live Firebase credentials
  or deployment changes. BOC02 is not complete.
