# BOC01 — checkpoint 2: chronology and domain acceptance

Status: candidate for PR #370, not BOC02 integration or release. Base branch `feat/sameplace-battle-of-captains`, commit `15f36fc64ea1ff7d84648b1ad93c7ab67d0567b9`. The erroneous BOC01 commit was transferred from Oligarch, and its changes were reverted on that branch. Only the Captains domain, one new test module and this checkpoint are changed. No shared SDK, room, metrics, Firestore, transport, frontend, dependencies or publication settings change.

## Corrections

- The previous swept hull test rejected the entire substep even when a net cut preceded hull contact. The new fast path resolves ordinary motion directly. If the initial swept test detects potential contact, refine only that substep to quanta of at most one fixed coordinate unit (1/256 cell per axis). Recompute live boats as events resolve. Reject the first unsafe quantum symmetrically, reverse blocked boats once, and stop their motion for the rest of that substep. Earlier crossings survive and a destroyed boat cannot cause a later contact. Collision wins within an unresolved quantum tie. This is a bounded discrete approximation, not an exact continuous impulse solver.
- A threshold victory during a substep used to apply the full remaining movement even after event processing stopped. Freeze survivors at the terminal fraction, clamped to the last processed cell, and keep terminal result immutable. No later entry or DNF mutates a completed match.

## Verification

New file `tests/test_battle_of_captains_motion.py`: eleven pytest cases, in addition to the original 41. Two of the new tests fail against the previous engine, then pass with the fix. Cases include real nested contours with simultaneous and sequential closure (no mocked capture function), geometric cut before/after hull contact, steering-driven capture, actual deadline boundary at the last tick and one fixed unit short, terminal pose consistency, both game modes with long seeded eight-seat simulations and DNF. Invariants include conservation, protected bases, unique/disjoint nets, valid connected paths, valid positions, and anchor ownership. The old domain source from the BOC01 archive was checked against the GitHub base game.py using a whitespace/trailing-comma-normalized content comparison; this is not a full repository checkout. The other domain modules and original tests are unchanged by this package.

Actual isolated result: `52 passed in 4.94s`. Python environment from authoring container, not the GitHub runner. Original PR backend job `146533001065` on base `15f36fc` passed Ruff lint/format and reported 2410 passed, 12 skipped, 1 warning; this result does not apply to new files. Ruff is unavailable in the authoring container; run the scoped repository Ruff commands, then let the existing PR run complete CI. No local full `task ci` required per Owner policy.

Repeat of previous synthetic benchmark (seed 42, 8 slots, 5467 water cells, one programmed human + 7 bots, 3600 ticks, early threshold off, no pacing): median 0.503 ms, p95 5.917 ms, p99 8.310 ms, max 13.987 ms, zero ticks over 33.333 ms. Measured `advance` only. Previous checkpoint numbers were median 0.393 ms, p95 4.741 ms, p99 6.956 ms, max 13.842 ms; not a controlled host benchmark and replay outcome differs. The change trades a modest observed CPU increase for event ordering. Real concurrency, rendering and AV costs remain unmeasured.

## Remaining limitations / exit conditions

- Exact corner ties still use x-then-y ordering from geometry.crossings. The new local contact refinement does not prove rotation symmetry or exact real-valued simultaneous collision ordering. Boat-vs-land remains point-cell collision, with visual hull clearance to calibrate. Bounce is reversal, not a realistic impulse. These are explicit prototype conventions; do not represent them as certified final physics.
- Synthetic maps and deterministic bot strategies are provisional. Actual bot difficulty, start fairness, map density, speed/boost, and 120-second balance need later gameplay tests. Complete randomized adversarial verification and host budget tests remain planned.
- Close this checkpoint after exact-head GitHub CI; review the remaining geometry limitations before marking BOC01 accepted. BOC02 will require a fresh audit of shared host/transport and main after Domino observability PR #372. Do not merge #372 into this feature branch; take approved main changes only.

## Git workflow

Use the existing Captains worktree and branch. The installation block checks clean tree, branch and expected base before replacing game.py. Run only scoped Ruff on game.py and the new test. Commit `🐛 fix(captains): preserve realtime event chronology and terminal state` and push the same branch. No new PR, no merge to main. Update PR checkboxes only after actual evidence.
