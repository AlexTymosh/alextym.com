# SP06 — live progress and handoff ledger

Human handoff; not a CI/build/installer contract. This file is the **single current checkpoint** for SP06, with milestone summaries in `../SESSION_NOTES.md`. Preserve historical decisions and failures. A new session must reconcile this document against actual Git and test evidence, not rely on checked boxes alone.

## Current checkpoint

- Date: 2026-11-29. Branch: `feat/sameplace-activity-host`. Verified remote HEAD before this candidate: `d23924ede1e52b77db7a06593f3bd1874f7fb291` (room integration plus composition-test fix pushed by Owner). Latest full CI result not independently observed.
- Package: `sameplace-sp06-final-candidate-r01.zip`. **UNCOMMITTED final implementation candidate; SP06 acceptance is not complete.** Adds separate game-master consent and command scope, consented module-controlled human replacement, restart epoch fencing and cross-room lock recovery, rules/templates/history/results UI, authorized presentation mounting and static 2D fallback, new guarded endpoints and real-project integration tests. Production registry remains empty. No game, 3D engine, bot, paid provider or deployment activation.
- Evidence: 91 focused Python tests passed (reconstructed subset, MemoryStore and synthetic ACL/ASGI/meeting adapters); 10 Node tests passed (strict TS for non-React activity contract, renderer and transport); 3 TSX syntax transpilation checks passed. Local emulator test skipped (no emulator). Actual Hub/AssistantService tests and composition extension added but not executed on the full checkout here. Full locked CI, Ruff, React typecheck/lint/build/Playwright, CodeQL, Firestore Emulator and real-device AV have not run. No claim of final acceptance.
- Next action: apply on exact base, run full local CI, including new actual Hub/AssistantService tests. Run opt-in emulator test against a loopback emulator and complete all remaining matrix gates. Review any failures without weakening checks; reconcile acceptance evidence and update this ledger. Resolve G02 real two-account media baseline and measure resource limits; do not merge or start SP07 while release gates remain unresolved. Real module-specific editors/visualizations and actual 3D are future module work, not fake UI in this package.

## Checkpoint ledger

| Checkpoint | Scope | Status | Evidence / next action |
|---|---|---|---|
| A0 | Docs, plan, acceptance | VERIFIED_LOCAL | Earlier docs commit verified |
| A1 | Contracts, registry, schema parity | VERIFIED_LOCAL (Owner reported) | Earlier commit `8155b075c08f`, reported CI green |
| A2 | Lifecycle, seats, master, replacement, lobby | PREPARED | Focused implementation and tests; actual integration/Emulator gates open |
| A3 | Durable transitions, recovery, results | PREPARED | Cross-room recovery and epoch fencing tested with MemoryStore; Emulator/fault evidence pending |
| A4 | Room UX, guarded routes, results/templates | PREPARED | Actual conditional room integration previously pushed; new UI/endpoint changes need full CI/browser |
| A5 | Presentation and assistant | PREPARED | Static 2D mount, trusted adapters, lifecycle and assistant injection; real-project tests added; full browser and provider-mock integration pending |
| A6 | Acceptance, audit, cleanup, PR | BLOCKED | Full checkout CI, Emulator, CodeQL, browser, actual media and budget review pending |

Current roadmap: SP01-SP05.9 merged; SP06 candidate, not accepted; SP07 Preferans, SP08 virtual players, SP09 Domino, SP10 final release. Do not start SP07 on a false green.

## Open gates / decisions

