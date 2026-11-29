# SP06 — live progress and handoff ledger

Human handoff; not a CI/build/installer contract. This file is the **single current checkpoint** for SP06, with milestone summaries in `../SESSION_NOTES.md`. Preserve historical decisions and failures. A new session must reconcile this document against actual Git and test evidence, not rely on checked boxes alone.

## Current checkpoint

- Date: 2026-11-29.
- Branch: `feat/sameplace-activity-host`; verified base `8155b075c08fb970762b7df34c348077d0b8f67c` (A1 pushed, Owner reports green CI).
- Verified remote continuation base: `e73576773f17d337e7f90799e5e7a2598ffebc2a`; Owner reports previous candidate full local CI green and push.
- Package: `sameplace-sp06-room-integration-r01.zip`. **Partial integration candidate: existing composition, guarded activity routes, optional room panel, deadline/departure recovery and assistant injection prepared. SP06 incomplete.** No remote writes by assistant.
- Next action: apply exact-base package, run full local CI and inspect actual composition regression. Then test real Hub + Firestore Emulator and browser scenarios with explicitly injected test registry and policy (never register a test game in production). Finish required game-master roles, replacement, stale cross-room lock recovery, entitlement/template UI, module-specific config and presenter integration, complete room UX and public assistant consent/budget regression; obtain G02 real media baseline and finish A6. Do not merge or start SP07 yet.
- Evidence: 78 focused Python tests passed (53 A1 and 25 new); 7 Node tests passed (1 A1 and 6 new), with strict TypeScript compilation. Python 3.13.5, Pydantic 2.13.5, pytest 9.0.2, FastAPI 0.128.2, Node 22.16.0. Reconstructed isolated source subset, real MemoryStore and synthetic ACL/HTTP/meeting fixtures, not a full repository checkout or Firestore Emulator. Owner reported A1 full local CI green and push; remote branch HEAD verified. No full CI, Ruff, CodeQL, actual browser/media or provider calls for this package.
- Scope: same branch, one eventual SP06 PR. No production composition changes, legacy edits, paid infrastructure, real game/3D/bot/voice implementation, billing or deployment changes.

## Checkpoint ledger

Status vocabulary: `PLANNED`, `IN PROGRESS`, `PREPARED`, `VERIFIED_LOCAL`, `BLOCKED`, `MERGED`. Evidence result vocabulary: `PASS`, `FAIL`, `NOT RUN`, `BLOCKED`, `NOT APPLICABLE`, `FUTURE`. Distinguish code implemented from tests passed, and isolated/mocked tests from actual integration.

| Checkpoint | Scope | Status | Commit / actual evidence | Next action |
|---|---|---|---|---|
| A0 | Detailed docs, agent routing, plan, acceptance, canonical addendum | VERIFIED_LOCAL | Remote branch HEAD `a246dc6d3ae7` verified; docs-only comparison | Complete |
| A1 | Audit, contracts, trusted registry, schema parity | VERIFIED_LOCAL (Owner reported) | `8155b075c08f`; CI green reported | Preserve evidence |
| A2 | Lifecycle, seat locks, readiness, next-game lobby | PREPARED (partial) | Isolated host/lobby tests pass | Complete roles, replacement, policy and race gates |
| A3 | Commands/projection, pause/resume, recovery, results | PREPARED (partial) | Isolated host tests pass | Complete runtime recovery, timers, Emulator |
| A4 | Room UX, realtime/API, post-game actions | PREPARED (partial integration) | Conditional real composition wiring and room panel; synthetic runtime tests only | Actual composition CI, complete module configuration/view UI, G02 |
| A5 | Presentation contracts, assistant integration, resource tests | PREPARED (partial) | Assistant transaction port connected conditionally; previous local adapter tests | Actual provider mock/consent/byte-budget and renderer mounting tests |
| A6 | Integrated tests, CI, CodeQL, cleanup, PR | BLOCKED | Focused tests only | Full gates after implementation |

Current numbered project roadmap (merge status, not release readiness): SP01–SP05.9 merged as of planning base; SP06 partial A2/A3 core candidate; SP07 Preferans, SP08 virtual players, SP09 Domino (approved rules prerequisite), SP10 acceptance/release planned. Historical `SESSION_NOTES` rows may reflect earlier candidates; this is current SP06 working status.

## Open gates / decisions

| ID | Item | State / required action |
|---|---|---|
| G01 | Actual main/branch and docs-only installation | A1 remote HEAD verified; Owner reported local CI green. Candidate not applied. |
| G02 | SP05.9 two-account admission, symmetric voice/video and visual acceptance | PR #328 reports CI and CodeQL checked, real two-account and visual/mobile acceptance unchecked. PR #327 reports two-account acceptance but still lists asymmetric media regression. Obtain real baseline/disposition before integration. |
| G03 | Full locked CI/CodeQL/host preview after SP06 | NOT RUN; A6; verify no legacy/host security regression. |
| G04 | Firestore Emulator concurrency, recovery, revoke and privacy | NOT RUN; A2/A3/A6; record whether actual Emulator or mock. |
| G05 | Existing provider limits/usage, shared Firebase reads/writes, Render/AV load | No measurements in A0; measure and enforce conservative cap; no billing changes, no claims of free capacity. |
| G06 | A1 implementation choices | Durable keys, bounded storage, receipts and result/ranking core implemented; actual lifecycle wiring and provider limits remain open. |
| G07 | Assistant consent/byte budget and rules version | Existing 10 pairs/7600-byte default/1200-character rule excerpt; isolated public SDK context port tested; actual AssistantService injection and consent/budget regression pending. |
| G08 | Actual 3D/immersive, asset storage, dynamic realtime transport, proactive host/voice, actual bots/engines | FUTURE, not SP06 acceptance; separate approval and verified costs/consent. |
| G09 | Branch creation through connector | Resolved by Owner branch creation/push; no remote writes by assistant. A1 package is local delivery. |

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
