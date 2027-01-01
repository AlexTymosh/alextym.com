# BOC02 checkpoint 6: controller reconnect and ADR 0016 alignment

Pinned PR #370 head `3b8fcf925f1b4d17650c9dbfbc327ec73f198a0a` includes main
`6e05acd4a9ab4b35a0e148e5446c033426681528` (merged PR #374). Continue in
`feat/sameplace-battle-of-captains`, same PR. No production publication.

## Unified module architecture

Reviewed [ADR 0016](../../adr/0016-unified-activity-registration.md),
[Module development guide](../../MODULE_DEVELOPMENT_GUIDE.md),
`activities/module_catalog.py`, `activities/availability.py`,
`games/registration.py`, `client-adapters.tsx` and cross-layer registry tests.
The three active design documents are amended; the historical original v0.1
and earlier checkpoint records are not rewritten. PR #374 already provides the
one catalogue, publication/room/licence decision, static renderer adapters,
version validation, generated catalogue contracts and installed-game labels.
No second registry, per-game environment variable, extra media or room system.

- Current Captains registration remains test-only, intentionally absent from
  production declarations. `ModuleSpec.implemented` makes a module eligible
  for administrator publication. Do not add a production factory or fake
  frontend surface before actual realtime host/transport acceptance. Do not
  introduce a placeholder catalogue entry merely to advertise development.
- Once ready, add a single module declaration and trusted local factory, a
  real static client adapter (`captains_classic`, matching exact version),
  localized keys, generated contracts if needed, and cross-layer regression
  checks. Defaults: `coming_soon`, `room_opt_in`, free. Existing persisted
  overrides take precedence and must be reviewed before deployment.
- Existing-session reconnect uses current saved-session authorization, not
  permission to start a new game. Unpublishing or removing room selection is
  not an emergency stop. Actual licence or membership revocation denies access.
- Follow the new game-label vocabulary from installed module declarations. No
  additional hard-coded Captains label or provider transactions per tick.
- Update shared SESSION_NOTES on actual shared dispatch/registration integration;
  this checkpoint only updates the Captains roadmap and design, avoiding
  concurrent shared-file churn.

## Implementation

`activities/realtime/controller_rebind.py` provides a server-only handoff for
an already disconnected human controller within the existing 30-second grace
period. The trusted serialized owner supplies the exact prior RAM binding; the
client must never select a seat or generation as authority.

1. Validate active runtime, previous binding, grace deadline, fresh Hub scope,
   new connection and absence of the old lease.
2. In the existing `ActivityHost.store.run` transaction, check current process
   epoch, exact activity marker, active slot, membership/licence via existing
   `_access`, durable child grant, same human UID, previous generation and seat
   lock. Replace the connection and increment its generation in the same
   transaction as the existing lock and record revision. No game state write.
3. After commit, verify the live stamp again, obtain a fresh `HubAccess` grant,
   recheck exact new binding and grace, and only then rebind RAM. The existing
   runtime resets the input sequence while retaining rate budget and game state.
   Pause remains RAM-only and the room slot stays reserved. Neither bots nor
   spectators get a controller through this path.
4. A known transactional rejection leaves the old grace intact. An uncertain
   commit or failed post-commit authorization interrupts RAM; the owner must
   use existing lifecycle finalization to reconcile locks without awarding a
   result. Conservative interruption is preferable to an unfenced controller.
   This is not transparent recovery of a lost reconnect response. It has no
   automatic retry, network send, new persistent collection or per-tick I/O.

## Verification and limits

- Previous GitHub head CP5: Backend passed 2,620 tests, 13 skipped, 1 warning;
  all 26 CP5 Hub-access cases executed. Project, Docker and RAG also passed at
  review; see run 47805350835 for final Frontend outcome.
- 186 tests passed in a reconstructed isolated environment (7.00s): 100 pure
  domain/runtime/lifecycle checks and 86 infrastructure cases using temporary
  compatibility doubles, including the 15 new reconnect scenarios. Doubles
  are not shipped; delivered tests import existing repository Hub/ActivityHost
  fixtures. No full repository, Firestore Emulator, hosted or network acceptance
  was executed locally. Source compilation and raw Cyrillic scan passed; Ruff
  is not available offline and must be run in the actual worktree.
- New tests cover valid rebind, unchanged physics, lock release on terminal,
  paused reconnect, eight denied scenarios, rollback, lost response, scope or
  grace change after commit, and use of saved access rather than `allows_new()`.
  The latter is a port-level test, not an end-to-end admin policy mutation test.
- Reconnect currently requires that the replacement connection already belongs
  to the correct joined child scope. Actual scope readmission after the last tab
  disconnects, reliable receipts/replay, durable seat retirement, organizer
  handoff, runtime scheduler and public transport are not wired yet. Do not
  assume CP6 is a complete end-to-end reconnect feature.
- The earlier commit-to-Hub revocation gap remains unresolved. The caller must
  serialize operations and fence access before ACL commit; no production
  registration until that and final send/input checks are proven. Existing
  tabletop dispatch/recovery must not act on realtime running records. Add
  explicit host routing and guards with real integration tests next, not another
  policy or registry. No changes to Domino, Preferans, Oligarch, shared registry,
  shared host or media in this package. BOC02 remains in progress.