| ID | Item | State / required action |
|---|---|---|
| G01 | Exact branch/base | Verified remote `d23924ede1e5`; install and commit pending |
| G02 | Real SP05.9 admission/AV/visual baseline | NOT RUN; verify bidirectional audio/video on two accounts, earlier asymmetry disposition; real room scenario after approval |
| G03 | Full local and hosted CI/CodeQL/freeze | NOT RUN for this candidate; run packaged CI script and inspect hosted checks |
| G04 | Actual emulator transaction/restart/revoke/client deny | New loopback-only test supplied, skipped here; remaining direct-client deny and contention cases require evidence |
| G05 | Resource measurements and final review | NOT RUN; no new infrastructure, no quota or cost guarantee |
| G06 | Durable policy | One reviewed process per deployment; durable epoch prevents already-registered old processes continuing after takeover. Concurrent cold-start/multiworker operation unsupported; verify single-worker configuration. Corrupt/missing referenced locks fail closed. |
| G07 | Assistant | Existing injection retained; actual service consent/budget test supplied, not run in this environment |
| G08 | Real engines, 3D, bots, storage, proactive voice | FUTURE; separate approval and review |
| G09 | Remote writes | None by assistant; Owner applies/commits/pushes |

## Acceptance tracking

Maintain [SP06_ACCEPTANCE_MATRIX.md](SP06_ACCEPTANCE_MATRIX.md) row-level evidence as implementation advances. Each row has stable ID, criterion, test layer, status/evidence. Keep tests in actual registered test paths; no test-only modules in live catalogue. Update status only with actual command/test location/exit/count and environment. If a gate cannot be run, include a reproducer and owner of next action. Do not change expected behavior merely to turn tests green. Link prior evidence instead of making competing status docs.

## Durable session handoff template

Append a dated concise record **before ending a substantial work session**, including when context is nearly exhausted or blocked. Keep the current checkpoint and table above synchronized. Consolidate obsolete scratch notes after preserving useful evidence; do not delete prior failures or decisions. Use only synthetic/redacted identifiers.

```markdown
### YYYY-MM-DD — A<n> — <short scope>
- Branch / base / HEAD: <actual git rev-parse, branch, base comparison>.
- Authorized task and checkpoint: <scope>; status <PLANNED/IN PROGRESS/...>.
- Completed: <requirements and paths, actual behavior>; not implemented: <explicit>.
- Changed files / tracked diff: <paths and commit(s), or UNCOMMITTED; note Owner changes preserved>.
- Contracts / data / versions / permissions / ADR changes: <details or none>.
- Tests: <exact command, environment, exit code, pass/fail/skip counts, relevant IDs>; failures and reproducible cause; blocked/not run with reason.
- Freeze / full CI / CodeQL / Emulator / actual browser / budget evidence: <separate results, not inferred>.
- Decisions / risks / open items: <specific assumptions, remaining blockers, Owner approval needed>.
- Docs updated / temp cleanup: <maintained docs and known removed temporary paths; no private data>.
- Next action: <one exact next coherent task and source/test files to inspect; first unverified checkpoint>.
```

### 2026-11-29 — A0 — planning baseline

- Verified main SHA via GitHub and reviewed actual manifest, current room/assistant/transport seams and canonical spec; 18-section Owner-provided presentation brief incorporated. Recent request adds end-game choices, observers, waiting users, explicit willingness/selection, three presentation modes. No production implementation/test changes. Scope, technical design, coverage map, concrete work plan and recovery/cleanup protocol documented.
- Connector refused remote branch creation (403); no remote writes. Owner creates local branch and pushes using supplied instructions. No full repo clone, no implementation CI or real runtime evidence. Next: apply docs-only archive, verify diff, commit/push, then A1 only after Owner command.

### 2026-11-29 — A1 — contracts and registry candidate

