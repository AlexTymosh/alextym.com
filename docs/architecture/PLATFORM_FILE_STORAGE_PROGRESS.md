# Platform File Storage — recovery and progress ledger

This is the canonical handoff document for the entire platform storage feature.
Keep it in host-level documentation, not under a consumer project. It is a human
handoff, not a build gate. Read the ADR and specification before changing code.

- [ADR-0002](../adr/0002-platform-object-storage.md)
- [Technical specification v1.0](../specifications/PLATFORM_FILE_STORAGE_TECHNICAL_SPECIFICATION.ru.md)
- Feature branch: `feat/platform-file-storage`
- Dedicated worktree: `alextym-platform-storage` (sibling of the primary checkout)
- PR strategy: one Draft PR into `main`, no merge until final acceptance.
- Reviewed `main`: `180b6862d5747e9ce9fd750bb8e4e196a1bfb6d1` (#424).
- Parallel PR at review: #425, open draft, `fix/sameplace-music-handoff`,
  head `793bedbbbbd7a9fdd5ad1533a172719bc84e8514`. Its 13 changed paths do not
  overlap PFS00. Recheck live branch/PR status at each checkpoint.
- Draft PR number: pending Owner push/create; record the actual number next time.
- Storage activation: **DISABLED / not provisioned by this work**.

## Checkpoint index

| ID | State | Result |
| --- | --- | --- |
| PFS00 | Package prepared; branch/CI pending | ADR, specification, this ledger |
| PFS01 | Next | Provider ports, models, adapters, disabled configuration |
| PFS02 | Pending | Durable quota governor, reservation, strict stop |
| PFS03 | Pending | Authenticated lifecycle and secure image processing |
| PFS04 | Pending | Reconciliation, metrics, Owner controls |
| PFS05 | Pending | Account integration and legacy compatibility |
| PFS06 | Pending | Isolated R2 smoke, release and activation decision |

## PFS00 — 2026-12-15

### Current branch and control commit

The feature branch and its checkpoint commit do not yet exist on GitHub at
preparation time. The reviewed control commit is the `main` SHA above, not an
invented feature commit. After installing and committing, resolve the exact
checkpoint with `git log -1 --format=%H -- docs/architecture/PLATFORM_FILE_STORAGE_PROGRESS.md`.
Record that SHA and the observed Draft PR head in PFS01. A commit cannot embed
its own final hash without changing it. The actual installation base is the
checkpoint commit's parent, which may be newer than the reviewed baseline.

### Implemented changes

Three new Markdown documents only: ADR, technical specification and this ledger.
The external ZIP installer synchronizes a dedicated branch/worktree, copies
only manifest-listed project documents, and checks collisions before copying.
No runtime code, dependencies, Taskfile, workflows, DNS, deployment variables,
cloud resources, account data or game code are changed.

### Architecture decisions

- Host-owned modular storage, domain-owned authorization, injected capabilities.
- R2 Standard first; provider-neutral port, no automatic failover.
- Strict gateway only, no direct reusable presigned URLs or public buckets.
- Hard stop at 90% of 70% internal free allowance: 6.3 billion bytes,
  630,000 Class A, 6.3 million Class B, reduced for account usage and pilot caps.
- Durable reservation before external I/O, bounded credit blocks, burn uncertain
  requests, fail closed, maintenance within budgets, no hidden SDK retries.
- Downstream Firestore and host transfer budgets are first-class constraints.
- Existing profiles are preserved; no automatic migration or paid upgrade.
- PFS02 quota implementation precedes PFS03 externally accessible API.

### Local and remote verification

- GitHub baseline, PR #425 changed paths, ADR directory, `Taskfile.yml`,
  `.github/workflows/ci.yml`, `scripts/run-ci.mjs`, `backend/pyproject.toml`,
  repository language policy and host architecture inspected via connector.
- Public provider documentation reviewed; actual cloud accounts not inspected.
- Package fixture verification: 6/6 offline Git installer scenarios passed
  (new isolated worktree, manifest-only copy, idempotence, updated main,
  remote feature update, collision protection; combined fixture scenarios).
  Three Markdown files passed UTF-8/LF, Cyrillic policy, fence and whitespace
  checks. Details: external `VERIFICATION.md` (not committed).
- Owner local repository checks: pending; run targeted Markdown/hygiene checks.
- Ruff: not applicable to the three changed repository files; no Python source.
- GitHub Actions for PFS00: not started; no feature commit or Draft PR created
  remotely by this work. Full `task ci` is not claimed to have passed.
- Future tests under `backend/tests/test_platform_storage_*.py` are collected
  by the existing pytest testpaths and `backend:test` -> `backend:check` ->
  `task ci`; GitHub CI calls `task backend:check`. Verify collection at PFS01.

### Problems and blockers

No source file overlap identified for PFS00. No absolute zero-invoice guarantee
from R2 has been established. Account-wide R2 usage, billing cycle, current
Firestore/Render/Vercel quotas, egress and IAM are unverified. This blocks real
provider activation, not offline implementation. Provider-side caps or explicit
Owner risk decision are required at PFS06. No new paid dependencies or services.

### Unfinished tasks and next step

1. Owner installs PFS00, runs targeted checks, commits and pushes; opens one
   Draft PR (or reuses the existing feature PR if created in the meantime).
2. Verify branch/PR head, all available CI results and overlap with parallel PRs.
3. PFS01: implement minimal typed ports and immutable metadata models; add fake
   provider/repository, R2 adapter with disabled configuration and bounded SDK
   calls; pin dependencies only when required. No user-facing routes or real I/O.
4. Add targeted tests, run Ruff only on changed Python, demonstrate pytest
   discovery via existing CI and append actual results here before packaging.

## Resume protocol for every later checkpoint

1. Read this ledger, the ADR and relevant specification sections. Verify actual
   branch, Draft PR number/head/base, recent commits and CI by GitHub. Resolve
   any unknown result explicitly; do not treat pending as green.
2. Update the dedicated worktree from the remote feature branch and `origin/main`
   without reset, force push or discarding user work. A newer main alone is not
   a conflict; stop on real conflicts or unsafe worktree conditions.
3. Continue the first incomplete checkpoint. Keep each package small and
   manifest-scoped, no helper files in the repository. Run only changed-area
   formatting/test commands locally; rely on existing full GitHub CI as gate.
4. Update this document at each stage with date, branch, observed control SHA
   (previous commit), actual checkpoint SHA when known, implemented changes,
   decisions, local/remote verification and links, problems, unfinished work
   and next checkpoint. Append, do not erase history. Include actual test
   results only. If the latest SHA is not known until push, resolve it by git
   and record it in the following checkpoint.
5. Keep the same Draft PR; push logical commits using emoji conventional titles.
   Do not mark ready or merge before PFS06 gate and full CI. Do not activate paid
   services or request credentials in chat.

Suggested continuation request:

```text
Continue Platform File Storage. Read docs/architecture/PLATFORM_FILE_STORAGE_PROGRESS.md,
check the current branch, Draft PR and CI results. Resume at the first incomplete checkpoint.
```
