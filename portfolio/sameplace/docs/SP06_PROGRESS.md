# SP06 — live progress and handoff ledger

Human handoff; not a CI/build/installer contract. This file is the **single current checkpoint** for SP06, with milestone summaries in `../SESSION_NOTES.md`. Preserve historical decisions and failures. A new session must reconcile this document against actual Git and test evidence, not rely on checked boxes alone.

## Current checkpoint

- Date: 2026-11-29.
- Branch: `feat/sameplace-activity-host`; verified base `8155b075c08fb970762b7df34c348077d0b8f67c` (A1 pushed, Owner reports green CI).
- Package: `sameplace-sp06-a2-a6-candidate-r01.zip`. **PARTIAL candidate: A2/A3 core and A4/A5 isolated seams prepared; no live integration, SP06 not complete.** Not committed or pushed by assistant.
- Next action: apply only on exact clean base, run full local CI and preserve output. Complete and verify A2/A3 policy and lifecycle gaps (required game-master roles, authorized seat replacement, presence/revoke races, durable interruption and timer scheduling). Obtain G02 baseline or Owner disposition before A4. Wire the existing room composition to the new host, atomic room-change fence and Hub presence, exact BFF allowlist and authenticated controller proof; publish audience-safe revision updates on the existing WS, wire lobby and result/presentation React UI and cleanup. Connect the assistant transaction port to AssistantService with current consent and bounded prompt tests. Run actual Emulator, full locked CI, CodeQL and real-device acceptance; reconcile every matrix row. No SP07 or merge until gates resolved.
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
| A4 | Room UX, realtime/API, post-game actions | BLOCKED (seams only) | Synthetic ASGI, Hub bridge and local action port; no live mount | G02, then integration |
| A5 | Presentation contracts, assistant integration, resource tests | PREPARED (partial) | Local adapter tests and read-only context port | Real room UI and assistant wiring |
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