- Base: `a246dc6d3ae7cd9f46ebfbcddb31177f61e2f2fe`, branch `feat/sameplace-activity-host`; compare main `c2017060d6ef3635e924416a614c1f82b3b27cc8` to branch: one docs-only commit ahead, zero behind. PR #328 merged; CI/CodeQL boxes checked, real two-account/mobile acceptance not checked. Vercel status success. Do not infer full local logs.
- A1 code: strict `contracts/activity_runtime.py`, `activities/ports.py`, `activities/registry.py`, generated TS wire types, deterministic test-only module, shared fixtures and structural compile check imported by existing localization tests. Original manifest unchanged, production registry empty; no endpoints or state mutations exposed. No real game/renderer/UI/bot, assistant wiring, DB migrations or media changes. No actual full checkout available; files read via GitHub connector; direct clone failed DNS.
- Verified isolated source: original `contracts/activity.py` blob `6af4184aa6d358f0dc1700456cb988521d08dd52`; original `test_activity_manifest.py` blob `ebb44466102ec10bf1fd8fe671950d559e8280ee`. Python 3.13.5, Pydantic 2.13.5, pytest 9.0.2: `python -m pytest -q .../test_activity_manifest.py .../test_activity_sdk_contract.py` exit 0, 53 passed. Node 22.16.0, global TypeScript compiler: `SAMEPLACE_TEST_TSC=... node --test tests/activity-wire.test.mjs` exit 0, 1 passed. AST import-boundary subset passed. This is a reconstructed isolated checkout, not full locked CI, host runtime or actual browser/Emulator evidence.
- A1 audit: RoomService `_command` reads receipt fingerprint before operation auth and persists subject/time, not the committed revision. For activity commands use auth-first scoped receipts in existing Store UoW; do not change existing room receipt semantics. Hub epoch is process-local and is not a DB lock. Keep active slots/global human locks transactionally durable; recheck authoritative room membership in transaction and fence stale admission/publication; test post-commit revoke and restart. Current book is selection, not activity. Existing BFF exact allowlist and WS protocol v1 preserved. Details in SDK and compatibility amendments.
- Next: apply archive on exact branch HEAD; execute local focused/host/foundation/freeze checks; record results. Then A2 implement bounded durable active slot, seat locks, readiness and next-game lobby; A3 transitions/recovery/results. G02 before A4, and real Emulator/CI before release. A2–A6 not implemented; no final PR readiness. Do not reset, merge or start SP07. Clean only package-owned temp/test outputs; no ignored artifacts delivered in tracked payload.

## 2026-11-29 — A2–A6 partial continuation

- 78 focused Python tests passed (53 A1 and 25 new); 7 Node tests passed (1 A1 and 6 new), with strict TypeScript compilation. Python 3.13.5, Pydantic 2.13.5, pytest 9.0.2, FastAPI 0.128.2, Node 22.16.0. Reconstructed isolated source subset, real MemoryStore and synthetic ACL/HTTP/meeting fixtures, not a full repository checkout or Firestore Emulator. Owner reported A1 full local CI green and push; remote branch HEAD verified. No full CI, Ruff, CodeQL, actual browser/media or provider calls for this package.
- Code: `activities/{host,session_models,persistence,lobby,templates,rankings,api,bridge,ports}.py`, generated wire types, `presentation.ts`, `post-game.ts`, focused tests. No existing runtime mount or renderer changed.
- New conservative limits and JSON snapshot encoding are engineering choices pending actual storage measurements; see compatibility and resource budget. No global ranking formula invented.
- Complete and verify A2/A3 policy and lifecycle gaps (required game-master roles, authorized seat replacement, presence/revoke races, durable interruption and timer scheduling). Obtain G02 baseline or Owner disposition before A4. Wire the existing room composition to the new host, atomic room-change fence and Hub presence, exact BFF allowlist and authenticated controller proof; publish audience-safe revision updates on the existing WS, wire lobby and result/presentation React UI and cleanup. Connect the assistant transaction port to AssistantService with current consent and bounded prompt tests. Run actual Emulator, full locked CI, CodeQL and real-device acceptance; reconcile every matrix row. No SP07 or merge until gates resolved.

## 2026-11-29 — A2/A3 recovery and A4/A5 room integration candidate

