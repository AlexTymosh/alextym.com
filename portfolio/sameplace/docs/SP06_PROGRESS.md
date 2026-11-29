# SP06 — live progress and handoff ledger

Human handoff; not a CI/build/installer contract. This file is the **single current checkpoint** for SP06, with milestone summaries in `../SESSION_NOTES.md`. Preserve historical decisions and failures. A new session must reconcile this document against actual Git and test evidence, not rely on checked boxes alone.

## Current checkpoint

- Date: 2026-11-29.
- Branch: `feat/sameplace-activity-host`, verified remote HEAD `a246dc6d3ae7cd9f46ebfbcddb31177f61e2f2fe` (A0 docs).
- Verified planning base: `c2017060d6ef3635e924416a614c1f82b3b27cc8` (main after merged SP05.9).
- Package: `sameplace-sp06-a1-contracts-r01.zip`. Status: **A1 prepared, isolated contract tests passed; local integration verification pending.** A0 committed and remote branch verified. Implementation authorized. Candidate is not remotely committed or pushed.
- Next action: apply A1 archive on verified branch HEAD, format/lint changed Python, run focused Python and TypeScript tests plus freeze/foundation/host integration gates. Record actual evidence; then A2 transaction service and seat locks. Before A4 game integration, obtain real post-SP05.9 media baseline or Owner disposition (G02). Do not start SP07.
- Current runtime evidence: SP05.9 code present in verified main, Owner reported merge. Final raw full local CI and CodeQL output not independently observed. Previous asymmetric media incident and post-SP05.9 real two-account/visual acceptance remain open, no claim of resolution. Confirm before real game integration. No live AI, Emulator, actual browser/3D or provider budget test run in A0.
- Scope: one feature branch, one final SP06 PR, internal checkpoints. No legacy Preferans edit, no paid new infrastructure, no real game/3D/avatar/storage/bot implementation, no billing/flags/deployment. Proposed defaults and endpoint names are designs pending A1 contract audit, not current APIs.

## Checkpoint ledger

Status vocabulary: `PLANNED`, `IN PROGRESS`, `PREPARED`, `VERIFIED_LOCAL`, `BLOCKED`, `MERGED`. Evidence result vocabulary: `PASS`, `FAIL`, `NOT RUN`, `BLOCKED`, `NOT APPLICABLE`, `FUTURE`. Distinguish code implemented from tests passed, and isolated/mocked tests from actual integration.

| Checkpoint | Scope | Status | Commit / actual evidence | Next action |
|---|---|---|---|---|
| A0 | Detailed docs, agent routing, plan, acceptance, canonical addendum | VERIFIED_LOCAL | Remote branch HEAD `a246dc6d3ae7` verified; docs-only comparison | Complete |
| A1 | Audit, contracts, trusted registry, schema parity | PREPARED | 53 Python passed (33 new, 20 existing); 1 Node test passed; actual checkout not run | Verify local gates, then A2 |
| A2 | Lifecycle, seat locks, readiness, next-game lobby | PLANNED | NOT RUN | A1 exit |
| A3 | Commands/projection, pause/resume, recovery, results | PLANNED | NOT RUN | A2 exit |
| A4 | Room UX, realtime/API, post-game actions | PLANNED | NOT RUN | A3 exit |
| A5 | Presentation contracts, assistant integration, resource tests | PLANNED | NOT RUN | A4 exit |
| A6 | Integrated tests, CI, CodeQL, cleanup, PR | PLANNED | NOT RUN | A5 exit |

Current numbered project roadmap (merge status, not release readiness): SP01–SP05.9 merged as of planning base; SP06 A1 candidate; SP07 Preferans, SP08 virtual players, SP09 Domino (approved rules prerequisite), SP10 acceptance/release planned. Historical `SESSION_NOTES` rows may reflect earlier candidates; this is current SP06 working status.

## Open gates / decisions

| ID | Item | State / required action |
|---|---|---|
| G01 | Actual main/branch and docs-only installation | Verified main and remote A0 branch; A1 candidate not applied. |
| G02 | SP05.9 two-account admission, symmetric voice/video and visual acceptance | PR #328 reports CI and CodeQL checked, real two-account and visual/mobile acceptance unchecked. PR #327 reports two-account acceptance but still lists asymmetric media regression. Obtain real baseline/disposition before integration. |
| G03 | Full locked CI/CodeQL/host preview after SP06 | NOT RUN; A6; verify no legacy/host security regression. |
| G04 | Firestore Emulator concurrency, recovery, revoke and privacy | NOT RUN; A2/A3/A6; record whether actual Emulator or mock. |
| G05 | Existing provider limits/usage, shared Firebase reads/writes, Render/AV load | No measurements in A0; measure and enforce conservative cap; no billing changes, no claims of free capacity. |
| G06 | A1 implementation choices | DTOs, registry and fixture strategy settled in A1 candidate. Record keys, cap/index/pagination, commit fencing, timers and result/ranking implementation remain A2/A3. See compatibility and ADR amendment. |
| G07 | Assistant consent/byte budget and rules version | Existing 10 pairs/7600-byte default/1200-character rule excerpt; actual active SDK context not connected; A5 mock and authorization tests. |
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
