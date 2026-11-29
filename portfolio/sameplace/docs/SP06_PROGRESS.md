# SP06 — live progress and handoff ledger

Human handoff; not a CI/build/installer contract. This file is the **single current checkpoint** for SP06, with milestone summaries in `../SESSION_NOTES.md`. Preserve historical decisions and failures. A new session must reconcile this document against actual Git and test evidence, not rely on checked boxes alone.

## Current checkpoint

- Date: 2026-11-29.
- Branch: `feat/sameplace-activity-host` (local creation/push by Owner; remote create attempted by connector returned 403, no remote branch created by this package).
- Verified planning base: `c2017060d6ef3635e924416a614c1f82b3b27cc8` (main after merged SP05.9).
- Planning package: `sameplace-sp06-documentation-r01.zip`. Status: **A0 documentation prepared; local apply/commit/push pending.** No actual implementation authorized in this delivery. Latest actual local HEAD and commit: record from Git after apply/push, do not infer SHA.
- Next action: Owner applies documentation ZIP on exact baseline branch, reviews docs-only diff, commits and pushes. After explicit implementation authorization, A1 baseline audit/contracts; use `SP06_START_HERE.md` then `SP06_IMPLEMENTATION_PLAN.md`.
- Current runtime evidence: SP05.9 code present in verified main, Owner reported merge. Final raw full local CI and CodeQL output not independently observed. Previous asymmetric media incident and post-SP05.9 real two-account/visual acceptance remain open, no claim of resolution. Confirm before real game integration. No live AI, Emulator, actual browser/3D or provider budget test run in A0.
- Scope: one feature branch, one final SP06 PR, internal checkpoints. No legacy Preferans edit, no paid new infrastructure, no real game/3D/avatar/storage/bot implementation, no billing/flags/deployment. Proposed defaults and endpoint names are designs pending A1 contract audit, not current APIs.

## Checkpoint ledger

Status vocabulary: `PLANNED`, `IN PROGRESS`, `PREPARED`, `VERIFIED_LOCAL`, `BLOCKED`, `MERGED`. Evidence result vocabulary: `PASS`, `FAIL`, `NOT RUN`, `BLOCKED`, `NOT APPLICABLE`, `FUTURE`. Distinguish code implemented from tests passed, and isolated/mocked tests from actual integration.

| Checkpoint | Scope | Status | Commit / actual evidence | Next action |
|---|---|---|---|---|
| A0 | Detailed docs, agent routing, plan, acceptance, canonical addendum | PREPARED | Planning ZIP only; local commit unknown | Apply, review, commit and push docs only |
| A1 | Audit, contracts, trusted registry, schema parity | PLANNED | NOT RUN | Await Owner implementation instruction |
| A2 | Lifecycle, seat locks, readiness, next-game lobby | PLANNED | NOT RUN | A1 exit |
| A3 | Commands/projection, pause/resume, recovery, results | PLANNED | NOT RUN | A2 exit |
| A4 | Room UX, realtime/API, post-game actions | PLANNED | NOT RUN | A3 exit |
| A5 | Presentation contracts, assistant integration, resource tests | PLANNED | NOT RUN | A4 exit |
| A6 | Integrated tests, CI, CodeQL, cleanup, PR | PLANNED | NOT RUN | A5 exit |

Current numbered project roadmap (merge status, not release readiness): SP01–SP05.9 merged as of planning base; SP06 A0 docs only; SP07 Preferans, SP08 virtual players, SP09 Domino (approved rules prerequisite), SP10 acceptance/release planned. Historical `SESSION_NOTES` rows may reflect earlier candidates; this is current SP06 working status.

## Open gates / decisions

| ID | Item | State / required action |
|---|---|---|
| G01 | Actual main/branch and docs-only installation | Planning main verified; user local apply/push pending. Re-read actual Git before A1. |
| G02 | SP05.9 two-account admission, symmetric voice/video and visual acceptance | NOT RUN in A0; inspect earlier evidence and reproduce or obtain Owner disposition before integration; do not silently waive. |
| G03 | Full locked CI/CodeQL/host preview after SP06 | NOT RUN; A6; verify no legacy/host security regression. |
| G04 | Firestore Emulator concurrency, recovery, revoke and privacy | NOT RUN; A2/A3/A6; record whether actual Emulator or mock. |
| G05 | Existing provider limits/usage, shared Firebase reads/writes, Render/AV load | No measurements in A0; measure and enforce conservative cap; no billing changes, no claims of free capacity. |
| G06 | A1 implementation choices | Confirm exact DTO/wire extension, record keys, cap/index/pagination, fencing strategy, timer handling, ranking application and module fixture strategy; document in maintained contracts/ADR. |
| G07 | Assistant consent/byte budget and rules version | Existing 10 pairs/7600-byte default/1200-character rule excerpt; actual active SDK context not connected; A5 mock and authorization tests. |
| G08 | Actual 3D/immersive, asset storage, dynamic realtime transport, proactive host/voice, actual bots/engines | FUTURE, not SP06 acceptance; separate approval and verified costs/consent. |
| G09 | Branch creation through connector | BLOCKED by GitHub 403; use local Git commands and Owner push. No remote ref/file modification succeeded. |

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
