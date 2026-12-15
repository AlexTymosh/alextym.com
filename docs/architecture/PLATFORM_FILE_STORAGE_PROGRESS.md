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
- Draft PR: #426, open and draft (verified at PFS01A).
- Storage activation: **DISABLED / not provisioned by this work**.

## Checkpoint index

| ID | State | Result |
| --- | --- | --- |
| PFS00 | Pushed; remote CI partially complete | ADR, specification, this ledger |
| PFS01A | Package prepared; local/remote repo checks pending | Offline ports, models, memory and injected R2 adapters |
| PFS01B | Next after PFS01A verification | SDK lock, guarded client construction, complete metadata contract |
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

## PFS01A — 2026-12-15

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426, observed head
`7b09c8dc37f3701019757261f1927cd21349f76a` (PFS00); reviewed main remains
`180b6862d5747e9ce9fd750bb8e4e196a1bfb6d1`. PR #425 changed paths checked:
no intersection with this increment. Actual PFS01A commit is pending Owner
installation/push; record its full SHA at the following checkpoint. Do not
open another PR. Keep production disabled.

### Implemented changes

- Host-owned `backend/app/platform_storage`: typed immutable key/asset/variant
  and object result models, error categories, synchronous provider/repository
  protocols, disabled-only configuration, bounded thread-safe memory provider,
  CAS metadata fake, and injected S3-shaped R2 adapter.
- R2 methods map to one SDK method call each; conditional create-only PUT,
  Standard class, SHA-256 and attempt/write identity, bounded read with digest
  verification before exposing bytes, scoped list page, idempotent delete.
  Reject a client config that does not specify single total attempt and auto
  region. No presigning, automatic pagination, retries or implicit HEAD.
- `backend/tests/test_platform_storage_foundation.py`: isolated tests already
  covered by existing `backend:test` pytest discovery; no CI changes needed.
- No routes, SDK dependency/lock, client factory, real credentials, Firestore
  calls, domain integration or deployment changes. Nothing invokes the adapter
  from the application. Fake metadata is not a durable authority or ACL.

### Architecture decisions and caveats

PFS01 split into A/B for a dependency-free, testable first increment. PFS01B
must add pinned Boto3/lock and verify a bounded, explicit endpoint/credential
factory, SDK timeout/checksum/redirect behavior, metadata/reference/operation
contracts and CI discovery. Do not wire real provider I/O before PFS02 durable
quota controls. This increment intentionally supports bounded WebP objects only;
content decoding/validation and server re-encoding belong to PFS03. It accepts
synthetic byte fixtures, not user uploads. The read adapter buffers at most
4 MiB plus one byte for integrity verification before serving; the later
service must bound concurrency and reserve all downstream bytes. No generic
large-file streaming or arbitrary documents yet. Future adapter must preserve
write IDs and checksums. Conditional 412 is not proof of no prior commit;
HEAD 404 is not proof of failure after an ambiguous PUT. Never release the
reservation on either observation alone. Real mutation timeout/retry/recovery
is PFS02/PFS03. Source: https://developers.cloudflare.com/r2/api/s3/conditional-operations/

### Verification

- PFS00 Actions run 49641314205: backend, rag, project and docker succeeded;
  frontend was still running at the last observation. No claim of full CI.
- Isolated Python 3.13 / pytest: 36/36 foundation tests passed. Includes keys,
  disabled settings, concurrent create, CAS/scope, bounded reads/digest/close,
  single-call/error mapping, list bounds. An additional offline Boto3 1.43.18 /
  botocore Stubber smoke validated the five S3 method schemas; no HTTP calls.
  It is not a real-provider or actual SDK wire-retry acceptance test.
- Installer fixture tests: 6/6 passed (isolated worktree and exact payload,
  reviewed ledger replacement, idempotent reinstall, newer main, remote feature
  update and conflicting ledger/source preservation).
- Ruff unavailable in the package environment (installation unavailable).
  Owner must run targeted Ruff checks and pytest against the actual repository.
  Full GitHub CI on PFS01A commit pending. No cloud resources touched.

### Problems and unfinished tasks

Real quota/account evidence remains unverified, as does the SDK lock in the
actual repository. No durable quota, metadata persistence, authenticated API,
image processing, production storage, or zero-invoice guarantee exists yet.
Next: verify PFS01A CI, then PFS01B (SDK wiring contract and metadata completion),
then PFS02. Keep every checkpoint in Draft PR #426. Preserve the existing
account photos and all unrelated projects. No new cloud calls or secrets.
