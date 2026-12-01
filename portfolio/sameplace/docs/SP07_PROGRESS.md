# SP07 — independent Preferans engine and room integration

## Current checkpoint

- Verified remote continuation HEAD: `e752140b490aac7eeea84bee155e945f3429a9ab`, branch `feat/sameplace-preferans`. Owner reports E1 full local CI green and push; source inventory confirms extracted engine and regression suites. Raw CI logs not independently inspected.
- Frozen legacy baseline remains `1e76eaa4c0ba58ceed0e5b5615917a6ee229f777`, 336 protected blobs. No legacy edits, no runtime legacy import, no provider/production activation changes.
- Current package: `sameplace-sp07-activity-adapter-r01.zip`. E2 session/round adapter and initial E3 projections prepared, not fully accepted. New module is not in production registry; `rankings`, `bots`, `replace_controller` false. See [adapter contract and limitations](SP07_ACTIVITY_ADAPTER.md).
- Evidence: new source and tests pass Python syntax/AST checks; standalone entropy checks and synthetic installer checks recorded in kit README. 24 new differential scenarios plus config/privacy/reward and actual host integration tests supplied. Full adapter/legacy differential execution, locked CI, real host, Firestore Emulator, browser and media are not verified in assistant environment (direct checkout unavailable).
- Next: run focused tests and full local CI, commit/push on the same branch. Then complete E3: trusted organizer privileges, undo/counter/auto-deal clock reconciliation, settlement/final correction and punch choices, full ranking parity, safe replacement boundary and storage sizing. Continue E4-E6 only after applicable gates. Do not open PR yet or register a production module.

## Checkpoints

| ID | Deliverable | Status |
|---|---|---|
| E1 | Frozen domain, strict commands and codec, independent tests | Verified by Owner-reported local CI; remote HEAD confirmed |
| E2 | Session/round adapter, deterministic dealer and RNG, settlements, accounting | Candidate prepared; full parity and final workflows pending |
| E3 | Audience-scoped projections, controls, timers, undo, claims and settlement | Initial projections prepared; remaining controls pending |
| E4 | Original table experience adapted to SamePlace and authorized transport; asset provenance | Pending |
| E5 | Room/user grants, registration, real three-player + observer test, media continuity | Pending |
| E6 | Full CI/CodeQL, Emulator, differential, security, capacity, acceptance and one final PR | Pending |

## Boundaries and next work

- Read canonical requirements section 11, frozen HOUSE_RULES, HOUSE_RULES_DECISIONS, full and modernization specifications, and the full legacy SESSION_NOTES before mapping operations. Late PR decisions and actual tested behavior take precedence over earlier prose. No new house rules.
- The source inventory deliberately excludes legacy `online/store`, router, auth, room identifiers, realtime, media and views. `online/views` depends on legacy presence/realtime and room controls, so it is not an independently safe projection. Implement a new adapter with explicit viewer/seat and verified open-hand rules, compare to frozen legacy views in tests only.
- Core still offers `shuffled_deck()` with a default system RNG. The SamePlace adapter must always supply a seeded RNG with seed pinned outside retries. No call to that default in host transactions. Preserve complete immutable score ledger and passout levels; assess host state depth/size limits before registration. Codec is private state, never an authorized projection; raw redacted_action is not a general privacy guarantee.
- Legacy `hide_under_sheet` accepts a presentation option; copying command decoder alone does not implement the corresponding room/score workflow. Extract and map controls, undo, counters, reward routing, settlement choices, notebook, final punch choices and ranking formulas separately. Keep retired accidental-reveal workflows retired.
- Need exact parity for misere/no-widow, Here, all-mine/by-own, without-three, half-vist, score corrections, final review, dealer consent, and visual assets. No new room store or second websocket. Existing SamePlace activity registry remains empty until actual module readiness; no bots in SP07. Use existing policy/grant and one-worker constraints. Tests may import frozen legacy as an oracle; production SamePlace must not import it.
- E1 reference and differential suite: Owner reports full local CI green; E1 remains the frozen extraction baseline for the next adapter tests.

## 2026-11-30 - E2/E3 candidate

Previous E1 extraction candidate installed and pushed by Owner. The E2 adapter uses the existing private rule engine and SDK storage rather than copying the legacy room store. Refer to SP07_ACTIVITY_ADAPTER.md for exact behavior, differences and acceptance boundaries. E1 source and initial provenance are preserved. Full local CI of this new package is still required.

## 2026-11-30 - SP07 final candidate (E3-E6 continuation)

Owner reports E2 full local CI green and push; remote base verified `10a4707d220d5a9ddb1a7a1ef031ae3173f26327`. The new version 0.2.0 candidate includes frozen legacy control helpers, host-owned active-time budgets, undo, counters, auto-deal, corrections, terminal choices, ranking deltas, between-deal human replacement, typed rules form and a lazy classic card-table renderer using copied CC0 artwork. The 0.1.0 adapter remains the E2 parity oracle; no old saved-state migration. Explicit preview registration is off by default and restricted to an operator allowlist and single-worker realtime. No cloud configuration change. See SP07_FINAL_CANDIDATE.md.

E3-E5 are implementation candidates, not accepted. The original visual experience is not fully reproduced: advanced animations, synchronized replay, drag/drop, full notebook design, avatars and visual fidelity require acceptance/remaining work. Ranking writes are implemented, public ranking read UI and correction workflow after immutable completion remain open. Long ledger cap, emulator and real device gates remain open. E6 blocked by unavailable full checkout and real-device/provider evidence. Do not enable preview or claim complete SP07 before remaining criteria are addressed. Preserve the frozen legacy baseline and one eventual PR.

## 2026-11-30 — SP07 merge and SP07.1 continuation

Verified main `8479b689f64700fa03b7eed40c157b003d9f28b1`, PR #333 merged. The independent engine, adapter 0.2.0 and classic renderer are present. Real private acceptance remains unverified. SP07.1 removes the environment-specific preview registration and adds persistent room/owner policy and addressed invitations. Visual fidelity, long ledger sizing, full ranking read UI, browser and Emulator gates from SP07 remain open. Do not infer production readiness from merge. See SP07_1_CATALOGUE.md.