- Branch `feat/sameplace-activity-host`, verified remote base `e73576773f17d337e7f90799e5e7a2598ffebc2a`. Owner reports previous candidate green full local CI and pushed; independently verified branch HEAD, not raw full CI logs.
- Changes: `activities/runtime.py`, activity host/API/registry, Room Core service/API atomic policy fence, social composition/API/Hub, assistant context/service injection, exact BFF operation paths, optional `ActivityPanel.tsx`, snapshot validation/localization, tests. Production registry remains empty and runtime is inactive unless both reviewed registry and authorization policy are injected. No fake production game, no new socket/provider/dependency/paid infrastructure.
- Existing meeting is the authority for connection IDs; WS sends only own connection ID and invalidation revision, no game state. HTTP uses existing actor dependency and private route bounds. Room ACL mutation can invalidate an unstarted draft or technically pause a running game in the same transaction. Departure and due-deadline hooks run in the existing WS lifecycle, with bounded retry and cached metadata; no DB polling in unchanged meetings. Runtime assistant supplies authorized active-game context inside existing quota UoW; never player-private projection.
- Evidence: 84 isolated Python tests passed (78 previous + 6 new at initial checkpoint), real MemoryStore plus synthetic Hub/ACL/ASGI fixtures. See delivery validation for final counts. Actual composition regression added for full local CI, not run in isolated environment. Full clone unavailable due DNS; no Firestore Emulator, actual browser/media, CodeQL or live provider calls.
- Open risks: no complete configuration editor, real presentation mount, result/history view, observer room flows or full lifecycle UI yet; required master and consented replacement remain; actual presence/commit race, deadline behavior under load, stale global seat recovery after restart, quota/reauth and entitlement invalidation require Emulator and real integration. The room panel is gated, not evidence that a real game can be played. Do not claim all 76 criteria complete. Actual live media acceptance remains open.
- Next: apply and verify full CI, then complete remaining A2/A3 lifecycle and A4/A5 integration gaps and A6. Record tests and decisions here; clean only owned scratch files.

## 2026-11-29 — SP06 final implementation candidate

- Base: `d23924ede1e52b77db7a06593f3bd1874f7fb291`, branch `feat/sameplace-activity-host`; no remote writes. Deliverables: activity host/persistence/DTO/lobby/runtime/templates/API; generated TS contracts; activity panel, rules editor, trusted renderer/controller/surface; transport and translations; focused, composition, real-Hub/assistant and loopback-emulator tests; maintained docs. No changes outside SamePlace. Installer tools and scratch outputs remain external to the repository.
- Focused test command in isolated reconstructed subset: `PYTHONPATH=<sameplace>/backend/src:<sameplace>/tests python -m pytest -q <sameplace>/tests --ignore=<sameplace>/tests/test_activity_live_boundaries.py` -> 91 passed, 1 skipped (emulator). Node: `SAMEPLACE_TEST_TSC=<global typescript>/bin/tsc node --test <sameplace>/tests/activity-{wire,presentation,integration-transport}.test.mjs` -> 10 passed. TSX `transpileModule` -> 3 syntax checks. Python 3.13.5, Pydantic 2.13.5, pytest 9.0.2, FastAPI 0.128.2, Node 22.16.0. Full checkout unavailable due GitHub DNS; source inspected using GitHub connector and earlier verified payload. No full CI/CodeQL/browser/real AV/Firestore result.
- Design choices: game master is a separate controller (no player seat), optional nonprivileged mode does not receive master actions; replacement only while paused from running, all affected current controllers and incoming human present and consented, module safe-boundary hook must rotate predecessor-private data, mixed ranking eligibility. Epoch registered once per active runtime, old known generations can be safely paused in new start transaction; no age-based lock deletion. Generic editor uses JSON validated by module, private templates versioned and reusable; result uses reviewed public projection or metadata only; static generic 2D renderer for explicitly registered empty-payload module actions, not an actual game. No fake 3D selection. All further module-specific capabilities depend on reviewed game adapters.
- Historical issue: prior `test_activity_composition` inspected `_IncludedRouter.path` and failed with installed FastAPI; Owner pushed correction at verified base. This package extends dispatch-based test only.
- Next: full repository CI, actual Hub/AssistantService and Emulator tests, browser/device and budget gates, matrix and docs review, one cohesive SP06 PR only after acceptance. Do not claim all 76 criteria satisfied.
