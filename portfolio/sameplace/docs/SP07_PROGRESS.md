# SP07 — independent Preferans engine and room integration

## Current checkpoint

- Base: main `934a8a9b3159d3de21515606c458c63fd3de1b5f`. Owner reports SP06 merged, previous full local CI green; Vercel status success observed. Existing smoke checklist marked all nine items; no independent real-device observation. SP06 Emulator, hosted security and capacity evidence remains open; permission to proceed with isolated SP07 engineering is not production activation approval.
- Frozen reference: `1e76eaa4c0ba58ceed0e5b5615917a6ee229f777`; existing 336-blob freeze guard must pass before and after applying. Never edit the legacy package or regenerate its inventory.
- Candidate: `sameplace-sp07-extraction-r01.zip`. This is the first internal checkpoint of one eventual SP07 PR, not a playable ActivityModule. The installer reads exact local Git blobs, not a live legacy import or runtime copy. Domain files copied byte-for-byte; command and codec imports relocated; reference regression tests adapted only by import paths. See SP07_PROVENANCE.json for initial hashes after installation.
- Status: extraction installer prepared, exact source paths and hashes reviewed via GitHub; actual extraction and tests require Owner checkout. No full CI, engine parity or live Firebase test claimed in this environment.

## Checkpoints

| ID | Deliverable | Status |
|---|---|---|
| E1 | Frozen domain, strict commands and codec, independent tests | Candidate; local parity gate |
| E2 | Session/round adapter, deterministic dealer and RNG, all settlements, accounting and final confirmation | Pending |
| E3 | Audience-specific views, legacy controls, timers, undo, claim and settlement workflow parity | Pending |
| E4 | Original table experience adapted to SamePlace and authorized transport; asset provenance | Pending |
| E5 | Room/user grants, registration, real three-player + observer test, media continuity | Pending |
| E6 | Full CI/CodeQL, Emulator, differential, security, capacity, acceptance and one final PR | Pending |

## Boundaries and next work

- Read canonical requirements section 11, frozen HOUSE_RULES, HOUSE_RULES_DECISIONS, full and modernization specifications, and the full legacy SESSION_NOTES before mapping operations. Late PR decisions and actual tested behavior take precedence over earlier prose. No new house rules.
- The source inventory deliberately excludes legacy `online/store`, router, auth, room identifiers, realtime, media and views. `online/views` depends on legacy presence/realtime and room controls, so it is not an independently safe projection. Implement a new adapter with explicit viewer/seat and verified open-hand rules, compare to frozen legacy views in tests only.
- Core still offers `shuffled_deck()` with a default system RNG. The SamePlace adapter must always supply a seeded RNG with seed pinned outside retries. No call to that default in host transactions. Preserve complete immutable score ledger and passout levels; assess host state depth/size limits before registration. Codec is private state, never an authorized projection; raw redacted_action is not a general privacy guarantee.
- Legacy `hide_under_sheet` accepts a presentation option; copying command decoder alone does not implement the corresponding room/score workflow. Extract and map controls, undo, counters, reward routing, settlement choices, notebook, final punch choices and ranking formulas separately. Keep retired accidental-reveal workflows retired.
- Need exact parity for misere/no-widow, Here, all-mine/by-own, without-three, half-vist, score corrections, final review, dealer consent, and visual assets. No new room store or second websocket. Existing SamePlace activity registry remains empty until actual module readiness; no bots in SP07. Use existing policy/grant and one-worker constraints. Tests may import frozen legacy as an oracle; production SamePlace must not import it.
- Next: run extracted reference suite and differential test on actual repository. Record exact pass/fail counts and full local CI. After that, implement E2/E3 with private round/session state, explicit semantic commands and module-specific projections. Do not merge E1 separately unless Owner changes the one-PR plan.
