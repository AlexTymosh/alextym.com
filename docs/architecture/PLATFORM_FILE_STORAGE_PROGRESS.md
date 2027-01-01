# Platform File Storage — recovery and progress ledger

This is the canonical handoff document for the entire platform storage feature.
Keep it in host-level documentation, not under a consumer project. It is a human
handoff, not a build gate. Read the ADR and specification before changing code.

- [ADR-0002](../adr/0002-platform-object-storage.md)
- [Technical specification v1.0](../specifications/PLATFORM_FILE_STORAGE_TECHNICAL_SPECIFICATION.ru.md)
- Feature branch: `feat/platform-file-storage`
- Dedicated worktree: `alextym-platform-storage` (sibling of the primary checkout)
- PR strategy: one Draft PR into `main`, no merge until final acceptance.
- Latest reviewed `main`: `5cb725bba7b3c074916caab04ff0f7a8cb802d6c` (#331).
- Parallel PR #425: merged. Its 39 changed paths between the two main SHAs
  do not overlap PFS02A. Recheck live branch/PR status at each checkpoint.
- Draft PR: #426, open and draft (verified at PFS02A).
- Production storage activation: **DISABLED**. A private EU dev bucket exists;
  the single approved synthetic microtest was consumed and its credential revoked.

## Checkpoint index

| ID | State | Result |
| --- | --- | --- |
| PFS00 | Published; CI passed | ADR, specification, this ledger |
| PFS01A | Published; CI passed | Offline ports, models, memory and injected R2 adapters |
| PFS01B | Published; CI passed | SDK lock, guarded client construction, complete metadata contract |
| PFS02A | Published; CI passed | Strict policy, atomic offline reservation model |
| PFS02B1 | Published; CI passed | Transactional quota ledger and emulator adapter |
| PFS02B2 | Published; CI passed | Independent local admission and bounded read credits |
| PFS02B3A | Published; CI and Owner emulator passed | Offline read wire fence, emulator acceptance and authority proposal |
| PFS02B3B1 | Published; CI and Owner offline/emulator passed | Offline PUT/DELETE/LIST wire validation |
| PFS02B3B2 | Published; Owner offline and CI passed | Offline authenticated DO authority prototype |
| PFS03A1 | Published; Owner offline and CI passed | Executable offline file lifecycle reference |
| PFS03A2 | Published; Owner offline and CI passed | Bounded image validation and WebP processing |
| PFS03B1 | Published; CI passed; Owner emulator unconfirmed | Transactional metadata journal and emulator acceptance |
| PFS03B2A | Published; Owner offline and CI passed | Offline account upload orchestration |
| PFS03B2B | Published; Owner offline and CI passed | Offline authorized read/revoke/delete and unmounted HTTP gateway |
| PFS04A | Published; Owner offline and CI passed | Bounded offline inventory and usage diagnostics |
| PFS04B1 | Published; Owner offline and CI passed | Atomic deletion receipts |
| PFS04B2A | Published; CI passed | Offline once-only physical-byte release reference |
| PFS04B2B | Implemented; local acceptance pending | Coordinated stop and bounded scan continuation |
| PFS04C | Offline API and disabled Owner UI; acceptance pending | Metrics and Owner dashboard |
| PFS05 | Offline atomic profile CAS; acceptance pending | Account integration and legacy compatibility |
| PFS06A | Offline pilot preflight implemented; acceptance pending | Conservative evidence proposal and runbook |
| PFS06B | Distributed live activation blocked | Independent authority, measured budgets and activation decision |
| PFS07C3 | Completed | Private Standard EU dev bucket; no public endpoint |
| PFS07C5B | Real microtest completed; credential revoked | Fixed six-operation synthetic cycle, no replay |
| PFS07C6 | Prepared; installation and emulator acceptance pending | Retire one-shot release; verify stopped state and retained counters |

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

## PFS01B — 2026-12-15

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426. Observed head
`1097c3f4add0c61b25385876c1cc1587ce92168c` contains the published PFS01A
foundation and the Windows `pytest.param(..., id="oversized")` correction.
Main remains `180b6862d5747e9ce9fd750bb8e4e196a1bfb6d1`; PR is mergeable.
PFS01B is a local package, not a remote commit. Resolve the new checkpoint
SHA after push and record it at PFS02. The same Draft PR remains open.

### Implemented changes and decisions

- `providers/sdk.py`: explicitly selected, validated R2 account/bucket and
  default/EU/US jurisdiction endpoint, no arbitrary endpoint, explicit
  credentials (redacted repr), SigV4/path style, region auto, timeouts 3/10 s,
  pool size 4, single total attempt, no proxy discovery, optional checksums
  only when required. The factory is OFFLINE ONLY: a `before-send.s3` hook
  denies every wire dispatch, even if SDK retry or redirect behavior differs.
  It is not a real quota governor or a security boundary against arbitrary
  Python code. No raw SDK client is registered with the host or any project.
  Production factory must be designed with an explicit per-attempt governor
  contract before the fence is replaced. No presigned URLs.
- `metadata.py`: immutable bounded AssetRecord, FileReference, OperationRecord,
  and aggregate CAS/operation repository protocols. Up to 8 variants and 32
  references per record; verify identity, scope, duplicates, timestamps,
  digest/fence, READY with a variant and domain reference, DELETED without
  live locators/references. The aggregate is a validation contract, not a
  decision to store unbounded arrays or a replacement durable database.
  Cross-project references are deliberately not supported in this first
  contract; domain projection and actual authorization remain separate.
  PFS02/PFS03 must implement durable repositories, atomic idempotency and
  authorization, immutable physical variants and recovery; record validation
  alone does not establish them.
- `backend/pyproject.toml` pins Boto3 and Botocore 1.43.18, the exact tested
  versions. The dependency lock must be resolved on the Owner's machine using
  `uv lock` (no upgrade flag) and committed with this checkpoint. No fabricated
  lockfile. The future image processing dependency is deferred to PFS03.
- Two new test modules are under `backend/tests/`; existing pytest testpaths,
  backend:check, task ci and CI workflow cover them without new jobs.
- No main.py/host wiring, R2 calls, actual Firestore metadata, API, cloud
  secrets, settings or deployment changes. Storage remains DISABLED.

### Local and remote verification

- PFS00: Actions run 49641314205 completed successfully (verified GitHub).
- PFS01A: Actions run 49644706608: backend, project, RAG and Docker completed
  successfully; frontend still running when checked. No full-green claim.
- Windows error in PFS01A: the large bytes parameter generated a test ID
  exceeding the 32,767-character environment variable limit. The explicit
  `oversized` ID is present on the published head; payload size is unchanged.
- Offline isolated pytest with installed Boto3/Botocore 1.43.18: 62/62 passed
  (36 previous plus 26 new). Includes real Stubber schema checks for PUT, HEAD,
  GET, LIST, DELETE, failure mapping, no actual transport on unstubbed calls,
  endpoint/credentials checks and record validation. The PFS01A fixture was
  reconstructed from its previous package with the confirmed Windows ID fix;
  not a full repository checkout. No real provider I/O.
- Installer: 7/7 disposable Git scenarios passed, including nonoverlapping
  pyproject merge, remote feature sync, conflicting pin/source/ledger
  preservation and repeated installation. Payload UTF-8/whitespace/language
  checks: 6/6. Default pytest discovery in the isolated fixture collected
  62 tests; Python compileall passed. Latest check of PR #425: no overlap
  with the manifest paths or generated uv.lock.
- Ruff and PyPI network unavailable in the package runtime. Owner must run
  `uv lock`, `uv sync --locked --extra dev`, targeted Ruff and pytest, then
  commit `backend/uv.lock` with the manifest files. Full lock resolution and
  Windows verification are pending. See external VERIFICATION.md for package
  installer checks. No full task ci run is claimed for this increment.

### Problems, unfinished work and next step

The real provider's conditional PUT, checksum support and wire-attempt
behavior remain unverified against R2. No governor, durable storage reservations,
Firestore operation ledger, downstream quota controls or real service activation
exists yet. Account-wide cost evidence is still a PFS06 gate.
Next: publish PFS01B, verify the resolved lock and CI, then PFS02A strict quota
policy and atomic reservation contract with offline concurrency/failure tests;
follow with PFS02B durable Firestore implementation and fenced dispatch.
Do not expose routes before the complete governor is verified.

Sources: https://developers.cloudflare.com/r2/examples/aws/boto3/ and
https://developers.cloudflare.com/r2/api/tokens/ (endpoint/jurisdiction);
https://pypi.org/project/boto3/1.43.18/ and
https://pypi.org/project/botocore/1.43.18/ (release availability).

## PFS02A - 2026-12-15

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426. Observed head
`ec3e556ed2a803343bcc610e921acffc734e745e` is PFS01B with the resolved
`backend/uv.lock`. Boto3 and Botocore are both locked to 1.43.18;
`jmespath` 1.1.0 and `s3transfer` 0.18.0 are present. Reviewed main advanced
during this checkpoint to `1fad5d0f0ee053ef072c62164e136fa7c87567bb`
(#425 merged). The 39 changed paths between previous main and that commit
do not intersect this payload, the storage foundation, SDK lock or CI files.
The installer merges current main normally. No force push, reset, or new PR.
PFS02A commit is not yet created; record the actual SHA after Owner push.

### Implemented changes

- `backend/app/platform_storage/quota.py`: typed scopes and metric/window
  rules, bounded immutable policy, verified period snapshots, integer hard
  stop, provider-attempt cost classification, downstream estimates, pure
  `plan_charges` transaction calculation, `QuotaLedger` port and thread-safe
  `MemoryQuotaLedger` reference implementation. Require explicit budgets for
  each positive cost at global/project/user/purpose scope and every required
  window. Missing durable counter is not treated as zero by the planner.
- Storage, Class A/B, Render/Vercel bytes, combined gateway transfer,
  Firestore reads/writes/deletes and maintenance have separate counters.
  Apply `floor(internal * 9 / 10)` exactly; absolute provider ceilings remain
  6,300,000,000 bytes, 630,000 Class A and 6,300,000 Class B. Daily and
  downstream limits can be lower. No paid mode. The entire charge set is
  checked before any state mutation under the reference ledger lock.
- Identical reservation UUID/request replays return the same record without
  new charges; changed request conflicts. Claim once within a maximum 5 s
  permit and verified billing/day/freshness interval; expired/disabled/clock
  failure or reversal stops new admission. Manual stop latches closed.
  Already consumed or abandoned reservations cannot be reused. Final,
  uncertain and abandoned attempts remain charged; no unsafe refund/reset.
- `backend/tests/test_platform_storage_quota.py`: 44 new offline tests.
  Includes all budget axes, exact limits, atomic denial, independent storage
  versus read/delete, concurrent allocation and one-time claims, idempotency,
  expiry/clock/stop, no refund and transaction-plan counter validation.

### Architecture decisions and caveats

The reference ledger is deliberately **not durable** and cannot authorize
real provider I/O. The previous SDK network fence stays untouched. This
checkpoint never exposes an API or wires `MemoryQuotaLedger` into the host.
The planner is reusable within a future Firestore transaction; callers must
atomically commit the full charge set with current policy, period, fencing
and idempotency. No network operation inside a retriable transaction.
Scope IDs are trusted service inputs, not browser-provided authorization.
No automatic storage release even after a successful DELETE: actual durable
release requires proof of physical deletion and reference/lifecycle checks.
A new attempt requires a new ID and budget. Do not use `finish` as proof of
a successful physical deletion or as a refund. The memory model uses one
reservation per modeled provider attempt. Durable credit blocks, bounded
transaction retries, abort/reconcile, rollover, secure epoch refresh and
actual per-wire dispatch are PFS02B/PFS03. The 5 s permit is checked at
claim, not yet a wire-level enforcement or multi-process kill-switch SLA.

The proposed pilot defaults from the specification are upper bounds, not
verified account budgets. The new daily Class A ceiling is 100 attempts
(not 100 uploads), which is intentionally more conservative. Separate Render
and Vercel byte estimates and their combined sum all obey the pilot transfer
ceilings. For the new metrics a proposed internal daily maintenance ceiling
of 100 and Firestore deletes ceiling of 500 were chosen; these are subject
to lowering and approval before real activation. The costs are caller
estimates with lower-bound checks; actual authentication, Firestore admission
and retry overhead and both host transfers still need measurement and
conservative enforcement. In particular, budgeting a ledger transaction
inside itself is not sufficient to bound its own reads/retries: design a
separate pre-admission allowance and account for rejected attempts in PFS02B.
Do not treat an offline clock, fake initial usage or the fixed published
ceilings as verified provider evidence. No automatic period rollover.

### Verification

- PFS00 and PFS01A GitHub Actions runs 49641314205 and 49644706608 completed
  successfully (observed via GitHub). PFS01B run 49646554674: backend,
  project, RAG and Docker succeeded; frontend still in progress at last
  observation. No full PFS01B green claim until verified.
- PFS02A isolated Python 3.13/pytest with the previous package-derived
  foundation (not the entire repository): 106/106 passed, 44 new and 62
  existing, including Boto3/Botocore Stubber tests. Default pytest collection
  in that fixture: 106. Compileall passed. No actual R2/Firestore calls.
- Installer and package checks: see external VERIFICATION.md. New test is
  under the existing backend/tests testpaths; no Taskfile/CI changes needed.
- Ruff unavailable in this runtime; Owner must run targeted Ruff and pytest
  in the actual branch after syncing the new main. PFS02A GitHub CI pending
  installation and push. No full local task ci claimed.

### Problems, unfinished tasks and next checkpoint

No overlap with the observed #425 merge. The account/provider settings,
current shared consumption, Firestore, Render/Vercel budgets and billing
reset remain unverified. Strict production quota and R2 activation remain
blocked. PFS02B must implement durable transactional reservations, independent
pre-admission caps for Firestore work, bounded operation-credit blocks,
verified period/control epoch, and multi-instance/restart and fault tests.
Use explicit verification evidence before any re-enable or release. Keep
SDK transport offline until a complete safe per-attempt path is accepted.
Then PFS03: lifecycle, authorization, image handling and gateway. Continue
within Draft PR #426; no user-facing API, actual bucket or profile migration
from this checkpoint.

## PFS02B1 - 2026-12-15

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426, observed head
`d1bef1cc67a5f4342401690b747d0113d9e85091` (PFS02A). Reviewed main
`1fad5d0f0ee053ef072c62164e136fa7c87567bb` contains merged PR #425.
GitHub compare reports 5 commits ahead and 0 behind main. No changed paths
from #425 intersect storage or this ledger. The package installer still
fetches and merges current main without force/reset. The new checkpoint SHA
is not known before Owner push; record it at PFS02B2. Keep PR #426 in Draft.

### Implemented changes

- `quota_store.py`: `TransactionalQuotaLedger`, an explicit transaction
  port, bounded schema-v1 control/counter/reservation documents, canonical
  scope hashes, typed serialization, all-scope atomic admission via the
  existing `plan_charges`, and compare/claim/finish/abandon/stop transitions.
  Four scope documents hold only bounded metric/window maps. Reserve reads
  the control, reservation and four scopes; writes all four counters and
  the reservation in the same transaction. Existing reservation replay
  cannot double-charge or grant a second claim. No missing-counter zero
  defaults, automatic reset, period initialization, storage release, or
  refund. All budget changes and period transitions require a fresh
  independently verified generation and explicit carry-forward; no runtime
  re-enable or policy provisioning API is implemented.
- Use server snapshot read time for the control window. Claim checks epoch,
  disabled state, expiry and maximum remaining 5-second permit. A lost
  commit response is a denial; if the claim actually committed, replay is
  rejected. Closing a reservation after stop only records state; it cannot
  authorize external I/O or reclaim capacity.
- `quota_firestore.py`: local-emulator-only transaction adapter, explicit
  opt-in, IPv4 loopback endpoint, synthetic `demo-pfs-<12 hex>` project,
  anonymous credentials and verified emulator host on the SDK client.
  One transaction callback attempt (`max_attempts=1`); document reads
  specify retry=None and timeout=3s. Bound unique reads/writes and forbid
  read-after-write and blind writes. No real Firebase credential factory,
  startup integration, production client or change to the offline R2 fence.
- Mandatory independent `TransactionAdmission` before every attempted
  transaction, including rejected requests, replays and stop. Logical
  document upper bounds: reserve 6 reads/5 writes, claim 2/1, close 1/1,
  stop 1/1. Reject cost estimates below 9 reads/7 writes for a complete
  attempt lifecycle. These are minimum accounting estimates, not complete
  SDK/RPC/auth costs. The upstream allowance is an injected interface; the
  finite in-memory implementation in tests is not a production authority.
- Two test modules cover multiple ledger instances over a single atomic
  fixture store, exact thresholds, concurrent single claim, crash/lost
  reply, stale epoch, missing/corrupt counters, upstream admission, SDK
  shape, read/write bounds and optional real local emulator acceptance.

### Architecture decisions and limitations

PFS02B is split into B1 (transaction state and emulator adapter) and B2
(independent admission authority and bounded credits, real emulator and
wire-dispatch acceptance). The strict 90% hard stop remains unchanged.
B1 deliberately does not enable any actual provider calls. Server snapshot
validation is not a wire-time permit, and a committed claim alone must not
be reused to send R2 requests. Any subsequent dispatcher must recheck time,
control generation and one-attempt consumption before network dispatch.
The independent upstream gate must use a verified cross-process allowance
that survives restart and cannot mint free credits by restarting. Plan and
measure an existing external atomic store or another independently bounded
allocation mechanism before choosing one; do not implicitly enable paid
Redis or Firestore. Account for the admission authority's own request
budget as well. An SDK max_attempts setting does not prove every underlying
RPC is non-retrying; measure and bound retry/rollback/commit costs before
production. Provisioning, emergency stop when ordinary allowance is exhausted,
verified reset/rollover, maintenance, reconciliation, physical release and
provider-specific attempt accounting remain explicit gates.

A complete successful individual attempt would consume at least 7 logical
Firestore writes and up to 9 reads in this unbatched model. Under the current
450-write/day hard stop, that alone permits at most 64 attempts/day even
before other work. This is not the planned 900-read/day throughput. Implement
bounded operation-credit blocks and test cost/availability before choosing
production budgets; do not relax ceilings to hide overhead. The quota store
is host-owned and no existing project behavior changes.

### Verification

- PFS00, PFS01A and PFS01B Actions runs 49641314205, 49644706608 and
  49646554674 completed successfully (GitHub). PFS02A run 49648325395:
  backend, project, RAG and Docker succeeded; frontend still running at
  last check. No full-green claim for PFS02A at preparation time.
- Isolated Python 3.13 fixture (previous package-derived modules; not a full
  checkout; quota.py matches GitHub blob ded7f088bdad199f2c136bdbea660965033b0b46):
  154 passed, 1 skipped. Includes 106 earlier tests plus 48 new passing tests
  and one explicit opt-in local emulator test. Collection: 155 tests. Compileall
  passed. No actual Firestore emulator or R2 requests performed in this runtime.
  SDK shape checks in B1 use a fake client, not an actual Firestore SDK install.
- Python dependencies, lock, Taskfile and CI workflow unchanged. Existing
  backend/tests pytest collection includes both new test files; the real
  emulator test is skipped unless explicitly opted in. Locked Firestore
  SDK version on GitHub is 2.34.1. No Ruff executable or Firestore emulator
  available in the package environment; Owner must run targeted Ruff and
  tests in the actual repository. Full task ci is not claimed here.
- Installer verification and ZIP checks are recorded in external
  VERIFICATION.md. PFS02B1 remote CI is pending installation/push.

### Problems, unfinished tasks and next checkpoint

PFS02B2: implement a safe independent pre-admission authority and bounded
credit-block model, integrate an actual local Firestore emulator acceptance
(including competing processes, failed commits and stop/expiry), prove
retry/attempt fencing and period/counter persistence. Keep cloud access off
until all gates are satisfied. No real provider usage, durable production
Firestore instance, or verified account-wide cost boundary exists yet.
PFS03+ remain as specified. No new PR and no merge before PFS06.

References: https://docs.cloud.google.com/python/docs/reference/firestore/latest/google.cloud.firestore_v1.transaction.Transaction
and https://docs.cloud.google.com/firestore/native/docs/emulator (SDK
transaction/emulator contracts; real environment behavior still unverified).

## PFS02B2 - 2026-12-15

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426, observed head
`4ca50d9818a91ff50a969d66e7783ccfd795ddeb` (PFS02B1). Main remains
`1fad5d0f0ee053ef072c62164e136fa7c87567bb` (#425 merged), 6 commits ahead
and 0 behind at recovery. PR is mergeable and there were no unresolved
review threads. PFS02B2 is a local package, not a published commit. Resolve
its actual commit SHA and CI at the next checkpoint. Keep the same Draft PR.

### Implemented changes

- `quota_admission.py`: explicitly provisioned, finite SQLite independent
  transaction allowance for offline/local-emulator use. Shared local file,
  `BEGIN IMMEDIATE`, confirmed commit before return, mode=rw (no silent
  creation), policy fingerprint and exact verified daily interval. Internal
  allowance hard stop is floor(90%); emergency capacity is reserved inside
  it. Rejected and ambiguous downstream transactions are not refunded.
  Missing/corrupt state, changed policy, expiration and backwards clock
  deny admission. Expiration or invalid time latches closed. No auto-refill,
  period reset, startup provisioning or live host wiring.
- `quota_store.py`: distinguish STOP_COST from ordinary close transactions
  by an explicit `emergency` marker. The local gate latches stopped before
  returning the emergency transaction allowance. Exhausted normal allowance
  cannot prevent local stop, and even a failed Firestore stop commit leaves
  the local gate closed. Emergency attempts are themselves finite. Ordinary
  close/recovery transactions are denied after this local stop until a safe
  recovery procedure is designed; no silent bypass.
- `quota_credits.py`: GET/HEAD-only precharged blocks, max 16 attempts, one
  existing six-read/five-write transaction for all four quota scopes and
  durable block ID. Charge every attempt plus allocation overhead before
  return. Deny replay even after ambiguous successful commit. Scope,
  operation, object size, each per-call cost and request ID are checked on
  local consumption. Process-local, non-copyable/non-serializable credits,
  PID fence, locked single consumption, no recovery/refunds. Expiry is at
  most five seconds and measured conservatively from before allocation;
  also require the independent gate's active matching daily interval.
  Expose epoch for later wire binding. No PUT/DELETE/LIST block path.
- Two new tests in existing backend/tests discovery, including multi-process
  SQLite contention/restart, finite emergency stop, failed commit, exact
  hard stop, block replay, costs, TTL, scope/operation, concurrent consumption,
  and one explicit opt-in two-client local Firestore emulator test.

### Architecture decisions and limitations

SQLite is a real durable cross-process reference on one trusted persistent
local filesystem, not a distributed production authority. Render ephemeral
storage, independent replica copies, restoring an old DB or re-provisioning
can violate the shared bound. Never wire this adapter to real R2 or production
Firestore. Choose and verify a single non-resettable production authority and
budget its own operations before enabling anything. Do not assume paid Redis,
a paid disk, or a new service is approved. The independent allowance must be a
partition of the actual total Firestore budget, not a second additive free
budget. Distinct auth/metadata/maintenance/RPC costs and rejected allocations
must be measured and capped, including retry/rollback transport behavior.
The illustrative multipliers and per-call estimates are not verified billing
measurements. For example 9 synthetic read attempts at 1 logical read/write
per attempt plus one allocation cost are charged 15 reads and 14 writes, not
9 individual reserve/claim/close cycles. This does not establish production
throughput. The SDK remains offline-only; no network fence is removed.

Credit blocks capture the Firestore control epoch at allocation and require
an active local gate and bounded TTL. They do not independently refresh
Firestore generation before each consume; arbitrary remote epoch changes may
be seen only on lease expiry. The local shared stop latches across processes.
A consumed local credit is not a wire permit or a domain authorization. Final
wire-time binding must cover exact SDK operation/target, generation, deadline,
one actual dispatch, redirects/retries and in-flight behavior. Stop races
between a local check and a future socket send remain a production gate.
No automatic provisioning, reset/rollover, counter reclaim or physical release.

### Verification

- PFS02A Actions run 49648325395: all five jobs succeeded; PFS02B1 run
  49650366389: backend, frontend, project, RAG and Docker succeeded (GitHub).
- New tests: 38 passed, 1 skipped on a reconstructed contract fixture in
  Python 3.13, with real SQLite and separate Python subprocesses. The fixture
  reproduced the fetched quota types/planner, control/scope codecs and
  transaction test double; it is NOT a full checkout and not a test against
  every line of the published implementation. The real emulator was absent;
  its new opt-in test has NOT been run. Compile and package checks are recorded
  in the external VERIFICATION.md. No real provider requests or credentials.
- Ruff unavailable in this environment. Owner must run targeted Ruff and
  pytest against the actual checkout, including PFS02A/B1 regression tests.
  Existing backend:test, backend:check, task ci and GitHub workflow cover the
  two new modules. No dependency, lock, workflow or Taskfile changes. Full
  GitHub CI for PFS02B2 awaits push. Do not interpret the skipped emulator as
  passing a real integration gate.

### Problems, unfinished tasks and next checkpoint

PFS02B3 (remaining PFS02B work): verify PFS02B2 local and remote CI; run both
opt-in emulator suites on the actual locked Firestore SDK, extend acceptance
for separate processes, competing and failed commits and durable stop. Decide
and test independently bounded production admission and explicit budget
partition, including deployment/restart/replica constraints and RPC retry
costs; keep production disabled if this cannot be established. Implement and
verify single-attempt wire binding/epoch/expiry with a fake transport and
prove the offline SDK fence cannot be bypassed by ordinary service wiring.
Verified rollover/reset and physical release require explicit safe recovery
and lifecycle evidence. Then PFS03 per original specification. No provider
activation, user-facing routes, profile migration or new PR in this package.

## PFS02B3A - 2026-12-15

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426, observed head
`046d923ac13381d9e4732ed4f3d13c82a2070d63` (PFS02B2), 7 feature commits;
reviewed main `1fad5d0f0ee053ef072c62164e136fa7c87567bb`. PFS02B2 was
published with the local admission and credit-block modules and corresponding
ledger entry. PR mergeable; no unresolved review threads at review time.
Actions run 49654617877: backend, Docker, project and RAG passed; frontend
still running at last observation. Do not mark full CI green before verification.
PFS02B3A package is not yet pushed. Record the actual checkpoint SHA next time.

### Implemented changes

- `wire_fence.py`: offline GET/HEAD SDK before-send contract. Fingerprint binds
  exact R2 account/jurisdiction endpoint, bucket, immutable object key, operation
  and reserved object size. Validate scope purpose, exact SDK event, method, URL,
  no body/range/query, allowlisted read headers, host and content length. One
  fence per attempt, locked and PID-bound, noncopyable/nonserializable; even a
  rejected or ambiguous attempt cannot reuse it. Independently precharge one
  logical Firestore read before rereading current control; require active epoch
  to match the block. Consume an existing precharged read credit only after
  this refresh, rechecking local stop and monotonic expiry. A valid hook still
  raises Disabled; diagnostic accepted is not an executable permit. Existing
  `providers/sdk.py` offline fence is unmodified. No live transport path.
- `test_platform_storage_wire_fence.py`: exact target binding, malformed and
  repeated SDK requests, control epoch/expiry changes, failed refresh reply,
  local stop, concurrent use, and real pinned Boto3/Botocore before-send hook
  with an independent fake-transport tripwire. No cloud I/O.
- `test_platform_storage_wire_emulator.py`: two additional opt-in acceptance
  scenarios for separate spawned processes on a shared local admission file
  with actual Firestore emulator, confirmed commit/lost reply, and SDK read
  fence/epoch refresh. Only dedicated synthetic demo-pfs projects, explicitly
  enabled IPv4 loopback emulator and anonymous credentials; no cloud secrets.
- [Independent admission authority proposal](PLATFORM_STORAGE_ADMISSION_AUTHORITY.md):
  conditional recommendation of SQLite-backed Cloudflare Durable Object on
  verified Workers Free, explicitly not deployed. Render Free local disk and
  free Key Value persistence are unsuitable. Realtime Database Spark remains
  an alternative. Ledger and other Firestore operations partition one total
  budget; no additive allowances. Keep ADR-0002 unchanged until confirmation.

### Decisions and limitations

This is PFS02B3A, a narrower offline acceptance increment, not completion of
PFS02B3. The wire refresh charges one logical read in the independently
preallocated allowance and requires at least two modeled reads per attempt
(one for refresh, one for other work). Actual RPC, authorization, metadata and
retry overhead require verified upper bounds; this minimum is not a measured
cost. A fully used 16-attempt block costs 6 allocation + 16 refresh logical
reads and 5 allocation writes, excluding other work. Existing block TTL and
stop latch remain. A stop after refresh and before an eventual socket send
cannot be ruled out; this module always denies actual transport. No live
capability, write/maintenance wire path, production authority, period reset,
physical release or user-facing route introduced. Domain authorization must
precede any eventual read. R2 cannot guarantee zero invoice by application
limits alone. No account or plan changes.

### Verification

- PFS02B2 published on GitHub; CI status as above. Prior checkpoint PFS02B1
  passed all five jobs. Existing test discovery includes both new modules;
  no dependency, lock, workflow or Taskfile changes.
- 61 passed, 3 skipped in isolated Python 3.13 contract fixture: 23 new
  wire tests plus 38 prior local admission/credit tests; three opt-in tests
  skipped (one existing credit integration and two new emulator scenarios).
  The SDK factory, domain.py and config.py match GitHub blob hashes
  8effd752da05b924172db6162473ed1c48d27bce,
  86834bd0e6021c86ff9c5c4f374e46f31cad9254 and
  e065623f0cd181593c22c17d9f9dc5df3ed1127b, respectively. Boto3 and Botocore
  1.43.18 are installed and actual SDK hooks executed. The remaining quota
  model/store fixture was reconstructed from prior packages and is NOT an
  exact full checkout. No HTTP transport was permitted. No actual emulator
  run, real R2 call or credential access. Owner must run targeted Ruff and
  tests in the actual branch. No full local task ci claim.
- External installer fixture and ZIP checks: see VERIFICATION.md in package.
  Ruff is unavailable in the package runtime. The new emulator acceptance
  tests are pending real local execution and may reveal SDK/runtime issues.

### Problems, unfinished tasks and next checkpoint

First run all four explicitly opted-in local emulator tests from the actual
locked backend (existing quota_firestore and quota_credits integration tests,
plus the two new wire emulator scenarios), with isolated loopback Firestore.
Record actual results and latest CI. PFS02B3B: confirm Workers Free account
status and authority architecture, implement/test an independently durable
bounded authority protocol (no deployment or paid activation until approved),
finalize per-attempt handling for PUT/DELETE/LIST and any retry path, measure
RPC overhead and budget partitions, and design verified rollover/recovery.
Production remains disabled if the evidence is insufficient. Continue the
same Draft PR #426; no merge until final PFS06 acceptance.

## PFS02B3B1 - 2026-12-16

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426, observed head
`08f03c04f8f769c738802cf444a9db9a3ce001a3` (PFS02B3A), eight feature commits.
Reviewed main `1fad5d0f0ee053ef072c62164e136fa7c87567bb` (#425 merged).
PR mergeable and no unresolved review threads at review time. PFS02B2 CI
49654617877 completed successfully (all five jobs). PFS02B3A CI 49802626579:
backend, project, Docker and RAG passed, frontend still running at the last
observation. No full-green claim for the latter. Owner reported
`PFS02B3A: EMULATOR ACCEPTANCE PASSED` after the corrected `--extra dev` command;
individual test counts/logs were not supplied. PFS02B3B1 is a package, not yet
published. Record its actual checkpoint SHA and CI after push.

### Implemented changes

- `reserved_wire.py`: immutable target fingerprint binds operation, account /
  jurisdiction endpoint, bucket, purpose, generated key and exact upload size /
  SHA-256; LIST binds prefix, page limit and exact opaque continuation token.
  Pinned SDK query shape includes encoding-type=url. Reject alternate method,
  event, authority, path, parameters, duplicate/unknown headers and retries.
  PUT permits only exact bounded bytes or SDK BytesIO at position zero, verifies
  SHA-256, Content-Length, WebP, STANDARD, If-None-Match=* and write metadata.
  DELETE accepts one immutable key, no version override, body or bypass headers.
  LIST is one bounded purpose-scoped page, no pagination loop.
- `OfflineReservedWireFence` validates the prepared request before claiming a
  durable reservation through the existing TransactionalQuotaLedger. Compare
  the confirmed claim with the exact expected record; independently charge one
  fresh control read, verify epoch and expiry, check local stop and the
  conservative monotonic deadline. One fence is single-use and PID-bound.
  Competing fences cannot confirm the same reservation twice. Invalid requests
  burn the local fence; unknown claim results remain charged. Even a valid hook
  raises Disabled before network dispatch; accepted is diagnostic only.
- `test_platform_storage_reserved_wire.py`: real pinned SDK hook tests with a
  transport tripwire; negative header/body/query/target cases; claim replay,
  competing fences, lost/failed claim replies, stop/epoch/expiry, fork and
  invalid inventory target. One opt-in emulator scenario covers all three
  operations with the existing loopback adapter and synthetic projects.

### Architecture decisions and limitations

No live provider factory or transport was added. The existing
`providers/sdk.py` offline fence and GET/HEAD credit contract remain unchanged.
The reserved-wire path models at least 10 logical Firestore reads and seven
writes per full operation (reserve 6/5, claim 2/1, refresh 1/0, close 1/1),
not verified billing measurements. The independent authority is charged before
actual transaction attempts. The offline path does not call finish or release
capacity: no actual provider result exists. Lifecycle/reconciliation must
resolve claimed/uncertain records explicitly. LIST has a proposed minimum
Render transfer allowance of 16 KiB plus 1 KiB per entry; this is not a proven
response bound. A live implementation must enforce wire response size, close
streams on errors, classify operations using verified pricing and account for
retry, timeout, TLS/redirect, SDK parser and other overhead. Domain authorization
and quota admission are separate; a target or reservation alone does not grant
resource access. Check-to-send races are not solved by this offline contract.

Split PFS02B3B into B1 (remaining offline wire operations) and B2 (distributed
admission authority prototype and integration). This prevents conflating the
wire acceptance result with a deployed, restart-safe global authority. The
conditional Workers Free Durable Object proposal remains unapproved for real
activation and its account/usage has not been verified. No new service, secret,
network route, dependency, paid feature, provisioning, reset, refund or physical
release. Keep the global hard stop at 90% of the 70% internal budget.

### Verification

- GitHub prior and current CI observations and Owner-reported emulator result
  as recorded above.
- New module and test file: 49 passed, 1 skipped on an isolated reconstructed
  contract fixture, Python 3.13. The real SDK factory matches GitHub blob
  8effd752da05b924172db6162473ed1c48d27bce and uses installed Boto3/Botocore
  1.43.18; four real SDK valid-hook cases and three no-hook cases reached the
  offline fence and zero reached HTTP transport. SQLite admission from the
  previous ZIP was used. Quota/store and test fixture dependencies were
  reconstructed, not the exact complete GitHub implementation. The new
  opt-in Firestore emulator test was collected/skipped, not run. Compile
  checks passed. See external VERIFICATION.md for scope and installer tests.
- Ruff is not installed here; Owner must format the two new Python files
  and run targeted tests in the real checkout with `uv run --locked --extra dev`.
  Existing backend/testpaths and CI include the new test module. No Taskfile,
  workflow, lock or dependency changes. No full local or current feature CI
  claim, no actual R2 requests or cloud configuration.

### Problems, unfinished tasks and next checkpoint

PFS02B3B2: verify this package on the actual branch (including the optional
new emulator case), complete PFS02B3A CI review and confirm the durable
production authority decision. Implement a bounded authenticated authority
protocol with explicit provisioned identity/period and tests for failed,
ambiguous, concurrent and restart cases; prove account-wide partition and
provider/downstream RPC ceilings. Real Workers/R2 account settings, shared
usage, credential protection, expiry and reset remain activation blockers.
If a zero-invoice boundary cannot be verified, keep storage disabled. Do not
confuse the offline tests with a live dispatcher. After authority and admission
gates, proceed to lifecycle PFS03; leave production disabled until PFS06.
Continue the same Draft PR #426, no merge yet.

## PFS02B3B2 - 2026-12-16

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426, observed head
`05890645a28cad4ec15d3cfeb5254b4cb8cebbb0` (PFS02B3B1), nine feature commits.
Reviewed main `1fad5d0f0ee053ef072c62164e136fa7c87567bb`. PR mergeable, no
unresolved review threads. Owner reported both `PFS02B3B1: OFFLINE ACCEPTANCE
PASSED` and `PFS02B3B1: EMULATOR ACCEPTANCE PASSED`; exact counts/logs were
not supplied. PFS02B3A run 49802626579 completed successfully (all five jobs).
PFS02B3B1 run 49804899099 completed successfully (all five jobs, verified
again before packaging). New checkpoint SHA/CI
pending Owner installation and push.

### Implemented changes

- `remote_admission.py`: provider-independent, authenticated one-attempt
  offline client for the existing transaction admission port. Strict canonical
  signed envelopes, fresh nonce, fixed authority/period/generation policy hash,
  exact request hash in response, bounded message, wall/monotonic expiry, PID
  fence, local stop latch on emergency attempt. No live HTTP or host wiring.
- `infra/cloudflare/platform-storage/admission.mjs`: candidate SQLite-backed
  Durable Object protocol core and disabled-by-default DO adapter. Fixed state,
  atomic counters and replay markers, commit sync before allow, finite ordinary
  and emergency allowances, no automatic creation/reset/refund. No Worker entry
  point, Wrangler configuration, public route or actual provisioning.
- `admission.test.mjs`, `test_platform_storage_remote_admission.py`: authenticated
  protocol, cross-language signature vector, concurrent quota, replay, stop,
  lost response, missing/corrupt state, invalid policy, expiry and failure tests.
- `infra/cloudflare/platform-storage/README.md`: protocol, limits, state and
  remaining deployment gates. `Taskfile.yml`: add Node test to existing
  `repo:check` (used by both `task ci` and the GitHub project job). Existing
  backend pytest discovery includes Python tests. No workflow or lock change.

### Architecture decisions and limitations

Conditional Workers Free SQLite-backed Durable Object is the candidate
independent authority; no actual account entitlement or deployment verified.
Prototype partitions the existing Firestore total pilot internal budget
2,000 reads / 500 writes: at most 1,000/250 for admission (hard stop 900/225),
leaving at most 900/225 hard allowance for other media work. Actual limits
may be smaller. Reserve emergency within hard stops. Separate internal
prototype authority-call budget defaults to 1,000/day, hard stop 900 including
emergency; maximum configurable internal 2,000. This bounds authenticated
state writes and nonce rows, NOT all provider calls: replay, rejection and
unauthenticated requests can still consume Workers/DO quota. Account-wide
availability and verified Workers Free no-paid operation are mandatory.
The reference DO uses synchronous KV inside `transactionSync` and `sync()`;
Cloudflare docs reviewed 2026-12-16. Local Node tests use a transactional storage
double, not a deployed DO or real workerd. Source is not runnable as a deployed
Worker without separately reviewed routing, binding, provisioning and config.
No real HTTP exchange, no deployment or R2 network path added. The Python
local stop is per instance if a remote stop never arrives; other instances
need an operator global shutdown mechanism. A successful admission is not
an executable wire permit. Clocks must be synchronized within the verified
window; unknown or delayed replies deny. No automatic billing reset, rollback
of counters, restore-from-old-snapshot or physical release. RPC multipliers,
provider/downstream budget accounting, generation binding and full wire
response bounds remain unverified. 90% of 70% R2 hard stop unchanged.

### Verification

- Owner-reported PFS02B3B1 local and emulator passes and GitHub observations
  recorded above. No full CI claim for the new checkpoint.
- 24 Python tests passed in Python 3.13 on an isolated contract fixture using
  the new client and previous local admission model, not the full checkout.
  11 Node tests passed in Node 22.16.0 with WebCrypto and a transactional
  storage double. Both languages verify the same synthetic HMAC vector.
  External interop fixture: actual Python client exchanged signed messages
  with the JavaScript core in distinct Node 22 processes over one local
  SQLite file; commit, replay denial and durable stop passed. This is not
  Cloudflare storage runtime acceptance. No real DO, Firestore or R2 requests
  or cloud credentials in this checkpoint.
- External installer fixture tests and ZIP integrity: see VERIFICATION.md.
  Ruff unavailable here; run targeted Ruff and tests with `--locked --extra dev`
  on the actual checkout. Node tests use built-in APIs and target existing
  Node 20 CI; local execution used Node 22, not the exact CI runtime.

### Problems, unfinished tasks and next checkpoint

Offline independent-authority prototype is ready for branch acceptance. Real
production authority requires verified Workers Free account, fixed binding,
separate explicit provisioning/period rollover, no-retry bounded authenticated
HTTP exchange, deployment/secret control, actual DO runtime tests and measured
quota partition. The platform is deliberately disabled; no new cloud service or
paid activation. Proceed to PFS03A offline file lifecycle and image validation
once this checkpoint is accepted, rather than waiting for live cloud access.
Keep all unresolved production-authority and transport gates in PFS06 release
acceptance; do not enable any live media path before they pass. Continue the
same Draft PR #426 and record actual CI/Owner results. No new PR or merge.

## PFS03A1 - 2026-12-16

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426, observed head
`338fd2002f19036eaa03e4075fa002412db72cdc` (PFS02B3B2), ten feature commits.
Reviewed main `1fad5d0f0ee053ef072c62164e136fa7c87567bb`. PR mergeable, no
unresolved review threads. Owner reported `PFS02B3B2: OFFLINE ACCEPTANCE PASSED`;
exact counts/logs were not supplied. PFS02B3B1 CI 49804899099 passed all five
jobs (previous verification). PFS02B3B2 CI 49807441614: backend, project,
Docker and RAG passed, frontend still running at last observation. This
checkpoint is an unpublished package. Record its actual SHA and CI next time.

### Implemented changes

- `offline_lifecycle.py`: executable, strictly in-memory reference using the
  existing `AssetRecord`, `OperationRecord`, `FileReference`, `FileVariant`
  and built-in `MemoryStorage`. No injected live provider. Bound the journal
  to 256 records, prepared payloads to at most eight variants and 4 MiB total.
  `PreparedVariant` is synthetic/prepared bytes, not an image validation result.
- Reservation predeclares all generated immutable object keys, expected sizes,
  SHA-256 and write identities before object I/O. Actor/project-scoped request
  key hash and content/scope fingerprint make begin idempotent; conflicting
  replay is denied. Original operation ID and revision are required for store;
  replay of a confirmed store never issues another PUT. The operation's
  reservation UUID is synthetic and cannot authorize quota or network I/O.
- Pair replacement of asset metadata and upload operation state advances both
  revision and fence under a process-local lock. Transition RESERVED ->
  PROCESSING -> STORED, then explicit matching reference -> READY. Only READY
  is readable by the test owner; digest is verified before returning bytes.
  No domain authorization grant, real attachment CAS or public projection.
- Failed or ambiguous writes retain all intended locators in UNCERTAIN (or
  PROCESSING if the metadata update is also unavailable). Explicit recovery
  verifies every planned object and content digest, never fills missing
  variants or retries PUT. A confirmed STORED commit with a lost response is
  replayable without I/O. No auto-publication after recovery.
- Deletion first commits DELETING with references removed; only known matching
  keys are deleted. Unknown/mismatched objects are not removed. Confirm
  absence, retain tombstone and original deletion revision, allow deliberate
  retry after a lost response. Expired records can still be recovered for
  cleanup and deleted, but never published/read. No quota refund/release.
- `test_platform_storage_offline_lifecycle.py`: 41 tests for happy path,
  idempotency, contention, partial writes, commit loss, expired recovery,
  cross-scope denial, invalid payload/reference, content corruption, revoke
  before delete and deletion retry. All payloads/identities synthetic.

### Architecture decisions and limitations

Split PFS03A into PFS03A1 (executable lifecycle state reference) and PFS03A2
(image processing). Pillow is not present in the published backend/uv.lock;
introduce it explicitly with a controlled lock update and tests in the next
checkpoint. This avoids silently installing an unlocked package or accepting
unvalidated uploads. The new module is intentionally not imported by app startup
or any router. A process-local lock serializes memory fake I/O only; do not
copy that pattern around real provider calls. Future production implementation
must use the existing transactional persistence contract with compare-and-set
fences, durable operation/idempotency index, planned locators, per-variant
quota admission and explicit recovery of uncertain results. Do not duplicate
business ACLs or treat the fake actor string, reference or reservation ID as
proof of permission. Multi-resource attachment uniqueness and revocation
belong to domain policy/transactions. No real durable file metadata, no image
decoder, upload endpoint, cloud request, refund, or period reset in PFS03A1.
The prior SDK network fence and disabled configuration remain unchanged.

### Verification

- Prior and current GitHub CI observations and Owner result are recorded above.
- 41 tests passed on Python 3.13.5 in an isolated fixture. The three imported
  existing modules were reconstructed byte-for-byte from the exact GitHub
  source; `git hash-object` matched published blobs for `domain.py`
  (86834bd0e6021c86ff9c5c4f374e46f31cad9254), `metadata.py`
  (e460157ab70a16e7e8d8e815b2cd917f5786bddd) and `providers/memory.py`
  (6253b70fc18cc7d83a7500f1c4a7ddb7ffe3a831). This is not the full repository
  or the locked Windows environment. No Firestore emulator or external I/O
  is required for these tests. No new dependencies or lock/Taskfile/CI changes.
  Existing `backend/tests` discovery covers the new test module. Run targeted
  Ruff and regression tests using `uv run --locked --extra dev` after install.
- External installer verification and ZIP checks: see VERIFICATION.md. No
  full local `task ci` claim. Full new checkpoint CI awaits Owner push.

### Problems, unfinished tasks and next checkpoint

PFS03A2: inspect current Pillow security/version and dependency resolution,
add a pinned/locked decoder dependency via controlled uv update; implement
bounded JPEG/PNG/WebP validation, no animation or metadata retention, EXIF
orientation, pixel/byte limits, server-side re-encoding and variant profiles.
Then PFS03B: durable metadata transaction adapter, domain-policy integration,
quota-gated lifecycle and gateway (disabled production). Real account-wide
budget, Workers Free DO runtime, network attempt accounting, verified rollover,
reconciliation, physical release and R2 activation remain PFS06 gates. Continue
one Draft PR #426, no merge or production activation yet.

## PFS03A2 - 2026-12-16

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426, observed head
`fe56d1ed472a1b8506bf26cfcc5620b271891e96` (PFS03A1), 11 feature commits.
Reviewed main `1fad5d0f0ee053ef072c62164e136fa7c87567bb`. PR mergeable; no
unresolved review threads. PFS02B3B2 run 49807441614 and PFS03A1 run
49812368146 completed successfully. Owner reported PFS03A1 offline acceptance
passed after fixing the oversized pytest parameter ID on Windows; the explicit
`oversized` ID is present in published test blob
`ca275c472f3e1307eb018a4886bda13919275390`. Exact final local test count was not
provided. PFS03A2 package not yet published; record actual SHA and CI next time.

### Implemented changes

- `image_processing.py`: synchronous offline image-only processor, immutable
  output bytes/dimensions/digest, fixed server-selected purpose profiles.
  JPEG/PNG/WebP magic and decoder agreement, max 4 MiB input, 16 million pixels,
  8192 maximum edge, bounded PNG and RIFF chunk parsing before decode. Reject
  APNG/animated WebP and other formats; verify and fully load; EXIF transpose,
  fresh RGB/RGBA pixel image, re-encode WebP without original metadata. Output
  RIFF chunks restricted to image/canvas/alpha. Preserve alpha; avatar center
  crop 256 square, other profiles preserve aspect ratio without upscaling.
  Bounded quality/size reduction attempts; reject if byte ceiling cannot be
  achieved. All variants returned together, no partial output. Single local
  nonblocking processing slot; release on success/failure. No cloud, storage
  mutation, public route, request body reader or startup integration.
- Account avatar 80 KiB and portrait 250 KiB; gallery thumb 60 KiB and display
  290 KiB; memories photo 800 KiB; room texture 500 KiB, dimensions as in spec.
  Proposed variant names fixed by purpose. Documents excluded. Outputs can be
  converted to the existing offline PreparedVariant contract by a trusted
  caller; no change to lifecycle or provider implementation in this stage.
- Add direct runtime dependency `pillow==13.0.0` to `backend/pyproject.toml`.
  Official PyPI and release notes reviewed 2026-12-16: stable 13.0.0 released
  2026-10-16, Python >=3.11. Use the current security release, not older local
  decoder. The actual lock must be generated by Owner with `uv lock` (no
  upgrade flags) and validated by external `check_lock.py`, then `uv sync
  --locked --extra dev`. No prebuilt or invented lock entries. The checker
  rejects any changed pre-existing package records except the two direct
  backend Pillow entries, unexpected resolution markers or registry, missing
  distribution records, and unexpected Pillow runtime dependencies.

### Decisions and limitations

No live feature activation. Native decoders are not a sandbox; process-local
concurrency is not a CPU/RAM/time guarantee or a cross-worker limit. Do not
expose this primitive to untrusted HTTP input until bounded ingress, verified
admission, worker isolation and production resource measurements are in place.
PNG compressed text/ICC metadata rejected conservatively to avoid decompression
of metadata; uncompressed metadata stripped. Color profiles are discarded, not
color-managed; some otherwise valid images may be rejected or change color.
The JPEG ending check is not a general polyglot detector; input is never
served or persisted and output is rebuilt from decoded pixels. Metadata
removal does not remove sensitive information visible in pixels. The processor
is not a malware scanner. Native libraries need security updates and a fresh
review before production. No quota policy changes or actual paid requests.

### Verification

- PFS03A1 GitHub CI and Owner result as above.
- 41 new Python tests passed on Python 3.13.5 / Pillow 12.3.0 in an isolated
  fixture; domain.py Git blob matches published
  `86834bd0e6021c86ff9c5c4f374e46f31cad9254`. Includes JPEG/PNG/WebP, all
  purpose profiles, EXIF orientation/GPS, XMP/ICC/IPTC marker removal, alpha,
  limits, corrupt/animated/unsupported inputs, preflight bombs, contention,
  bounded encoding, failure handling. Tests use explicit short IDs for large
  byte parameters. No cloud I/O. This is NOT acceptance of pinned Pillow
  13.0.0, full backend or Windows. The current environment cannot obtain that
  release from the package index; run actual locked tests on the worktree.
- `check_lock.py` and installer fixture tests are external helpers, not
  repository paths. Existing backend pytest discovery includes the new test
  module; no workflow or Taskfile change. Full CI and actual lock resolution
  are pending. Do not commit until the locked checks pass.
- References: https://pypi.org/project/pillow/13.0.0/ and
  https://pillow.readthedocs.io/en/stable/releasenotes/13.0.0.html

### Problems, unfinished tasks and next checkpoint

After accepted lock and local/remote tests, PFS03B: durable metadata schema and
transaction adapter, operation idempotency and revision fences, domain policy,
quota-gated ingress and authenticated gateway, with real emulator acceptance.
No live R2/DO activation until PFS06 and verified account-wide cost, wire
transport, processing isolation, recovery/rollover and reconciliation gates.
Continue same Draft PR #426. No merge, new PR or squash yet.

## PFS03B1 - 2026-12-16

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426, observed head
`e9a61c52369a543eb59be6ff691c703b1f3c9748` (PFS03A2), 12 feature commits.
Reviewed main `1fad5d0f0ee053ef072c62164e136fa7c87567bb`. PR mergeable; no
unresolved review threads. Owner reported `PFS03A2: OFFLINE ACCEPTANCE PASSED`;
individual counts/logs not supplied. GitHub lock comparison against PFS03A1
shows only Pillow 13.0.0 added, with the direct backend dependency record
modified; no existing package records removed or otherwise changed. PFS03A1
CI 49812368146 passed all five jobs. PFS03A2 run 49821045915: backend,
project, Docker and RAG passed; frontend pending at last observation.
PFS03B1 is a local package; record actual checkpoint SHA after push.

### Implemented changes

- `metadata_journal.py`: host-owned internal metadata transaction contract
  over the existing `Transactions` and `TransactionAdmission` ports. Use
  three documents (`platform_storage_assets`, `platform_storage_operations`,
  `platform_storage_requests`) with strict schema version and bounded arrays.
  One atomic begin creates an asset, upload operation and actor/project-scoped
  idempotency index (3 reads/3 writes). Replay compares a canonical fingerprint
  of logical scope, input image dimensions/digests/sizes, storage alias,
  policy version, expiration and stable operation reservation ID. Preserve
  original IDs and keys; conflicting requests denied. No raw image data stored.
- `ImagePlan` retains width/height and bounded output descriptors. `JournalEntry`
  uses the existing `AssetRecord` and `OperationRecord` and requires matching
  identities, timestamps, revision/fence, state and planned variants. The
  immutable object locator fingerprint lives in the operation document and
  is checked against asset variants (corruption detection, not authentication).
  All metadata decoding fails closed on malformed records. Read by asset or
  operation uses 2 reads. A state transition uses 2 reads/2 writes and compares
  the complete expected pair, not only its revision number. Mandatory upstream
  admission precedes every attempted transaction, including replay and denial.
- RESERVED -> PROCESSING claim is one-time; lost commit responses cannot
  grant another claim. A trusted caller can record verified STORED outcomes,
  publish a matching domain reference, mark UNCERTAIN, revoke references before
  deletion, and record confirmed absence of the exact planned objects. Never
  remove plans on ambiguous outcome; keep tombstone and request index after
  deletion. Reject expired publish/claim and stale fences. Unlike the local
  memory fake, do not revoke/delete PROCESSING or UNCERTAIN until a separate
  distributed reconciliation protocol proves writer quiescence. No automatic
  recovery, additional PUT, listing, storage I/O, or quota release.
- `test_platform_storage_metadata_journal.py`: atomic rollback, ambiguous
  commit, idempotent replay, concurrent begin/claim, stale records, mismatched
  references/descriptors, corrupted documents and finite admission. Two opt-in
  real Firestore emulator cases (new clients, complete state lifecycle and lost
  reply after committed claim). Existing `infra/firebase/firestore.rules`
  denies all client reads/writes; no rule or configuration changes.

### Architecture decisions and limitations

Split PFS03B into B1 (metadata persistence contract) and B2 (domain policy,
quota-gated service and authenticated gateway). B1 does not execute actual
provider operations, accept HTTP input, or wire into app startup. All inputs,
including timestamps, descriptors, storage aliases, reservation UUID and
claimed verification/absence evidence, are internal test/service parameters,
not proof of authorization, payment admission, image validation or real
object existence. A future service must obtain them from verified policy,
image processor, durable quota/attempt records, server time and provider
outcomes. One upload operation reservation UUID is a correlation identity;
per-variant provider attempt reservations and full ingress accounting still
need integration. Server snapshot expiry, cross-worker recovery/lease fencing,
resource-slot uniqueness/domain CAS and external-domain attachment saga,
audit and safe cleanup remain gates. A missing index cannot be distinguished
from a first request without external recovery evidence; protect against
manual deletion/restore of durable state and do not prune tombstones/indexes
until a verified retention protocol exists. Hashes detect inconsistent
records, not malicious changes by privileged database writers. No global
budget increase: metadata/auth must use a separate bounded partition of the
same existing total budget (not the independent quota ledger's allowance
again). The stated read/write bounds are logical document operations; retry,
RPC and billing measurements are still required. No production Firestore
client, new cloud configuration, live transport, or actual R2/DO activation.

### Verification

- GitHub and Owner acceptance observations above. New CI pending push.
- 48 passing tests and 2 opt-in emulator tests collected/skipped in isolated
  Python 3.13.5 fixture. `domain.py` and `metadata.py` Git blob SHA match
  published `86834bd0e6021c86ff9c5c4f374e46f31cad9254` and
  `e460157ab70a16e7e8d8e815b2cd917f5786bddd`. The imported transaction
  port types were extracted from the published `quota_store.py` interface;
  the complete repo, locked Firestore SDK and actual emulator were not run in
  this runtime. The test store is a serializable in-memory fixture, not
  durable Firestore evidence. No network calls. Owner must run actual locked
  tests and both emulator cases. Ruff unavailable here.
- Installer fixture results and package integrity in external VERIFICATION.md.
  No dependency, lock, Taskfile or workflow changes. Existing pytest testpaths
  include the new test module, with emulator tests opt-in only.

### Problems, unfinished tasks and next checkpoint

PFS03B2: implement a bounded internal service orchestration with explicit
verified actor and resource policy; pre-admit ingress and metadata work;
prepare image plans from PFS03A2; tie each immutable variant to durable
per-attempt quota records; consume provider permits only in a governed offline
contract; resolve ambiguous state without retries. Then authenticated API
and bounded gateway (still disabled). Actual DO runtime, verified free-plan
account budgets, SDK RPC/response ceilings, stop races, decoder isolation,
rollover/recovery, reconciliation and activation remain PFS06 blockers.
Continue the existing Draft PR #426. No new PR or merge.

## PFS03B2A - 2026-12-16

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426, observed head
`4bf285d570aecf2fe4b4c143a770022353ffc393` (PFS03B1), 13 commits.
Reviewed main `1fad5d0f0ee053ef072c62164e136fa7c87567bb`. PR mergeable,
no unresolved review threads. PFS03A2 CI 49821045915 and PFS03B1 CI
49823576442 completed successfully. Owner emulator acceptance of PFS03B1
has not been independently confirmed. Package not pushed; resolve its
actual SHA and CI in the next checkpoint.

### Implemented changes

- `offline_upload_service.py`: compose the published image processor,
  metadata journal, quota ledger and exact MemoryStorage provider for
  self-account uploads only. Fixed server-side scope `host/account/<uid>`,
  injected offline identity verifier, deny shared `demo-member`, finite
  local ingress allowance before identity verification and body loading,
  single nonblocking upload slot per service. The loader is a trusted
  fixture callback, not an HTTP body limit or production auth adapter.
- Process images before metadata begin; the stable request UUID is a
  correlation ID, never an admission permit. Every planned immutable
  variant uses its unique attempt UUID, digest, size and scope in a
  separate quota reservation and confirmed one-time claim. No PUT on
  unknown claim, no retries or refunds. Each returned descriptor must
  match the exact memory provider's stored bytes; only all confirmed
  variants can commit STORED. Repeated confirmed requests return a minimal
  receipt, not provider locator or UID. Lost outcomes remain charged and
  PROCESSING/UNCERTAIN until reconciliation; stale CAS cannot overwrite a
  confirmed STORED commit. Identity is rechecked at key steps.
- New integration tests use the actual repository image, transactional
  quota and metadata classes over a serializable document test double,
  with admission, quota stop, replay, contention and lost-reply cases.
  No new dependencies, locks, Taskfile or workflow changes; backend pytest
  discovery includes the new test module.

### Architecture decisions and limitations

Split PFS03B2 into A (offline upload orchestration) and B (authorized
read/revoke/delete and gateway boundary). `host` is the proposed internal
account quota namespace, not a new portfolio project or a grant. No domain
attachment, READY publication, user-facing route or runtime wiring here.
The exact MemoryStorage type is required; do not replace it with R2. The
injected verifier/transaction ports are trusted test contracts; they are not
proof of actual Firebase verification or emulator isolation. The offline
request allowance charges maximum input bytes and request count, but does not
establish durable ingress, real auth RPC/CPU/egress bounds or global limits.
Per-attempt quota uses synthetic transfer overhead and the existing 9-read,
7-write logical minimum for quota transactions. Independent transaction
admission remains mandatory for all actual journal/ledger RPC attempts and
must partition, not duplicate, the overall production budget. No policy
ceiling raised. The provider fence is still the earlier offline prototype;
no live transport or production admission is introduced. Do not use this
service as a production security boundary. No expiry/retention or physical
release added. A failure before any PUT may still conservatively block the
asset; recovery must verify writer quiescence and actual evidence.

### Verification

- GitHub status and exact source contracts inspected at the control SHA.
- New Python modules compile. Three isolated runtime checks of the actual
  ingress class passed (concurrency, invalid limits, byte exhaustion).
  Twenty expected pytest integration cases (17 test functions, one with four
  parameters) and Ruff must be executed by Owner. The package environment cannot fetch a full checkout
  or obtain the locked dependencies. No full integration PASS is claimed.
- Six disposable Git installer scenarios passed. Archive validation is
  recorded in external VERIFICATION.md.
  No cloud calls, credentials, activation, or remote writes performed.

### Problems, unfinished work and next checkpoint

Confirm PFS03B1 emulator results and run new PFS03B2A focused integration
and regression tests; record actual CI. Then PFS03B2B: current identity and
resource authorization for status/read, READY-only reads, quota-bound GET,
revocation before deletion, exact absence evidence and bounded HTTP adapter
with deny-by-default wiring. Do not attach or publish account media without
the PFS05 domain CAS/legacy fallback. Real wire fence and DO runtime,
independent total account budget, RPC and transfer measurement, decoder
isolation, reconciliation, rollover and production activation remain gates.
Continue one Draft PR #426. No new PR, squash or merge.

## PFS03B2B - 2026-12-16

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426. Observed PFS03B2A head
`d9ded595506b770c09bcfff7d3915c7b129bcd9b`, Owner offline acceptance and
CI run 49829966867 passed. Owner reported successful main synchronization.
Observed synchronized head `265e13008d9bb4870cb6e34a3097553d4355b5f3`,
15 commits, current base `b46eb2b359cc41ae5c448269f4a3dc43a817c689` (#427),
mergeable, CI run 49842738410 passed. The merge preserves both storage
admission and SamePlace room UX checks. Package not yet pushed; record its
actual checkpoint SHA and CI at the next stage. PFS03B1 emulator acceptance
remains unconfirmed separately from normal CI.

### Implemented changes

- `offline_file_service.py`: self-account status, READY-only reads, explicit
  current reference-policy verification, bounded complete-object read and
  SHA-256 check, repeated identity and revision checks before and after GET.
  No hidden HEAD for GET. Every fake-provider GET, HEAD and DELETE consumes
  an independent matching quota reservation and one-time confirmed claim.
  Unknown/expired claims and failed authorization do not dispatch; unknown
  outcomes retain charges. Strict MemoryStorage type fence.
- Revoke transaction before deletion; no deletion from PROCESSING/UNCERTAIN.
  Confirm exact metadata before removing a known object, verify absence
  with admitted HEAD, preserve DELETING on failure, tombstone only after
  complete absence evidence. Explicit retry is allowed; no automatic retry
  or physical-byte refund. Concurrent stale metadata transitions fail closed.
- `offline_gateway.py`: unmounted FastAPI router factory for isolated tests.
  Status, WebP GET, DELETE and optional raw image POST with bounded ASGI
  stream, media-type/length checks, deadline, idempotency key and sanitized
  error mapping. No body read before the upload service's finite ingress
  admission and trusted identity check. No-store and nosniff headers;
  no direct URL, provider locator, UID or secret in successful responses.
  No module-global router, host startup registration or live credentials.
- Two targeted test modules exercise the actual published journal/quota/image
  components with the earlier serializable transaction fixture. No new
  dependencies, Taskfile or workflow changes; backend pytest discovery applies.

### Decisions and limitations

This is still offline, not a production security or financial boundary. The
injected identity and reference policy are test contracts, not real Firebase
identity or profile authorization. Synthetic READY fixtures do not attach
media to an actual profile. No publication route or automatic attachment.
The gateway is mounted only in explicitly constructed test apps. No cookie
or BFF integration, actual proxy/server limits, distributed read/delete
fencing, bounded native decoder worker or provider wire activation. Request
header validation precedes service ingress admission in the isolated HTTP
adapter; production must independently meter all ingress including rejected
requests. Account attachment/replacement and legacy fallback remain PFS05.
Revocation prevents later reads; bytes already returned cannot be recalled.
Offline deletion does not release storage quota; production reconciliation
and a proven absence/release protocol are required. HEAD/DELETE maintenance
can be denied when its independent budgets are exhausted. No safety ceiling
increased. Synthetic downstream estimates are not measured billable bounds.

### Verification

- Source contracts and published upload fixture inspected at synchronized HEAD.
- New Python sources compile; 12 isolated runtime smoke tests passed with
  contract doubles for journal, quota and image processing, and local
  FastAPI/Pillow dependencies. These do not establish actual transactional
  integration or locked-version compatibility. New targeted test modules
  must run with the Owner's real checkout and locked environment. Ruff was
  not available in the package environment.
- External package installer acceptance and checksum results are documented
  in VERIFICATION.md. No live R2, DO, Firebase or billing operations, no remote
  writes, no new PR. Full CI on new head remains pending.

### Problems, unfinished work and next checkpoint

Run targeted read/delete/gateway and upload regression tests, push to existing
Draft PR #426, verify CI and update the ledger. If successful, PFS04 starts
with bounded reconciliation/usage projections and conservative governor
controls; do not release physical storage bytes without verified accounting
and distributed quiescence. Real admission authority, rollout controls,
period transitions, recovery, actual downstream measurements and cloud
activation remain separate gates. Before PFS05 integrate actual domain
profile authorization, CAS, legacy fallback and bounded production ingress.
Do not mark PFS06 complete or enable production storage until all applicable
gates are proven. Keep one Draft PR; no squash or merge yet.

## PFS04A - 2026-12-16

### Branch and control commit

`feat/platform-file-storage`, existing Draft PR #426, head
`9ceec88fb4725f7060676852bf8abb077ccfa35e` (16 commits), base
`b46eb2b359cc41ae5c448269f4a3dc43a817c689` (#427), mergeable at review.
Owner reported PFS03B2B OFFLINE ACCEPTANCE PASSED. The checkpoint is published;
CI run 49849120623 was in progress at the last inspection. No unresolved review
threads observed. PFS04A package not pushed; record its actual SHA and CI at
next checkpoint. PFS03B1 opt-in emulator acceptance remains unconfirmed.

### Implemented changes

- `offline_reconciliation.py`: bounded operator-only diagnostic audit for the
  exact MemoryStorage provider and account purpose. Each invocation consumes
  finite offline ingress; the injected operator verifier is a trusted test
  authorization contract, not real Owner authentication. Each LIST has an
  independent matching reservation, one-time confirmed claim, expiry check,
  operator recheck and confirmed finish. No automatic retries or refunds.
  At most two 16-object pages, up to 16 explicitly selected asset UUIDs and
  48 journal lookups (at most 96 logical metadata reads, independently
  admitted). Validate the fake's canonical keys, ordered unique entries,
  sizes and continuation; malformed pages fail closed. No hidden HEAD/GET.
- Discover candidate asset IDs from listed objects and requested diagnostic
  IDs. Compare immutable planned keys and sizes with current journal pairs;
  flag unknown assets, unexpected objects, size discrepancies, scope
  conflicts, pending states and selected/observed missing variants. Never
  infer missing variants from a truncated inventory. The report exposes
  aggregate counts/bytes only, no UIDs or object locators.
- `usage` reads control and the full global budget snapshot in a single
  independently admitted, read-only two-document transaction, including
  stopped control. All required counters must exist and pass epoch/schema
  validation; no inferred zero. Report charged usage, internal budget and
  existing 90% hard-stop per metric/window. A diagnostic alert includes
  observed bytes above charged storage. No change to policy ceilings.
- `test_platform_storage_offline_reconciliation.py`: unit and transaction
  fixture regression coverage, including lost claims/close, quota refusal,
  revocation, malformed inventory and truncated pages. Existing backend
  pytest discovery covers this module; no Taskfile/dependency changes.

### Architecture decisions and limitations

PFS04 is split into A (diagnostic inventory and usage), B (durable reconciliation,
safe release protocol and stop controls) and C (metrics/Owner UI). PFS04A is
read-only with respect to files, metadata and quota reductions; LIST attempts
still increase the existing charged counters. Usage/journal transactions and
all auth/ingress overhead require a separately bounded partition of the same
account budget. The scan covers only the first two pages of one fake bucket;
no cross-store consistent snapshot or complete metadata scan exists. A terminal
LIST page means traversal ended, not proof of absence or completeness. Assets
with no observed objects and no explicitly selected ID are not discoverable.
Matching sizes are not digest evidence. A false `needs_review` does not prove
integrity or authorize a release. No automatic cleanup, counter decrement,
new credit issuance, runtime stop action, account-wide provider inventory,
R2/DO traffic or real billing verification. Future resumable bounded scans,
writer fencing, durable evidence retention and independent release authority
are required. The existing tombstone loses variant locators: future release
proof must preserve immutable attempt identities before tombstoning, and
legacy tombstones cannot be treated as sufficient evidence to re-credit.
Conservative over-accounting is preferable to unsafe release.

### Verification

- PFS03B2B Owner local acceptance and GitHub head confirmed; latest CI pending
  at inspection. No new remote writes made.
- 15 new unit cases passed with exact published `domain.py` (blob
  `86834bd0e6021c86ff9c5c4f374e46f31cad9254`) and `providers/memory.py`
  (blob `6253b70fc18cc7d83a7500f1c4a7ddb7ffe3a831`), other imported quota and
  journal contracts represented by test doubles. Five additional isolated
  audit smoke cases passed. The 15 new integration cases use the published
  upload fixture and real journal/quota classes when run in the repository;
  those have not run in this runtime. Ruff and locked dependencies require
  Owner local execution. Syntax, ZIP checksums and installer fixture results
  recorded externally. No full CI or live cloud tests claimed.

### Problems, unfinished work and next checkpoint

Run Ruff and focused audit/upload/file-service tests, push to PR #426 and
verify CI. PFS04B must first design a durable release receipt and cross-worker
quiescence proof with atomic idempotency, preserving all variant identities
before tombstoning; if proof is unavailable, keep bytes charged. Add explicit
bounded scan continuation and stop/epoch controls; prove no counter decreases
from stale/incomplete inventory, ambiguous outcomes or period transitions.
PFS04C adds metrics and unmounted Owner controls. No production activation;
real provider wire, independent account budgets, Firebase identity, decoder
isolation, deployment limits and PFS05 profile CAS remain open gates.
Continue existing Draft PR #426; no new PR or merge.

## PFS04B1 - 2026-12-16

### Branch and control commit

`feat/platform-file-storage`, Draft PR #426. Observed published PFS04A head
`53c428dcfb588afd56ebde9481dadf67d8858512` (17 commits), mergeable with base
`b46eb2b359cc41ae5c448269f4a3dc43a817c689`. Owner offline acceptance passed;
GitHub CI run 49851449884 passed. Package not pushed; record actual checkpoint
SHA and CI at the next stage. PFS03B1 optional emulator acceptance remains
unconfirmed separately from standard CI.

### Implemented changes

- Preserve the complete pre-delete journal pair in a separate immutable
  `platform_storage_deletion_receipts/<asset_uuid>` document in the same
  transaction that commits the DELETED tombstone. Retain all immutable
  attempt identities, variant sizes, digests, storage locators and operation
  fences; do not copy object bytes. No changes to the existing asset schema
  or external projection. Receipt creation uses read-before-write and refuses
  an existing receipt. The final delete transition now costs three logical
  document reads and three writes (formerly two and two), independently
  admitted; no provider operation or quota reduction here.
- Internal `get_deletion_plan` reads the current asset/operation and receipt
  in one admitted three-read transaction. Decode and validate the historical
  pair and reconstruct the terminal transition to compare the entire current
  tombstone. Missing, corrupt, stale or foreign records fail closed. Legacy
  tombstones without receipts remain readable as tombstones but cannot be
  treated as release evidence. No new HTTP or admin endpoint.
- Extend existing journal tests for the new document and costs, restart/lost
  response, aborted commit, receipt collision, missing/corrupt receipt and
  competing finalization. Extend existing opt-in emulator lifecycle check
  and cleanup to include the receipt. No new dependencies or CI registration.

### Decisions and limitations

Split PFS04B into B1 (durable deletion receipt) and B2 (release/stop protocol).
A historical plan is NOT proof of actual physical absence, settled PUT
reservation or distributed writer quiescence. Existing offline delete caller
asserts absence, but this is not externally verified production evidence.
Neither this receipt nor a diagnostic LIST can release quota, authorize a
provider call or enable storage. Do not release usage on the basis of the
receipt alone. All counters, safety ceilings and provider fences unchanged.
Receipt contains internal metadata only; restrict access to server maintenance
and define retention before production. Its preservation extends metadata
retention; do not expose it in profile/UI or log it. No legacy backfill.

### Verification

- GitHub source contracts, prior CI and Owner offline acceptance verified.
- Installer uses exact baseline anchors and three-way merge, preserving
  non-conflicting updates and refusing collisions. Package validation results
  recorded in external VERIFICATION.md. Original repository cannot be cloned
  in package runtime; actual Ruff, pytest and emulator checks remain pending.
- New targeted cases use the existing serializable transaction test fixture.
  The modified emulator test requires explicit local opt-in. No live provider
  calls, credentials, deployment changes or remote writes made.

### Problems, unfinished work and next checkpoint

PFS04B2: design and test durable accounting release linked to exact original
PUT reservations and authenticated provider absence evidence, with cross-worker
quiescence, all scope counters, atomic once-only release and epoch/period
fences. Keep charges if any required proof is unavailable. Review existing
transactional stop and DO authority together, before allowing admission after
reconciliation. Add bounded scan continuation, then PFS04C metrics and UI.
Real provider wire activation, Firebase identity, profile CAS and downstream
budget measurements remain open. Continue the same Draft PR #426; no merge.

## PFS04B2A - 2026-12-17

### Branch and control commit

Existing Draft PR #426, branch `feat/platform-file-storage`. Observed published
PFS04B1 head `6713dc254ef20d37e06959a3b1969f4cdb8f8292` (18 commits),
base `b46eb2b359cc41ae5c448269f4a3dc43a817c689`, mergeable. Owner offline
acceptance and GitHub CI run 49896953446 passed (the prior Docker Hub
authentication failure was recovered by CI; no Docker change is part of this
package). No new PR, deployment or remote code write. PFS04B2A package not
pushed; record actual head and CI at the next checkpoint. PFS03B1 optional
emulator acceptance remains unconfirmed.

### Implemented scope

- Share the immutable v1 PUT request constructor between account upload and
  release, including exact attempt UUID, owner/project/purpose scope, byte
  count, digest, operation, transfer cost and request fingerprint.
- Extract a three-read historical deletion-plan validator for use inside an
  independently admitted transaction; preserve existing journal behavior and
  entry/receipt schemas.
- `offline_quota_release.py`: operator-only diagnostic preparation and an
  unmounted, offline release reference. One six-read transaction checks active
  control, current DELETED pair, historical receipt and both exact original
  FINISHED PUT reservations, current generation/billing/daily identity, host
  account scope, provider and complete avatar/portrait variant set. Candidate
  bytes or a matching digest are NOT release proof. Deny missing, old-period,
  corrupt, unsettled, unsupported or partial history.
- An independently authorized **synthetic test verifier** must affirm
  authenticated evidence of exact permanent absence and cross-worker no-rewrite
  quiescence in the original exclusive namespace. No verifier is shipped or
  enabled by default; no provider calls, user-facing route or background job.
- A separate six-read/five-write transaction rechecks the entire control and
  nonregressing snapshot time, then reads the immutable per-asset marker and
  all four scope documents. Decrement only physical storage bytes in global,
  project, user and purpose counters, using all original charge coverage and
  underflow checks; write the four scopes and one marker atomically. Operation,
  transfer, Firestore and maintenance counters never decrease. Marker binds
  namespace, asset, epoch, complete evidence binding digest, opaque proof
  digest and amount; never stores raw tokens, signatures or locators. Explicit
  replay of the same proof returns the confirmed marker without another
  decrement; conflicts, stopped control, uncertain replies and failures fail
  closed. No automatic retry, refund, zero-initialization or release on LIST.
- Both transactions use the existing independent admission port, preserving
  the current maximum of six reads/five writes per transaction. A successful
  logical release attempt costs 12 reads/five writes plus independently
  budgeted operator and proof authority work. This is not a measured RPC cap
  or an additional Firestore partition.

### Safety decisions and production gates

Split PFS04B2 into A (bounded atomic accounting reference and proof boundary)
and B (coordinated stop and bounded scan continuation). The reference only
matches the existing offline host-account MemoryStorage journal/reservations.
It accepts synthetic proofs in tests; no real absence authority exists.
A process-local MemoryStorage miss, terminal LIST, metadata receipt, elapsed
permit, or FINISHED reservation alone is NOT enough to prove permanent absence
or exclusive namespace identity. The actual provider, globally enforced
no-rewrite writer fence, issuer authentication, proof acquisition, identity
and independently measured budgets are still mandatory before real release.

The two bounded transactions deliberately rely on immutable DELETED pairs,
deletion receipts and FINISHED reservation records between preparation and
commit, and no same-epoch reset/rollback. Existing application writers enforce
these transitions. Before production, prove the invariant for all processes,
IAM writers, migrations and recovery operations, or extend the independently
admitted atomic transaction to reread the complete evidence and all scopes.
Permanent release markers and referenced terminal records must not be pruned,
overwritten, or restored inconsistently. Retention/backup/period carry-forward
policy still needs approval; reclaiming cross-epoch storage remains blocked.
A compromised or incorrectly wired verifier, privileged in-place mutation,
or counter rollback is outside the offline reference guarantee. No provider
invoice guarantee and no production release permission.

The existing `TransactionalQuotaLedger.stop()` uses emergency admission before
writing Firestore enabled=false. SQLite and remote admission latch their own
stop independently; a lost authority reply can leave Firestore enabled, and a
lost Firestore reply may conceal a committed stop. Do not treat either local
latch or an ambiguous response as confirmation of both durable stop controls.
Release checks active control at preparation and commit and consumes ordinary
admission; it never clears stop or re-enables operations. PFS04B2B must expose
only bounded, explicit stop status and account for emergency budget and
in-flight permits. No automatic restart.

### Verification

- 18 new stdlib unittest scenarios executed using the actual published Python
  quota, journal, image and upload/delete code and existing serializable
  transaction fixture. The four direct published regression functions for
  journal lifecycle, concurrent receipt finalization, concurrent begin and
  upload integration passed. Pytest was unavailable in the preparation runtime;
  an import-only decorator shim allowed existing fixture modules to load.
  These results are not a run of the locked pytest suite.
- Cases include valid synthetic release in all scopes with another asset
  retained, same-proof replay, competing workers, missing/corrupt history,
  wrong/missing/uncertain PUT, wrong namespace/evidence, cost denial, lost
  prepare/commit replies, aborted commit, scope corruption/underflow, control
  changes, operator revocation, and issuer outage. No live provider or Firebase
  I/O. Syntax and Git patch applicability checked. Owner local Ruff, full
  focused storage pytest and repository hygiene checks remain the next gate.

### Next checkpoint

PFS04B2B: bounded continuation with suffix-only coverage semantics and
coordinated stop diagnostics/authority failure tests. PFS04C: metrics and
unmounted Owner controls. PFS05 profile integration and PFS06 isolated provider
acceptance remain open. Real proof authority, global quiescence, safe
cross-period retention, roll-forward and measured budget verification are
separate release blockers. Continue the same Draft PR #426; no merge.


## PFS04B2B - 2026-12-17

Branch `feat/platform-file-storage`, draft PR #426. Published control commit
`40cedc33ac6dd3e91782df7ab49d1560163b772c`, CI run 50103735078 passed.
Owner confirmed local HEAD and origin match; only an untracked emulator
`firestore-debug.log` prevented the previous installer. Main #428 reviewed:
31 paths since the merge base, including Taskfile and SamePlace UX; none
overlap this checkpoint. Synchronize current remote refs before applying.

- Add explicit authority-unknown / control-unknown / both-acknowledged
  stop results. One emergency admission then at most one control transaction;
  neither ambiguous result grants permission. Existing stop() still fails
  closed. Operator-only offline stop has its own finite ingress allowance.
- Bounded inventory continuation uses only canonical internal MemoryStorage
  key cursors, fresh reservations, and two pages per invocation. A terminal
  suffix cannot mark earlier variants missing or certify full coverage.
  Diagnostic cursor stays internal. No re-credit or background scan.
- Ignore the root emulator log; do not touch tracked logs or other user files.

Verification: 9 new unittest cases passed against exact source transaction
fixtures (including actual SQLite latch and response loss); no locked pytest
or real provider I/O. Existing CI includes backend pytest discovery.
The installer must run Ruff, the focused storage regression suite and
repository hygiene before publishing. No automatic restart, in-flight
quiescence proof or real distributed admission. Acknowledged means only
that the two contracts acknowledged; authority budget may be exhausted.
Next: PFS04C, then PFS05 and PFS06A within the same package.

## PFS04C - 2026-12-17

Branch feat/platform-file-storage, Draft PR #426. Control is the PFS04B2B
checkpoint in this same bundle, based on published 40cedc3. Full SHA and CI
for this bundle are unknown until Owner install and push.

- Unmounted Owner administration router exposes explicit usage, bounded
  reconciliation dry-run and emergency stop acknowledgement. Fixed error
  mapping, no-store responses, no continuation keys, UIDs or provider
  locators in projections; unknown is never zero or a successful stop.
  No reload loop, background scans, restart, or quota-increase endpoint.
- Explicitly registered Prometheus request counter uses fixed action and
  outcome labels, never UID, asset, key or raw error. Scrape does not run
  transactions. No live registry wiring or cloud measurements.
- Owner-only /settings/storage connects to the existing Settings navigation
  and independently checks the authenticated Owner server-side. It presents
  the disabled state and policy, not fabricated live counter values. No
  storage network calls or interactive stop/restart in the deployed page.
- Extend the existing emulator-only frontend test for non-Owner navigation
  and direct access; add offline HTTP and counter regression tests.

Verification: 7 new HTTP/projection unittest cases passed with actual offline
services and available FastAPI/TestClient; Prometheus dependency and the
locked frontend/backend suites are unavailable in this runtime. The bundle
installer runs the locked storage tests, targeted ESLint and TypeScript
checks. The browser identity acceptance remains separate emulator opt-in.
No actual admin routes mounted, no deployment, no remote writes. Real
operator authentication, bounded project usage reads, durable audit retention,
downstream budgets and live metrics remain preactivation gates.
Next: profile atomic attachment and legacy preservation.

## PFS05 - 2026-12-17

Same branch and Draft PR #426. Control is the PFS04C checkpoint in this
bundle; published baseline remains 40cedc3. Local checkpoint SHA and CI
will be resolved after install and push.

- Offline shared transaction port links a STORED host/account asset owned
  by the verified actor to the existing portfolio_lab_profiles document,
  using its safe-integer revision and immutable avatar_storage pointer.
  New publication, prior reference revocation and profile CAS share one
  transaction (at most six reads/five writes). Detach uses at most three
  reads/three writes. All reads precede writes; no provider I/O or refund.
- Reuse the journal's pure validated transition construction; existing CAS
  methods retain their transaction/receipt responsibilities. Refuse stale,
  foreign, expired, malformed, incomplete or stopped attachment targets.
  Repeated authorized reads recheck the current domain pointer.
- Existing Next.js profile POST preserves only a valid server-read pointer
  on a name-only edit, not on an uploaded replacement or source change.
  No new client field or route contract; legacy photo projection remains the
  only deployed read path. A disappearing pointer denies future offline
  reads even if the journal still says READY. Do not auto-delete stale media.
- Existing profile/provider avatars, account directory and SamePlace
  projections are unchanged; no mass migration, no public/provider URL.

Verification: nine new unittest cases passed against the published transaction
fixture, including concurrent attachment, stale CAS, ambiguous commit,
replacement, detach, legacy invalidation and unauthorized owner. Together
with PFS04B2B/PFS04C HTTP and PFS04B2A release, 43 unittest cases passed.
The frontend pure contract is also in normal Playwright discovery; actual
locked lint, TS and browser checks remain installer/CI gates.

Limitations: this is an offline journal/domain reference and safe legacy
writer bridge, NOT real Firebase authorization or a live profile upload
replacement. Before mounting, verify all legacy/admin account writers and
merges, actual atomic identity/admission guard and reader policy, native
decoder limits, cross-process revoke/delete races and retention; account
admission read may need a separate architecture decision to preserve the
six-read ceiling. No profile reference from untrusted clients is accepted.
Existing avatars remain used even when an offline link exists. Deployed
legacy uploads continue to follow the current profile service.
Next: PFS06A isolated pilot plan and preflight; real acceptance remains open.

## PFS06A - 2026-12-17

Branch feat/platform-file-storage, Draft PR #426. Previous PFS05 checkpoint
in this consolidated package; published baseline 40cedc3 (CI 50103735078
passed). No new remote changes or GitHub tests have been launched here.
Main #428 was reviewed and the installer merges current origin/main using
ordinary Git, without force push or modifying other feature branches.

- Passive pilot preflight validates complete budgets for every existing
  metric/window, nonnegative bounded integer amounts, fresh proposal timestamps,
  remaining allowance after other workloads, 70% allocation and 90% hard
  stop, and existing ceilings. Rejects production, missing, duplicated,
  expired or inadequate proposals. A consistent proposal NEVER authorizes
  provider I/O or activation. Actual account measurements are not supplied.
- [R2 isolated pilot runbook](../runbooks/PLATFORM_FILE_STORAGE_R2_PILOT.md)
  records all mandatory pre-activation gates and rollback. No live client,
  Worker deployment, actual bucket, secrets, provider calls or paid service.
- Four logical package commits, one normal push after focused locked backend
  tests, Ruff, frontend targeted lint/typecheck and repo hygiene. Full CI
  on GitHub is pending. Installer preserves nonconflicting main changes,
  isolated staging and test worktree; diagnostics stay outside repository.

Verification: seven new stdlib preflight checks plus 43 earlier unittest
scenarios passed in this preparation runtime (published fixture modules
loaded through an import-only pytest shim). Eight pure TypeScript legacy
pointer assertions passed on available Node.js. Locked pytest, Ruff,
Prometheus, SDK, and host frontend dependencies are not available here; the
installer runs tests with the project's locked dependencies. No complete
CI or emulator acceptance claim. Twelve isolated Git installer scenarios passed (patch/checksum, nonconflicting
main integration, conflicting main, failure, retry, local edit and remote
advance); actual Windows launcher execution remains unverified. Details in
external VERIFICATION.md. Control commit identifiers for the four changes
are assigned by the actual installer; record published SHA and CI next.

Unfinished: PFS06B is blocked; the runbook requires actual globally
exclusive authority/transport, independently measured account budgets,
Firebase identity and host mount, profile/domain writer audit, decoder
isolation, retention/rollover/recovery, and real provider acceptance.
PFS04C live usage/controls and PFS05 live upload/portrait serving therefore
remain intentionally unwired. Do not mark the entire storage feature as
production-ready. Next: review the consolidated install report and remote
CI, then continue the first unproven live admission/transport gate in this
same Draft PR. No squash or merge yet.

## PFS06B1A - 2026-12-17

Branch feat/platform-file-storage, Draft PR #426. Published control commit
768da0813dae6c23c6a8c79d2d14a8c3cf67694e; CI run 50173122585 completed
successfully, main 2b2cd494585cb194f947322c9b1e33aae53cef3d, mergeable
when inspected. The prior consolidated package local report recorded 563
passed, 7 skipped, 25 subtests passed, Ruff and frontend checks passed.
The prior installer pushed and fast-forwarded the original branch but
reported a Windows temporary worktree cleanup failure after publication.

- Add an explicit development-only Worker entry and SQLite Durable Object
  adapter, fixed dev HTTPS origin and singleton object mapping. Authenticate
  and bound request body before obtaining the DO stub, recheck inside the DO.
- Separate one-time signed bootstrap (distinct operator key) and ordinary
  admission. State and provision marker commit together before acknowledgement;
  both must exist for admission. Mode change, replacement policy or new ID
  cannot select another object or reset counters. No automatic initialization
  of missing state, refill, recovery or rollover.
- Supply a review-only Wrangler configuration with routes/previews disabled,
  authority off, and no R2 binding. Add Node regressions to existing
  task repo:check, which runs in task ci.

Verification in preparation workspace: 18 Node checks passed (11 previous,
7 new), including fixed namespace, separate keys, concurrent bootstrap,
lost reply, missing state/marker, hard stop and emergency reserve. Tests use
synthetic signatures and a transactional runtime double. Not actual
Cloudflare acceptance. Provider-level cost of ingress, denied/replayed
requests, backend row/CPU overhead, and namespace/restore exclusivity are
still unproven. No deployment, account setup or real provider operations.
Next: one-attempt dev HTTPS adapter with strict response validation.

## PFS06B1B - 2026-12-17

Branch feat/platform-file-storage, Draft PR #426. Control remains published
768da0813dae6c23c6a8c79d2d14a8c3cf67694e (GitHub CI 50173122585 green).
PFS06B1A and this checkpoint are in one two-commit package; actual new SHA
and remote checks must be recorded after the Owner's install/push.

- Implement an opt-in, dev-only synchronous adapter to the existing
  RemoteTransactionAdmission port via bounded async HTTPS, using the
  already locked httpx dependency. Fixed Worker origin and path, TLS
  verification, no environment proxy, redirect or application retry;
  validate signed outgoing request and bound response before accepting
  the exact request-bound, unexpired signed reply.
- Enforce finite per-process ordinary/emergency attempt allowances, a
  nonblocking single-call gate, process fence, an overall async timeout
  and a monotonic final deadline. An attempted emergency stop latches local
  ordinary admission even on lost delivery. Unknown outcomes remain spent. Bootstrap
  uses a separate client/path/key and permits only one attempt per instance.
  No environment wiring, general network endpoint, R2 access, or host mount.
- Existing CI collects new backend tests; Node CI explicitly includes the
  new Worker suite. Improve installer launcher Python executable resolution
  and report successful publication separately from temp cleanup warnings.

Verification: 11 new Python unittest checks passed using httpx MockTransport
(available httpx 0.28.1), including existing RemoteTransactionAdmission,
exact origin, redirect/HTTP error and framing rejection, bounded stream,
timeout, lost reply, fork/concurrency, local budgets and bootstrap. Three
additional disposable loopback TLS checks against a synthetic HTTPS server
passed: default rejection of an untrusted cert, verified TLS with a test CA,
and no redirect follow. No actual cloud network or account change. Node
suite 18/18 passed. Locked pytest and Ruff still need the Owner installer;
full CI and real emulator/provider tests are not claimed.

Known limitations: OS DNS/cancellation cleanup can outlast the async deadline;
late responses are rejected but a strict OS-level execution bound is not
proved. Mock DO storage does not measure real provider costs; authenticated
denials and unauthenticated Worker ingress may consume account capacity.
External namespace deletion/rollback, other workloads, re-provisioning
and true provider-side R2 spending stop are not solved. No live profile,
Owner route, provider transport or rollover is enabled. Cloudflare budget
alerts do not enforce a hard stop. Keep PLATFORM_STORAGE_ENABLED=false.
Next checkpoint: PFS06B1C isolated real control-plane acceptance only after
verified account/plan and explicit approval, as recorded in the R2 pilot
runbook. Then PFS06B2 wire/admission, followed by live host/profile, retention,
security and R2 acceptance. No new PR, squash or merge yet.

## PFS06B1C - 2026-12-18

Branch feat/platform-file-storage, Draft PR #426, published control commit
ef54047ae34a1c72bf3fba341e0c45536d17af05. GitHub CI run 50179772294 succeeded;
main 2b2cd494585cb194f947322c9b1e33aae53cef3d at preparation.

The Owner's isolated control-plane report
platform-file-storage-pilot-20261218-005610-485.txt recorded PASS:
Node protocol tests; Wrangler and single SQLite DO binding; signed bootstrap;
wrong HMAC and replay denial; three ordinary writes and fourth denial;
redeploy preserves the limit; eight ordinary reads and ninth denial;
emergency stop and no reuse of emergency reserve. Cleanup returned the
Worker to off, disabled its ingress and previews, and removed active keys.
The temporary management API token was separately revoked. No R2
activation, public binding, R2 credentials, production or paid subscription
was added by this pilot.

Dashboard inspection showed 15 Worker requests, zero Worker errors and
P90 CPU 3 ms for the selected window. The Durable Object metrics still
displayed zero requests/rows/duration/storage despite the successful
functional checks: metric reporting/accounting is unresolved, not proof of
zero usage. Redeployment is not proof of actual DO eviction and restoration.
Provider charge ceilings, ingress including denied traffic, lost live reply
and account-wide rollover/recovery remain unverified. The functional smoke
is accepted, not the full financial or production acceptance. Preserve the
disabled state and do not recreate the provisioned namespace.

Next: PFS06B2A synthetic media-wire integration with the existing admission
and reservation fences. R2 remains disabled.

## PFS06B2A - 2026-12-18

Branch feat/platform-file-storage, Draft PR #426, reviewed published control
commit ef54047ae34a1c72bf3fba341e0c45536d17af05. The PFS06B1C evidence and
PFS06B2A code are packaged as separate logical commits with one push only
after local checks; actual commit IDs and remote CI are pending installation.

- Add an explicitly synthetic-only bounded exchange inside the existing
  GET/HEAD credit and PUT/DELETE/LIST durable reservation fences. The
  fixed fixture connection and exact HTTPX MockTransport are mandatory.
  The existing SDK deny hook still raises even on successful simulation.
  No application entry point or real socket transport is added.
- Snapshot and revalidate the first-attempt signed SDK envelope against
  the exact target, body, digest, length and immutable-write constraints;
  reserve the full estimated application envelope before any exchange.
  Reject changed framing, compressed or prebuffered responses, redirect,
  malformed/mismatched metadata, oversized, partial or excessive chunks.
  Bound the overall async exchange by the remaining monotonic lease
  and three seconds. Preserve already consumed budgets even on denial
  or unknown response. Return diagnostics (status, sizes, digest) only;
  never media bytes, inventory, finalization or a refund.
- Exercise independently signed remote admission using a synthetic
  request/reply fixture. This is not another live control-plane test.
  Existing SDK test coverage is extended to all five operations with
  an independent socket tripwire.

Preparation verification: eight new unittest methods passed (including
multiple parameterized fault subcases), one locked SDK method skipped
because boto3/botocore are absent here. Eleven existing authority HTTPS
unittest methods and eighteen Node control-plane tests passed. Fixture
imports use the existing import-only pytest shim; no locked pytest or Ruff
claim. Python compile and diff checks passed. The installer runs Ruff and
the existing collected platform storage tests using the pinned dependencies
before committing/publishing. No cloud calls, live Firestore, activation or
production checks. Full GitHub task ci remains pending.

Limitations: this exchange estimates application bytes, not TLS, network
or provider billable bytes. The synthetic LIST envelope is not a validated
inventory page. The mock handler is trusted local test code, not a security
sandbox. Cancellation/OS cleanup and provider processing may exceed a
client deadline; rejecting a late reply does not undo work. A stop may race
an already admitted operation. There is still no live data transport,
provider cost proof, lifecycle closure, production host/profile integration,
account-safe rollover or deployment approval.

Next: first reconcile the actual CI and locked SDK acceptance. PFS06B2B
must resolve the charge model and live one-attempt transport/result contract
before any R2 activation; the remaining PFS04C/PFS05 runtime routes, profile
and storage rollout depend on these gates. Preserve PLATFORM_STORAGE_ENABLED
=false and STORAGE_ALLOW_PAID_USAGE=false. No squash or merge yet.

## PFS06B2B - 2026-12-18

Branch feat/platform-file-storage, Draft PR #426. Published control SHA
35a202805acf844a9c3d66f61031abc206b23eda; GitHub CI run 50200625382
completed successfully, main 2b2cd494585cb194f947322c9b1e33aae53cef3d,
PR open, draft and mergeable at inspection. The actual Ruff-formatted
published source blobs were used for the new patches. Four logical
commits are supplied in one package; their published IDs and full CI
are pending installation.

- PFS06B2B1: review a fixed one-object (up to 64 KiB), six-attempt
  scenario (conditional create, HEAD, GET, one-page LIST, DELETE,
  separately admitted absence check) in advance, including cleanup,
  stop, durable credit allocation and a conservative application
  envelope. Enforce 70% allocation and 90% internal hard stop against
  all proposed metric/window headroom. R2 Standard free allowances
  remain 10 GB-month, 1M Class A and 10M Class B. Model all admitted
  attempts including conditional-write failure and negative HEAD; never
  subtract deleted bytes from this short scenario. Also review the
  independent authority's ordinary and emergency counters, multiplied
  Firestore read/write costs, global partition, current fixed period,
  evidence freshness and competing call allowance. Budget 30 ordinary
  authority calls plus one emergency stop for the proposed schedule.
  The absence path is conservatively costed as a full reserved operation
  because its actual wire admission and proof still require design.
  The arithmetic does not reserve real quotas, permit traffic or prove
  the supplied evidence or provider billing. No preflight result enables I/O.
- PFS06B2B2: validate the bounded S3 ListObjectsV2 response for the exact
  bucket, purpose prefix, page size, count and opaque request cursor.
  Reject unknown XML structure, DTD, non-UTF-8, duplicated or foreign
  keys, invalid sizes, non-Standard objects and repeating/missing
  continuation. A valid page is only an inventory observation, never
  absence proof or permission to release storage. Unexpected valid
  provider extensions or foreign objects fail closed for investigation.
- PFS06B2B3: execute the admitted synthetic envelope over actual IPv4
  loopback HTTPS in addition to MockTransport. Exact fixture SDK target,
  one socket attempt, TLS peer/hostname verification with an ephemeral
  test trust anchor, no environment proxy, redirect or retry. Only
  127.0.0.1 can be dialled; no provider DNS or real credential/configuration
  is used. Add locked-SDK socket tripwire tests and exercise success,
  untrusted certificate, redirect, oversized response, other destination
  and replay. The mandatory SDK network-deny hook and all quota-state
  retention rules remain enabled; no real provider transport factory,
  live settlement or host route is added.
- PFS06B2B4: record acceptance boundaries, current pricing/accounting
  assumptions and remaining release gates in this ledger and the runbook.

Preparation checks: five new pilot-scenario unittest methods, four
authority-partition methods, five inventory-parser methods and four local
TLS methods passed. Existing wire-exchange methods: eight passed.
Two actual locked-SDK tests (one existing/one new) skipped here because
boto3/botocore and locked environment are not installed. The GitHub
published uv.lock includes cryptography 50.0.2, used for temporary TLS
certificates in the test. Certificate and key are generated per fixture
in a disposable local directory and never committed. Fixture imports
use an import-only pytest shim; installer performs real locked Ruff
and pytest before committing/pushing. No provider requests, account
changes, deployment, R2 subscription or production activation.

Engineering boundary: local socket validation is real, but TLS
frames, SDK/transport internal overhead, Cloudflare row/CPU/ingress
costs, Render and Vercel accounting, independent verification of
account-wide headroom and provider-side hard spending stop remain
unproven. The response parser is intentionally narrow; it must be
checked against actual provider response schemas before any live
route. No synthetic observation can close a durable real reservation
or release bytes. No automatic period reset or recovery. An emergency
stop may prevent cleanup and cannot undo an already dispatched request.

Next checkpoint: verify locked targeted checks and the full remote
CI for this package. Proceed with actual host/Firebase authorization
and profile writer/CAS audit (PFS05 runtime preparation) and the
PFS04C runtime Owner contract without enabling any live storage routes.
Before a real media dispatch path or isolated R2 test is accepted,
resolve the account-wide spending boundary, lifecycle closure/absence,
provider billing and authority evidence gates in the runbook. If
zero paid usage is an absolute condition and no provider-side hard
stop can be established, choose an explicitly approved free-only
alternative or keep R2 disabled; do not treat a billing alert or
a conservative estimate as a guarantee. Keep Draft PR #426 open.

## PFS05H / PFS04CH - 2026-12-18

Branch `feat/platform-file-storage`, Draft PR #426. Published control SHA
`bf2121f910b010536a4b7eafdde5c2cac35048e7`; GitHub CI run 50204317874
completed successfully, main `2b2cd494585cb194f947322c9b1e33aae53cef3d`.
PR remains open, draft and mergeable at inspection. The actual published
host source blobs were used for this package. Four logical commits are
prepared for one push; new published commit IDs and remote CI are pending.

- PFS05H1: add an unmounted host identity adapter using the existing
  verified Firebase token/session, revocation and durable admission checks.
  Reject duplicate/malformed credentials and non-personal/reserved UIDs.
  Require the configured, pinned Owner UID separately for administration:
  the legacy `require_owner_identity` alias is admission-aware and is not
  a strict Owner-only predicate. The new adapter is not a storage permit
  and must follow a bounded ingress and budget gate on any future route.
- PFS05H2: audit real writers to `portfolio_lab_profiles`. Self-profile
  saves formerly replaced the entire document; the Owner Preferans alias
  and directory organization writers already merge disjoint fields (the
  latter has its own revision). Self-edit now writes a field allowlist in
  the existing transaction, preserves unrelated and administrative fields,
  checks current safe-integer revision and current legacy WebP fallback,
  retains a valid dormant pointer without rewriting it and explicitly
  deletes an invalidated pointer only when present. Reject client-supplied
  pointers by ignoring them as before. Provider-specific photo selection
  checks the Auth subject against the transaction's active identity record.
  This also removes unnecessary profile pre-reads for ordinary edits and
  applies the existing Firebase quota-error circuit to the transaction.
  No change to the GET projection, SamePlace roster or account/photo display
  format. Firebase Auth and Firestore do not share a cross-service transaction.
- PFS04CH: extend the existing pinned-Owner settings page with an explicit
  disabled release contract, policy limits, unknown usage and account state,
  and separate release blockers. No live status call, polling, stop button,
  activation, restart, or new storage API. Unknown is not zero.
- PFS-H-DOCS: record the API contract, real profile writer audit, limitations
  and next release gate in this ledger and the provider pilot runbook.

Preparation verification: seven new backend unittest methods passed against
the actual host admission policy using synthetic SDK claims/admission records.
Eight independent Node assertions/test cases passed against the actual pure
TypeScript profile and Owner readiness helpers. Eight repository checker
regressions, Python compile, Git diff validation and 13 disposable Git
installer scenarios passed (test commands mocked for installer scenarios). The new Playwright contract specs are part of the existing
frontend E2E collection; the new backend test is collected by pytest. A
local-demo-only Firebase emulator profile transaction scenario is added to the
existing optional account-settings suite. The locked Python and frontend dependency installations are unavailable
in this preparation environment;
the installer runs those targeted locked checks before any push. The emulator
scenario itself is not executed by the installer or by default non-emulator CI;
run it with the existing isolated Lab emulator harness before live attachment
integration. No provider or live Firebase calls, credential creation, hosting
changes, R2 activation, paid subscription or production deployment.

Remaining constraints: host identity is necessary, never sufficient for a
storage action. Existing legacy profile removal does not coordinate a real asset
journal; that joint transaction and lifecycle closure remain release blockers.
The Owner page reports code policy, not external service state. No live
provider usage, billing guarantees, account-safe rollover, or in-flight
quiescence are established. The requested 90% hard stop is a policy over
the 70% internal allocation, not an independently enforced provider ceiling.
New commits remain in the same Draft PR after targeted and remote CI.

Next checkpoint: confirm this package's remote CI and the isolated real
profile transaction contract; then resolve provider-side financial safety,
complete durable grouped reservation and authenticated absence/closure,
and decide whether a financially safe pilot can be run. Keep R2 and live
storage routes disabled; if the strict no-paid condition cannot be met,
obtain separate approval for a free-only alternative. No squash or merge yet.

## PFS05I + PFS06C + PFS06D — combined acceptance and release gate

Branch: `feat/platform-file-storage`, Draft PR #426. Reviewed published
baseline: `add151a8172063252d1281fe5db8cdd822e8220d`;
GitHub CI run 50262702896 completed successfully; reviewed main:
`2b2cd494585cb194f947322c9b1e33aae53cef3d`. PR was draft, open and mergeable
at inspection. New checkpoint commit IDs are determined by the installer
after formatting and integrating current main. The installation report
records the resulting exact head; new published head and remote CI are
pending at package preparation.

- PFS05I: strengthen the existing local Firebase emulator profile scenario.
  Exercise concurrent same-revision updates (one success, one conflict),
  preservation of unrelated and server-owned fields, invalid current photo
  fallback rejection without mutation, and dormant pointer invalidation on
  legacy photo removal. Require the explicit demo project and loopback
  endpoints, never a live account. This does not attach a real managed asset.
- PFS06C: add an isolated durable group reference over the existing
  transaction repository. All six operations including maintenance and
  extra lifecycle overhead must fit all scopes together or nothing is
  reserved. A separate independent allowance remains mandatory for all
  repository operations. Replay does not double charge, renew leases or
  produce a normal provider permit. Stop, time/epoch checks, quarantine,
  bounded claims and fixture-authenticated closure fail closed. Closure
  never frees counters. This is not a production provider adapter.
- PFS06D: official R2 pricing and spending-management documentation
  reviewed on 2026-12-18. R2 zero-spend provider boundary is not verified;
  activation is blocked. Distinguish this decision from unknown account
  state in the pinned Owner view. Keep the existing activation denial,
  no new public or live provider routes, no credentials and no subscription.
  Detailed financial evidence and remaining gates are in
  `docs/runbooks/PLATFORM_FILE_STORAGE_R2_PILOT.md`, section 10.

Preparation verification: ten group test functions executed directly
against the published serializable document fixture (pytest import shim,
not the locked pytest suite). The installer gates the single push on
targeted locked Ruff/pytest, frontend contract checks, lint/typecheck,
the explicitly isolated real Firebase profile scenario (must execute and
pass, not skip), and the new focused Firestore emulator group test.
Dependency installation and actual emulator/browser execution were not
available in the package preparation environment; those results and the
new GitHub CI result remain pending. The standard CI collects the normal
unit and frontend contract specs; the opt-in emulator proofs are mandatory
in this local installer, not claimed as default CI execution. Nine direct
Node readiness assertions and thirteen disposable repository installer
scenarios (mocked test commands) passed. No real cloud account was accessed.

Open: real managed-avatar attachment and joint lifecycle transaction,
exclusive live authority, bounded production dispatch and independently
observed real absence, provider-side financial boundary. Do not merge or
activate solely on green tests. Next checkpoint: verify the exact published
head and GitHub CI for this package, review the local emulator report,
then determine a financially acceptable provider/deployment decision with
the Owner before any live pilot. No automatic provider migration.

## PFS07A + PFS07B — R2 decision and synthetic protocol acceptance (2026-12-18)

Branch: `feat/platform-file-storage`, Draft PR #426. Published control
commit: `f8f17696dd4c074d43dd174a77b619ac3a53e143`; GitHub Actions
run 50332439726 succeeded, reviewed main
`2b2cd494585cb194f947322c9b1e33aae53cef3d`.
Incoming package checkpoints: PFS07A and PFS07B. The installer records
the exact commit IDs after Ruff and main integration in the Downloads
report; do not treat local preparation commits as published commits.

Previous acceptance: the user's local report of 2026-12-18 records
10 group tests, 103 regression tests, one real local Firestore group test,
one profile CAS browser test, frontend contracts, Ruff/ESLint/typecheck,
and eight Cyrillic checker tests passing. Final hygiene alone failed on
Next dev's generated untracked frontend/AGENTS.md. The checked commits
were subsequently published and remote CI was green. This checkpoint
does not run Next dev or repeat the unrelated browser CAS scenario.
No tracked AGENTS.md is modified; unrelated local edits/logs are preserved.

- PFS07A: Owner chose R2 with explicitly accepted residual billing risk
  (option C). The release decision and Owner readiness contract now
  describe the selected provider rather than promising a zero invoice.
  The target remains zero expenditure, 70% of verified remaining free
  allowance, hard stop at 90% of that internal allocation. Both runtime
  activation and intentional paid usage remain false. No provider account
  access or resource creation was approved or performed.
- PFS07B: wire-bound complete group cost review, durable one-time
  reservation, claim refresh without extension, all-or-stop signed six-step
  synthetic runner, bounded status/header/body/inventory validation,
  exactly one observation per admitted step and no refund. It rejects
  real credentials and transports, does not mount an application route,
  does not serve a photo, and cannot seal a wire-bound group with a
  synthetic absence proof. Existing offline group binding/closure remains
  compatible. A missing HEAD is only a point-in-time observation.

Verification during package preparation: five direct non-SDK test
functions passed (budget review and denial, refresh/closure, strict
response checks, wrong target/transport); ten existing group functions
passed; nine runner fault/success cases passed when using a deliberately
substituted fixture envelope (not an SDK-signature test). The complete six-step
sequence also passed over actual isolated TLS with that substituted envelope.
Ten direct TypeScript readiness assertions, eight Cyrillic checker tests,
Python compilation and tracked diff checks passed. The complete locked SDK, pytest,
Ruff, frontend dependencies and local Firebase emulator are unavailable
in this preparation environment. Installer mandates the new pytest cases
(including independent signature verification and all-six TLS acceptance),
the targeted regression suite, frontend contract/lint/typecheck,
one non-skipped local-demo Firestore signed-group acceptance and
repository hygiene before a single non-force push. No live provider or
production call has been made. New local installer/remote CI are pending.

Unfinished: verify new published head and remote CI; construct and
independently review the actual dev-only dispatch/authority deployment
and real provider evidence (PFS07C); establish exclusive writer
quiescence, safe absence settlement, account-wide and downstream
billing evidence, bounded ingress and operator recovery. Live managed
profile attachment/delivery and production release remain separate gates.
Do not merge this Draft PR or enable storage/paid usage solely because
tests pass. Next: PFS07C review from the first incomplete live prerequisite
after PFS07A/B acceptance. No subscription, bucket, token, Worker or
real request without separate approval.

## PFS07B-TLS — CodeQL fixture protocol clarification (2026-12-18)

Branch: `feat/platform-file-storage`, Draft PR #426. Reviewed published
control commit: `7db1f5c8bb495ee1366611d42948ac5bf8005c31`, including
main `3cdd0b89ca1999ca927034b2d35c550ae9b01ff4` (PR #429). GitHub
CI run 50379940979 succeeded after main integration. The previous
run 50377053642 had 4415 backend passes and 27 skips; only its RAG checkout
failed due to inability to connect to GitHub, before RAG tests ran.

CodeQL alert #21 (`py/insecure-protocol`, discussion_r4982628364) flags
TLS 1.0/1.1 in the loopback test server. Inspection found an existing
explicit TLS 1.2 minimum on the instance-held server context. The likely
issue is static analysis of the split creation/configuration/use across
methods. Configure a fresh server context in the same local scope as
the socket wrapper and assert its TLS 1.2 floor. Add a real loopback
TLS 1.2 handshake with certificate pinning. This changes only the test
fixture, not the production adapter, provider credentials, activation
flags or quotas. No warning suppression or downgrade. The client-side
fixture continues to use its existing explicit minimum and trust anchor.

Preparation: five TLS fixture unittest methods passed using the local
reference dependencies; one locked SDK test skipped because boto3 is
unavailable here. Python compilation and patch checks passed. The owner
installer requires locked Ruff and the loopback and signed-pilot pytest
suites before one push. Re-run CodeQL on the actual published commit;
only that scan can establish whether alert #21 has cleared. Do not
manually dismiss the alert as fixed based on local tests. The actual
new checkpoint SHA is recorded in the installer report. New local
installer and remote CodeQL/CI status remain pending.

Next: verify the published checkpoint, green CI and CodeQL result,
then resume PFS07C review. No live Cloudflare R2 operations or paid
activation in this checkpoint.

## PFS07C1 + PFS07C2 — dev activation intake and inert wire candidate (2026-12-18)

Branch: `feat/platform-file-storage`, Draft PR #426. Reviewed published
control SHA: `d67dc277c724ecd2f3835a44730650a1c7c81056`; reviewed main
`3cdd0b89ca1999ca927034b2d35c550ae9b01ff4`. CI run 50390160968
completed successfully; CodeQL discussion_r4982628364 was resolved and
outdated. The previous local signed-emulator gate was part of the successful
auto-push path; its individual local report was not independently reviewed.
New checkpoint SHAs and local/remote results are pending at preparation;
the installer logs both exact commits and the tested/pushed head.

- PFS07C1: read-only Cloudflare Billing > Subscriptions inspection showed
  Workers Free as the only active product. R2 subscription is not active
  on the observed screen. A user-token list appeared empty; account-token
  state is unverified. No checkout, subscription, bucket, credential,
  deployment, data request or account mutation performed. No account or
  payment identifiers persisted. The new typed evidence contract requires
  explicit status for every gate, shares a short fresh evidence window,
  binds the dev scope, exact group and authority, and recomputes complete
  group and emergency budgets. Unknown is not zero or approved.
- PFS07C2: review candidate for the canonical private development bucket
  `platform-storage-dev-pilot`, isolated scope and fixed synthetic WebP.
  Reuse the signed-envelope implementation, preserve the fixture target
  and transport fences. Require exact account, bucket, credential identity,
  jurisdiction, target/plan and reviewed authority. Prepare six offline
  envelopes and a strict TLS/connection policy, without constructing a
  live HTTP transport/client. The live send seam unconditionally denies.
  No production or profile routes, settings, deployments or quotas changed.

Preparation: five evidence tests and two candidate denial/TLS policy tests
executed directly against the local reference modules with the import-only
pytest shim. Four existing signed-pilot non-signer checks and ten group
checks executed directly; sixteen existing budget unittest cases passed.
The fixed WebP decoded as 2x2; Python compile, exact-blob patch application,
eight repository checker tests and scoped Cyrillic hygiene passed. A
disposable Git simulation with stubbed test commands verified that a
second-stage failure does not push, a successful run creates two commits
with one push, and an unrelated untracked log is preserved. Locked Botocore
signer, complete pytest and Ruff are not available in the preparation workspace; the installer requires all new
locked tests (including actual signed candidate), existing six-step
signature/TLS, budget and group regression tests, and repository hygiene.
No test or installer enables actual R2. The installer uses one disposable
worktree, integrates current main, formats/tests each checkpoint, records
two separate commits, and pushes once only if gates pass. Unrelated local
changes are preserved. New remote CI is pending.

Open blockers: actual R2 subscription, private bucket and scoped credential;
verified account-wide and downstream resource evidence including lag and
competing consumers; actual exclusive durable authority and transaction
path, bounded ingress, real transport dispatch and independent quiescence/
absence proof. The observed dashboard gives no evidence of full headroom.
The Owner approved the offline C1/C2 preparation, not activation. Next:
confirm published control SHA and CI; review runbook sections 13-14, obtain
separate Owner approval for subscription/resource setup under PFS07C3, and
do not dispatch until every independent live gate is closed. No squash or
merge yet; managed profile integration and production remain separate.

## PFS07C3 — R2 subscription and private EU dev bucket (2026-12-22)

Branch: `feat/platform-file-storage`, Draft PR #426. Published control SHA
`02adccc5d4834ddb077bb01f779134ebf7c6ad14`; GitHub CI run 50394020653
completed successfully (Docker, Frontend, Backend, Project and RAG).
Reviewed current main `42d6631b899b33ef5dc873c2551b7d440d16e023`;
branch is behind main and mergeable at inspection. Merge current main
in the isolated storage worktree before applying this checkpoint and
running locked checks. The previous C1/C2 local installer report has
not been independently inspected. The new control SHA is determined
by installation and push, not the preparation workspace.

### Observed account setup

- The Owner separately authorized R2 subscription activation while retaining
  the free-tier target and expressly accepted the prior residual billing
  risk. The Owner completed checkout; the account R2 Overview on 2026-12-22
  showed an active R2 service, no buckets, 0 B storage, zero Class A and
  Class B operations, and $0.00 billable usage for the displayed current
  period. The displayed account usage period was December 22 to January 22.
  These are dashboard observations, not independently verified limits,
  historical peaks or real-time accounting. Do not hardcode period dates
  from this snapshot. Workers Free was the only subscription before R2
  addition; no Workers Paid upgrade or other plan change was performed.
- Created only the dedicated empty `platform-storage-dev-pilot` bucket,
  Standard storage, jurisdiction European Union (EU). The jurisdiction
  choice is deliberately pinned for the dev pilot; no actual user photos.
  Bucket Objects/Settings showed 0 B and public access Disabled, no
  custom domain, public development URL disabled, no CORS policy, no
  bucket locks. The provider's default 7-day incomplete multipart abort
  rule remains enabled; it is unrelated to token expiry and cannot delete
  a completed object from the fixed single-PUT pilot. Multipart is forbidden.
  Event notifications require Workers Paid and are not enabled.
  The EU jurisdiction disables Cloudflare R2 Data Access Logs; plan
  first-party bounded audit events and external evidence, not provider
  access logs as a prerequisite that cannot be satisfied.
- R2 Account API Tokens and User API Tokens lists both showed no tokens.
  No R2 S3 token issued and no prior token was refreshed or reused. This
  does not prove the absence of every account-level management capability.
  The previous control-plane management token was reported revoked in
  PFS06B1C; no access error specific to a current R2 token has occurred.
  The user requested a seven-day key lifetime and expiry diagnosis.
  Defer token issuance until the live gate is ready, to avoid expiry
  before use. No secret, raw key ID, account or payment identifier stored
  in this repository. No S3 test send, file upload, provider object
  deletion, Worker deployment, production activation or profile change.

### PFS07C3 preparation: credential window contract

- Pin only the dev pilot evidence to jurisdiction `eu` and its exact
  target binding; do not change the general R2 adapter or production
  location configuration. Require a typed credential window with matching
  target binding, issuance and expiry milliseconds, maximum 7-day
  lifetime, issuance before/equal to evidence capture and expiry at
  least 60 seconds after the evidence deadline. An absent, malformed,
  wrong-target, not-yet-valid, expired or near-expiry window blocks the
  scoped credential gate even if asserted OBSERVED. A valid window does
  not supersede UNKNOWN scope evidence. The reported window status is
  non-secret diagnostic information, not a live issuer attestation.
- The inert signer candidate denies before signing when the window is
  invalid, with a safe reason. It still cannot dispatch. No route,
  SDK fence, quota, actual account setting or enable flag is changed by
  the package. The application must not infer that a 401/403 only means
  expiry; check provider token state, scope/endpoint and signed clock
  before considering a separately approved new key, never auto-retry
  or auto-rotate a key for an uncertain operation.

Preparation verification: 26 existing/new test functions ran directly with
the actual published storage reference modules and a minimal pytest
raises/decorator shim, including three new preflight methods, one new
pre-sign denial test and existing no-I/O/TLS and grouped accounting tests.
16 existing stdlib unittest budget/authority tests passed. Eight
repository hygiene tests, Python compilation and Git diff/apply checks
are part of package validation. Complete locked pytest, real Botocore
signer, Ruff and remote CI for this change remain pending; the local
installation commands require the affected locked suites before push.
No real provider data request or live Firebase action was executed.

### Next checkpoint and remaining release gates

PFS07C3 infrastructure is provisioned, not a passed live-pilot acceptance.
First finish the code gate and verify the new published head/CI. Then
prepare and independently test the real one-attempt dev dispatcher and
durable authorization/claim/stop path (PFS07C4), including fresh per-wire
signature only within the exact admitted lease, no retries/redirects,
bounded response/ingress, grouped reservations and independently budgeted
emergency control. Revalidate all account-wide R2, Worker/DO, Firestore,
Render and Vercel evidence with conservative metering-lag and prior-peak
upper bounds. Dashboard figures alone cannot close headroom, exclusivity
or meter gates. Only at the ready checkpoint, obtain approval for the
short-lived, bucket-only Object Read & Write credential, verify actual
provider scope/expiry/revocation and keep it only in the approved private
dev process secret store. Exclude secrets from Git, CI, chat, frontend,
logs and installation artifacts. Do not create a permanent key now.
No new request without separate real-synthetic-cycle approval (PFS07C5).
Keep every charge on uncertain replies; no automatic cleanup/settlement,
no production managed attachment or delivery. Production and PR merge
remain separately gated. See runbook section 15 for exact observed setup,
open gates and recovery.

## PFS07C4A — reviewed-group admission and isolated dev dispatch rehearsal (2026-12-22)

Branch: `feat/platform-file-storage`, Draft PR #426, open and mergeable.
Published control SHA `dd0632781e3ee4c0b95358db1bd5e1df96109980`;
reviewed main `42d6631b899b33ef5dc873c2551b7d440d16e023`. GitHub CI run
51184265907 completed successfully (all five jobs: Docker, Project, RAG,
Backend, Frontend). The Owner confirmed green CI. New package SHA and
locked local results will be recorded by the installer; new CI is pending.

- C4A closes an admission consistency gap: the supplied budget proposal
  and the actual durable global limits/counters may otherwise differ.
  `ReviewedGroupBudget` binds the exact plan, control generation, verified
  billing and daily periods, and fresh observation window. The same
  transaction that reads and reserves all four quota scopes now rejects
  any missing/mismatched global allocation/counter, wrong epoch, stale
  evidence or replay in the reviewed path. No added transaction reads,
  no automatic counter overwrite/reset, no weakening of legacy offline
  group acceptance. The new group's expiry cannot exceed the reviewed
  deadline. The 70% allocation and 90% hard stop remain unchanged.
- Add an unmounted dev wire candidate and complete isolated rehearsal.
  Validate the dedicated EU endpoint, bucket, fixed synthetic WebP,
  method, exact path/query, digest, key/metadata, envelope and transfer
  allowance. Reuse the existing strict response validator. Production
  socket dispatch is code-disabled; the fixture public API continues to
  deny arbitrary transports. The concrete HTTPS transport candidate
  specifies TLS >= 1.2, bundled roots, no environment, no proxy, redirects,
  automatic retries, HTTP/2 or connection reuse. Only exact invented
  credentials and six distinct HTTPX MockTransports may enter the rehearsal.
  The real socket factory branch is exercised with an intercepted factory
  and no actual network.
- Acquire a fresh group and a one-time durable claim before each signature,
  refresh the exact claim without extension, recheck stop and deadline
  before exchange and confirmation. No signature from the offline preview
  is reused. Stop on any unknown reply or expired/reversed clock; quarantine
  only a group whose reservation was acknowledged. Attempt the separately
  prebudgeted emergency stop exactly once on failure after reservation
  attempt or after a successful six-step rehearsal. The stop result
  distinguishes authority unknown, control unknown and both acknowledged.
  No retry, automatic deletion on failure, closure attestation or refund.
  A successful negative HEAD still leaves AWAITING_PROOF.
- The rehearsal uses the existing transaction and admission ports;
  the new tests reopen the actual independent SQLite authority from disk
  to verify stop durability. Default tests use the serializable document
  fixture; an opt-in loopback Firestore emulator acceptance for the exact
  new sequence additionally exercises the actual transaction adapter
  without contacting a live Firebase project. Neither of these acceptance
  ports is a live-provider dispatch authority.

Preparation checks: 52 targeted tests/cases executed directly (16 new
including all six wire failure positions, 36 existing), using a minimal
pytest import/decorator/raises shim and a deliberately substituted fixture
envelope signer where necessary; **not** locked Botocore signature
acceptance. The SQLite admission DB is real and reopened. Python compile,
Git diff/patch validation and repository checker tests also run during
packaging. Full locked Ruff/pytest, exact Botocore and regression tests
are mandatory in the installer before push. The emulator test is skipped
unless explicitly opted into the already-running local demo emulator;
its actual acceptance remains open if not executed. No network provider
request, subscription mutation, credential or Worker creation, real
Firebase I/O, deployment, production activation or merge occurred.

Open/next checkpoint PFS07C4B: run the opt-in dev-emulator acceptance;
establish and independently review the actual isolated authority and
transaction namespace (do not restore/rebootstrap the previous stopped
object), approved bounded ingress and per-account prior-peak/competing
work/headroom evidence. The local/time and application-layer byte bounds
do not independently establish DNS/TLS/HTTP parser memory, on-wire
headers/overhead, cancellation/quiescence, provider charge amplification,
or cloud-resource spending guarantees. Audit and suppress HTTP library
request URL/trace logging in the approved real process; never log secrets
or raw IDs. Keep the live code gate false until the actual admission,
transaction, budget, writer barrier and operator release are reviewed.
Recheck the exact green head and the local installer/emulator report.
Only then consider PFS07C5: issue a separately approved single-bucket
credential, check provider expiry within seven days, obtain separate
approval for one real synthetic cycle, revoke the credential, independently
confirm stop/quiescence and absence with charges retained. No production
attachment/delivery or PR merge yet. See runbook section 16.

## PFS07C4B — single-use local dev journal and actual account review (2026-12-23)

Branch: `feat/platform-file-storage`, Draft PR #426 remains open.
Reviewed published head `44c30b960fd05060220f92673568fae2b074fab5`,
base main `42d6631b899b33ef5dc873c2551b7d440d16e023`.
GitHub CI run 51203158185 completed successfully (Docker, RAG, Project,
Backend, Frontend); mergeable at review.
New package commit/locked test results will be recorded by the installer
and its transcript; new remote CI pending.

Read-only account review: R2 subscription active, one dedicated private
Standard EU bucket `platform-storage-dev-pilot`, zero objects and zero
current bytes. The dashboard displayed Dec 22–Jan 22, 11 Class A and 5
Class B operations, billable usage $0.00. No R2 account/user API tokens
were listed. The cause of those operations and the actual historical
daily peaks, reporting lag upper bound, competing usage and provider
amplification remain unverified. Do NOT interpret today's zero bytes or
$0.00 as a complete account-wide headroom attestation. No subscription
change, credential issuance, R2 data-plane send or public route occurred.

Architecture decision for review: use a short-lived, single-machine,
operator-controlled process for the first real **synthetic** R2 smoke
test, instead of adding live Worker, Durable Object, Firestore, Render or
Vercel usage to that test. This does not replace the planned distributed
production architecture. No local-emulator result may mark a cloud gate
OBSERVED. The distributed authority and new opt-in emulator acceptance
remain pending for the later cloud release.

- Add explicit exclusive provisioning of a private local journal and
  independent admission file. Bind both to the exact plan, policy,
  generation, evidence windows and reviewed scope counters. Use SQLite
  BEGIN IMMEDIATE and synchronous=FULL; acquisition atomically burns the
  single-use journal before returning the process-local transaction port.
  No startup provisioning, retry, reset, restore, refill or refund.
  Missing/tampered incompatible state, unknown acquisition, elapsed
  evidence, clock reversal and outside-namespace operations deny.
- Reuse the existing six-step mock-only dev dispatcher, reviewed quota
  ledger, refreshed claim, emergency stop and all-charge retention. The
  local adapter persists quota documents (including the group/control)
  with bounded reads and writes and rollback on failed callbacks. The
  harness does not accept real credentials, and run_live still denies.
- Require fresh full-account R2 bounds for the exact billing period:
  historical peak upper bound (not just current bytes), observed counts,
  conservative provider lag/in-flight and competing usage bounds. Unknown
  means deny, never implicitly zero. Local internal allocation caps:
  64 KiB storage, 16 Class A, 32 Class B; respective 90% stops are
  58,982 bytes, 14 and 28, or lower when available quota requires it.
  Existing 70% residual allocation and 90% hard stop rules are retained.
  These are proposed local caps, not provider-wide hard spending caps.
- SQLite relies on a private trusted local disk (including ACLs on
  Windows). File copies, rollback from backups, privileged modifications,
  an operator creating another directory or copying a credential can
  bypass local limits. The journal is not a provider-enforced spending
  ceiling. No claiming exactly-once remote delivery or absence by receipt.

Preparation checks: 11 new tests passed directly using real SQLite,
including Windows-compatible spawn-based independent-process contention,
reopen denial, missing file denial, transaction rollback, fresh evidence,
six mock HTTP exchanges and stop on wire failure. The available Python
environment lacks locked pytest, Ruff and Botocore; direct tests use a
minimal pytest import/decorator shim and substitute non-cryptographic
fixture envelope signing for the two mocked wire tests. No actual locked
signature acceptance or live Firestore/emulator run is claimed. Locked
Ruff/pytest, real SDK signing, repository hygiene and staged manifest
checks are mandatory before installer push. New CI and review pending.

Next checkpoint PFS07C5: review the local-only design and updated green
head, then obtain separate approval for a bucket-only short-lived R2
credential and a bounded single real synthetic cycle, after the complete
account-wide evidence, exclusivity, token expiry/revocation and transport
safety review. Preserve all previously stopped authorities and secrets
outside code, CI, logs and chat. No actual credential or real request yet;
the live code gate remains false. Continue the separate distributed
emulator/authority acceptance before any cloud deployment or storage
activation. Do not merge the draft. See runbook section 17.

## PFS07C5A — operator-only real-cycle candidate (2026-12-23)

Branch `feat/platform-file-storage`, Draft PR #426 open and mergeable.
Control head `b51a3fce72cb21860c2a615fdcf15e43338d0b6a`, main
`42d6631b899b33ef5dc873c2551b7d440d16e023`, CI run 51365641617
completed successfully (RAG, Project, Backend, Frontend, Docker).
New package SHA and locked local checks are pending installer execution;
do not claim subsequent CI is green in advance.

Read-only provider review: private EU dev bucket remains empty (0
objects, 0 B), R2 active, period displayed Dec 22–Jan 22, Class A 14,
Class B 5, billable usage $0.00. No Account API or User API R2 tokens
listed. Account metrics reported no bandwidth data for the last 24 hours
and explicitly exclude objects below 100 KiB; that graph cannot establish
historical peak storage or zero prior activity. Owner confirms no R2
use outside this development. No additional bucket, token, scope,
subscription, public interface or paid service changed.

The Owner separately authorizes one temporary User API Token with Object
Read & Write only to the dedicated EU dev bucket, for at most seven days,
and exactly one synthetic test cycle **only after all limitations have
been checked**, followed by revocation. Credentials are to be entered
locally without chat, Git, CI or log disclosure. This is conditional
authorization, not evidence or instruction to bypass a remaining gate.
No token issued in this checkpoint, no actual S3 request.

- Add the operator-only local command candidate, separate from all app
  and production startup. Use the existing durable group, local SQLite
  admission and the single-attempt direct HTTPS candidate, not an
  additional cloud Worker/DO/Firestore path. Explicit LOCAL_ONLY evidence
  for the two distributed resource gates is accepted only in the
  dedicated local review, and is rejected by the normal distributed
  review. The other account, operator, recovery and metering gates must
  remain explicit; no missing values or implicit zero assumptions.
- Require an exact non-secret, fresh account review bound to the
  account-ID digest and verified billing/day periods, historical peak
  bound, operation counts, lag/in-flight and competing workload bounds.
  A bounded strict JSON reader denies unknown/duplicate fields.
  Local accounting placeholders are finite logical units, not provider
  headroom. R2 caps never exceed 64 KiB, 16 Class A, 32 Class B; lower
  limits apply as residual allowance shrinks, with 70% allocation and
  90% hard stop. The review command only calculates/validates supplied
  evidence; it cannot authenticate account facts.
- The execution candidate denies before credentials, network or journal
  mutation while the explicitly reviewed socket release latch is false.
  An actual future approved execution requires an interactive terminal,
  no echoed key or secret, explicit token-scope confirmation, verified
  issued/expiry timestamps, exact account binding, fixed one-use private
  directory, explicit cycle confirmation, six fresh durable claims, no
  injectable real transport, no automatic retry, and disabled library
  logging. A failure or Ctrl-C after reservation enters stop/quarantine
  best effort; process/host loss is still uncertain. A receipt contains
  only status codes and stop state, no credential or signed URL. Do not
  restore or delete the consumed local journal to repeat. A negative
  HEAD or successful stop is not closure proof. Revocation is external
  and must be confirmed independently.
- Current code retains `_LIVE_DEV_SOCKET_RELEASED = False`; retain the
  public run_live denial, all SDK and application gates, no production
  routes, no cloud spending modifications. The local candidate's
  direct socket branch is test-intercepted only. No manual switch or
  monkeypatch outside tests is permitted to bypass independent release.

Preparation: 9 new unit tests and 11 existing local authority tests
passed directly, including real SQLite persistence, account binding,
missing/denied limits, credential expiry/TTL, cloud-vs-local gate
separation, intercepted real transport factory for six responses and
interrupted 403 with no second exchange, replay denial. The preparation
environment lacks locked pytest, Ruff and Botocore; a minimal pytest
import/decorator shim and non-cryptographic fixture signer were used
for direct tests. The locked installer requires real Botocore signature
and affected pytest suites, Ruff, repository checker and exact manifest
before push. No PowerShell execution in preparation workspace.
8 repository checker tests and raw Cyrillic check passed.

Remaining PFS07C5 release checkpoint: independently bound historical
daily peaks and reporting lag/charge amplification, confirm account-wide
exclusivity, verified periods, the precise token scope and expiry,
transport-level limits/quiescence and secure local filesystem/credential
handling; review the new green head. The dashboard's current storage and
usage cannot close these gates by themselves. Only when those are
actually accepted, release the one-time real path in the draft, issue
the authorized temporary token (at-action confirmation as required),
run one cycle on the private local machine, revoke promptly and confirm
provider-side status/absence. Do not send real files, extend TTL, perform
automatic cleanup after unknown result, or merge the draft. Distributed
authority/Firestore emulator acceptance remains separate and required
before production. See runbook section 18.

## PFS07C5B — approved single real local synthetic microtest (2026-12-23)

Branch `feat/platform-file-storage`, Draft PR #426. Reviewed remote head
`708bef0e5f02f6c02a9a2382265424d5dbab4b9c`, main
`42d6631b899b33ef5dc873c2551b7d440d16e023`, CI run 51373789060 passed.
Owner's PFS07C5A installer report confirmed tested/published head and all
local checks passed. Detailed native test stdout was not included in
that transcript. This package's new head and locked CI remain pending.

Read-only R2 dashboard check: period displayed Dec 22, 2026–Jan 22,
2027; Class A 20, Class B 5, total storage 0 B, no billable usage
($0.00); one EU pilot bucket listed, no R2 Account or User API tokens
listed. The prior check established an empty private Standard bucket.
Metrics can lag and do not constitute a historical daily-peak bound.
Owner reconfirmed no R2 consumers outside this development and expressly
approved a conservative reserve of half the entire free allowance
(5,000,000,000 bytes of peak-equivalent storage, 500,000 Class A and
5,000,000 Class B) in lieu of unavailable provider-guaranteed bounds,
ONLY for one synthetic microtest, then revoke the temporary bucket-only
credential. This is an operator risk acceptance, not a spending guarantee,
not a relaxation of general account or production evidence, and not
authorization for paid operations or additional cycles.

- Preserve generic live socket latch false; public run_live and SDK
  dispatch remain denied. The new local-only gate and private
  process/plan/sequential-step permit enable the approved fixed cycle
  only after durable local admission and claims. No real-transport
  injection, retry, redirect, application route, distributed resource,
  new bucket or production activation.
- The new interactive `--microtest` path requires the exact risk and scope
  confirmations, fresh account-wide displayed counts, zero storage and
  billable usage, exclusive access with no other bindings or imports,
  private Standard EU bucket, verified token dates, and a non-synced
  private home journal. Explicit OPERATOR_ESTIMATE for the two uncertain
  gates is accepted only locally and never as distributed OBSERVED
  evidence. The reserve is fixed, non-reusable, in addition to observed
  operation counts; the smaller of the local caps and the 70% residual
  allocation applies, with the existing 90% hard stop. The storage
  estimate represents a conservative historical/delayed usage reserve
  (not observed historical peak). The command uses explicitly provided
  billing dates with a full-day margin at each edge and the local UTC
  day with no rollover, rather than inferring exact provider boundaries.
  Evidence lasts at most 60 seconds. Credentials remain in the private
  interactive process. No token issuing or provider mutation in package
  installation, tests or CI.
- The sole allowed schedule is 38-byte synthetic WebP: PUT, HEAD, GET,
  one bounded LIST, DELETE, final HEAD; 2 Class A, 3 Class B, 1 free
  deletion. Test receipt contains status codes and local stop state,
  not signed headers, credential IDs or secrets. Failure consumes the
  journal if provisioned and no retry is allowed. Revoke immediately
  whatever outcome; independent bucket absence, revocation and delayed
  billing observations must be recorded before closing the pilot.
  No automatic cleanup after ambiguous failure.

Preparation: 25 direct unittest checks passed (14 release tests,
11 local authority tests), with actual HTTPX MockTransport and SQLite;
the environment lacks locked pytest, Ruff and Botocore. Minimal
pytest import/decorator shim and non-cryptographic fixture signer used
for direct tests; the installer runs real locked pytest, SDK signatures,
Ruff and repository hygiene, checks the staged allowlist, and pushes
only after success. No actual cloud call or Windows installer execution
in preparation environment. New remote CI not yet run.

Next checkpoint: after package installation and green Draft CI, perform
the one approved cycle on the private Windows machine (runbook section
19, no secrets shared). Create one User API token restricted to the
private Standard EU dev bucket, Object Read & Write, shortest available
TTL <=7 days. Revoke immediately after success or stop, independently
review bucket and delayed account metrics; share only sanitized receipt
and revocation/absence status. No further code-release checkpoint before
that test. If any admission or operator prerequisite cannot be met, do
not run or repeat; record the blocker. Production/distributed emulator
and authority acceptance remains separate. Keep the Draft PR unmerged.


## PFS07C6 — one-shot retirement and distributed transaction acceptance (2026-12-24)

Branch: `feat/platform-file-storage`; Draft PR #426 open and draft.
Reviewed published head `e58fb6fa7f43d3bc038ceece3e03c088add89c34`;
GitHub Actions run 51378955669 completed successfully. Current main
`5cb725bba7b3c074916caab04ff0f7a8cb802d6c` includes changes only to
frontend package manifests since the previously reviewed main. No
overlap with this increment or the PR file list was observed; the
connector returned mergeable=false, so actual integration in the
dedicated worktree must succeed before publishing. New checkpoint SHA,
locked checks, local acceptance and new CI remain to be recorded.

### Real microtest acceptance (PFS07C5B)

The initial invocation returned "Invalid R2 credentials" before
execution/provisioning; no successful dispatch receipt was produced.
A simplified external local runner then validated both credential
field formats and executed exactly one accepted synthetic cycle on
the Owner's private Windows machine. Sanitized receipt provided by
Owner (2026-12-24; no raw credentials, headers or object IDs):

```json
{"steps":[200,200,200,200,204,404],"operator_estimated_headroom":true,"stop":"both_acknowledged","closure_proven":false,"revoke_credential":true}
```

The 38-byte synthetic object was PUT, HEAD, GET, bounded LIST, DELETE
and final negative HEAD. The local admission and control stop were
both acknowledged. Retain all charges and the consumed private
journal. A negative HEAD and local stop do NOT establish provider
quiescence, historical metering bounds or a basis to release quota.
No refund, reuse, automatic retry or additional testing credential.

Read-only independent dashboard observations after the run:
the single private EU Standard pilot bucket had zero objects / 0 B;
account Class A 43, Class B 6, displayed $0.00 billable usage.
The account period displayed Dec 22, 2026–Jan 22, 2027. Before the
accepted cycle the Owner supplied 35 Class A and 5 Class B.
Do not attribute every counter change to the six planned calls;
console activity and delayed reporting can also contribute. These
are point-in-time readings, not a final invoice or proof of an
upper bound. Owner confirmed deletion of the temporary token;
after refreshing the R2 API Tokens page on 2026-12-24, both Account
and User API token lists independently showed no tokens. Leave
the private empty bucket and subscription unchanged. No further
provider requests were made in this checkpoint.

### Changes and architectural decision

- Close the one-shot local release latch by default; keep the generic
  real dev socket latch false. Both CLI execution modes deny before
  any credentials, evidence-file read, journal mutation or wire.
  Historical intercepted tests explicitly enable the local latch only
  in mocked test scope. Review-only workflow remains available.
- Expand the existing opt-in real loopback emulator rehearsal into
  successful and mid-cycle 403 cases. Verify exact request counts,
  retained physical/Class A/Class B charges, persisted disabled
  control, awaiting-proof or quarantine state, durable independent
  stop, and refusal after recreating transaction and SQLite ports.
  This exercises the actual emulator adapter when executed, not a
  production Cloudflare authority or provider closure.
- Existing cloud and application gates remain closed. The external
  installer runs locked targeted Python/Ruff checks and the existing
  Node authority/Worker tests; an optional explicit local emulator
  acceptance run selects only nine opt-in cases (including prior
  metadata, quota, cross-process and new dev scenarios) and requires
  all nine to execute successfully without skips. No cloud project,
  real token, R2 or deployment is needed for this emulator run.
  The normal backend CI already discovers the changed test modules;
  no change to Taskfile, dependencies, deployment or other projects.

### Verification and next checkpoint

Preparation: 15 direct unittest checks and 16 direct offline dispatch
cases passed using real SQLite and HTTPX MockTransport. Locked pytest,
Ruff and Botocore were not available in the preparation environment;
a minimal pytest compatibility shim and synthetic envelope signer
were used strictly for offline direct checks. 18 existing Node
authority/Worker tests passed with actual Node. Python compile and
Git diff/patch checks performed. No actual Firestore emulator is
available in this environment; do not mark the emulator proof passed
without a no-skip local report. No new provider operations, credential
issuance, paid services, merge or production activation.

Next: install and publish the retirement changes to this Draft PR;
run the focused, local-only emulator suite and record the exact
results and new green CI. Then review the real independent,
single-namespace distributed authority, Workers Free and Firebase
budget partitions, traffic/failure cost bounds, secure ingress and
non-rollback/stop operations. These are not established by the
one-shot local R2 success or by emulators. Any real authority
deployment or long-lived credential remains a separate approved
release decision. Review delayed R2 billing separately without
reopening the consumed journal. Do not upload real user photos or
merge the draft until the release criteria have been resolved.

## PFS07D1 — review of cloud authority costs and SQLite runtime (2026-12-24)

Branch `feat/platform-file-storage`; existing Draft PR #426 remains open,
draft and unmerged. Verified control head
`c1bec744cff228dcd34db3bebae1b943ba7e6cbe`; Actions run 51646386302 completed
successfully. Reviewed main `5cb725bba7b3c074916caab04ff0f7a8cb802d6c`;
GitHub reported mergeable. The attached local acceptance transcript
PFS07C6-20261224-184806.txt confirms 9/9 real Firestore Emulator tests,
no skips, on exactly c1bec744. PFS07C6 is accepted. The R2 microtest is
retired; previous token revocation and empty bucket remain recorded above.
No new provider operations, credentials, spending or storage uploads.

### Implemented

- Review-only six-dimension Workers Free / SQLite DO account cost
  calculation: account scope, exact policy fingerprint, UTC day, fresh
  evidence expiry, competing and unmetered usage reserves, 70% allocation
  and 90% hard stop, independent total storage occupancy. Include rejected
  Worker ingress and all forwarded attempts, replay, emergency, bootstrap,
  provider amplification, duration and growth. It does not certify or
  enforce supplied estimates. The separate Firestore and R2 partitions
  remain required; no duplicate allocation.
- Closed code-level live HTTPS release latch, independent of configuration;
  existing mocked transport tests explicitly override it. No actual Worker
  deployment, no live bootstrap, no host/application wiring.
- Opt-in single local workerd test with two synthetic SQLite cases and fixed
  namespace across disposal/recreation: one-time provisioning, concurrent
  hard stop, fresh replay, signed response binding, emergency reserve,
  early stop with unused quota, persistent refusal and no re-provision.
  Standard Node CI discovers the test; the external installer separately
  requires real local execution and a validated no-skip acceptance report
  before commit/push. Uses an isolated pinned Miniflare package outside repo.

### Checks, limitations, next

Preparation: 18 direct Python unittest checks passed (six cloud budget,
12 mock HTTP transport); 18 existing Node checks passed. New opt-in runtime
test parses and is discovered (skipped in preparation because Miniflare
and workerd are unavailable here). Python compile/Git patch checks and
targeted locked pytest/Ruff are distinct: the latter must run in installer
on full source. No provider billing, account usage or new cloud namespace
was verified in this checkpoint. Standalone arithmetic is not an ingress
limiter; an unsigned flood can still consume Worker capacity. Local
durability is not proof against cloud snapshot restoration.

Next checkpoint: require local workerd acceptance report and green new CI
on exact published commit. Review whether an actual Workers Free authority
can meet bounded ingress, plan, request/row/duration/physical-storage
bounds and operator kill switch; verify actual account/namespace before
seeking a separate release authorization. If no credible bound exists,
keep live control-plane disabled and choose safer architecture. Confirm
delayed R2 billing without reopening journal. Friends Notebook Premium and
other real-photo clients remain pending; do not merge Draft PR or enable
live storage.

### PFS07D1 r02 — Windows runtime harness correction (2026-12-24)

The first r01 installer stopped before commit/push. The detailed local
diagnostic PFS07D1-diagnostic-20261224-204242-727.txt confirmed Node v24.16.0,
npm 11.13.0 and Miniflare 5.20261217.1 installed. Node tests 1–18 passed;
test 19 failed at Miniflare construction with ERR_VALIDATION (flat
v4-style options supplied to a v5 constructor requiring a workers array).
No SQLite scenario ran and no JSON acceptance receipt was created.
The existing Draft PR head remains c1bec744cff228dcd34db3bebae1b943ba7e6cbe,
GitHub run 51646386302 is green for that prior commit only.

The corrected local harness uses the official exported
convertV4MiniflareOptions from the exact pinned release
(miniflare@5.20261217.1, packages/miniflare/src/config/v4-convert.ts and
src/config/schema.ts). Explicitly list both ESM source files; the
converter's modules:true path includes only the entrypoint. Assert the
converted manifest, stable SQLite namespace, loopback host, persistence
root, no registry or telemetry, and blocked outbound service before
constructing the runtime. The two acceptance scenarios, quotas, signed
responses and no-replay assertions remain unchanged. The r02 installer
captures native stdout/stderr in its diagnostic log even when Node fails.
No cloud credentials, provider operations, activation, or replacement of
the runtime with a mock. Local real workerd acceptance still pending;
run the corrected installer and confirm the new CI before continuing.

### PFS07D1 r03 — native workerd entrypoint correction (2026-12-24)

The r02 installer reached the real workerd startup, proving the pinned
Miniflare v5 settings conversion no longer fails validation. The detailed
PFS07D1-r02-20261224-210858-696.txt report confirms locked Ruff passed;
46 pytest tests and 61 subtests passed (one unrelated Starlette deprecation
warning); 18/19 Node tests passed. Test 19 failed before any SQLite
scenario with ERR_RUNTIME_FAILURE. Workerd rejected the main module's
string export OBJECT_NAME and did not recognize its plain
PilotAdmissionObject class as a native Durable Object. No acceptance
receipt, commit, push, or provider requests. The Draft PR head remains
c1bec744cff228dcd34db3bebae1b943ba7e6cbe, main 5cb725bba7b3c074916caab04ff0f7a8cb802d6c.

The r03 real entrypoint is a distinct thin module, with exactly default
fetch handler and native DurableObject subclass exports. The class
holds the portable admission adapter in a private field and delegates
fetch using the real ctx.storage; no duplicate domain logic, extra RPC
or quota changes. The existing in-memory tests continue exercising the
same adapter. The disabled review-only Wrangler template and runtime
test both use the new entrypoint with the same class name, namespace and
SQLite selection. The runtime manifest explicitly contains all three ESM
files. The official Cloudflare base-class and SQLite API documents were
reviewed. No change to authorization, bootstrap, stop, non-replay,
signature, allocation or provider-release gates. Installer runs the
actual local runtime first to avoid repeating Python checks when workerd
fails at startup; it still requires all checks and receipt before push.

Preparation checks: Node syntax and 18 ordinary tests; 18 direct Python
unittest, Git patch and disabled sample configuration checks. The native
entrypoint is not executable in plain Node, and the preparation
environment cannot install the actual pinned workerd package. The
missing real-runtime acceptance remains a hard publication gate. Do
not mark PFS07D1 complete until local two-scenario JSON and green CI on
the new head have been verified.

### PFS07D1 r03 â€” local acceptance
- Branch: feat/platform-file-storage; input head: c1bec744cff228dcd34db3bebae1b943ba7e6cbe; merged main: 5cb725bba7b3c074916caab04ff0f7a8cb802d6c.
- Verified official local Miniflare 5.20261217.1: 19/19 Node tests,
  both SQLite persistence scenarios, no skips and validated synthetic receipt.
- Locked targeted pytest, Ruff check and format passed.
- No provider I/O; live cloud activation remains disabled.
- Remote CI on the new commit pending; do not merge Draft PR #426.
- Next: review remote checks, then continue the first outstanding checkpoint.

## PFS07D2–PFS10 combined activation candidate (2026-12-26)

- Foundation PR #426 merged 2026-12-25; main squash
  `1b21d0ccd71ce25d82cddd4896e52242bb230618`, CI run 51866376766 succeeded.
  Previous tested head `03cf5d45c918a9da2ca34e7745feda4ba7a2f65e`.
- New branch `feat/platform-file-storage-activation`; one ZIP and one PR
  approach. Actual new PR/head and CI pending installation. Historical
  instructions to keep #426 unmerged are superseded by the approved
  foundation/activation split; the original provider-release gates remain.
- New architecture: private R2 binding accessible only by a single EU
  managed SQLite DO, no permanent R2 S3 token. A finite, non-resettable
  Owner pilot, existing Firebase identity admission, bounded child-process
  image decoding, authenticated ticket before identity work, avatar and
  portrait variants, precharge/conditional PUT, digest-verified GET,
  revoke-before-delete, no refund or automatic retry, durable stop.
  Review extensions retain exact immutable caps, counters and namespace.
  Old offline contracts, one-shot and live transport latches unchanged.
- Separate account-wide R2, Workers/DO, Firebase, Render and Vercel
  review partitions. Missing evidence remains a blocker; the compiler
  and internal limits do not establish provider billing or ingress bounds.
- New conditional host gateway and Owner panel are disabled by default.
  Existing avatars continue unchanged. No live project/user attachment,
  cross-project ACL, public storage or production activation asserted.
- Preparation verification: 9 direct Python unittest tests; 8 new
  portable Node tests plus 18 existing authority tests; image processing
  uses installed Pillow and actual child process. Native workerd and
  locked repository dependencies unavailable in the preparation environment.
  Targeted locked Ruff/pytest, frontend lint/typecheck, repository hygiene
  and no-skip local native SQLite/R2 acceptance are publication gates in
  the external installer. No cloud operations performed.
- Remaining actual acceptance: review the exact new published commit/CI,
  real account entitlement and upper bounds, jurisdiction, deployment
  scope and emergency kill switch. Do not turn unknowns into estimates
  without a separate risk decision. Only then authorize a bounded Owner
  release and independently test the actual managed route. General
  production media, managed-profile attachment, other consumers and
  safe lifecycle reconciliation/rollover remain pending.
- Runbook: `docs/runbooks/PLATFORM_FILE_STORAGE_ACTIVATION.md`.

### Activation r02 — native local jurisdiction compatibility (2026-12-26)

- Branch remains `feat/platform-file-storage-activation`; base
  `1b21d0ccd71ce25d82cddd4896e52242bb230618`. The r01 Windows
  installer stopped before any commit or push (26/27 Node tests passed).
- Reproduced the same 403 on pinned Miniflare 5.20261217.1: the native
  runtime explicitly throws "Jurisdiction restrictions are not implemented
  in workerd." This is a local runtime limitation, not a reason to relax
  the deployed geographic guard.
- The deploy entrypoint still requires the EU subnamespace and now verifies
  the exact fixed EU object ID with the runtime's equals method. It uses a
  zero-retry stub. No environment flag permits unconstrained deployment.
- An isolated synthetic-only local fixture substitutes only namespace
  selection and identity; it runs the same authentication, storage
  controller, SQLite/R2 lifecycle, counters and stop on real local workerd.
  The native test first proves that the actual deploy entrypoint fails
  closed when the jurisdiction feature is unavailable. Bootstrap has no
  R2 binding. No production deployment config imports the fixture.
- Verified in preparation: 28/28 Node tests on actual local pinned workerd
  and portable runtime, zero skips; 75 targeted pytest cases (71 subtests)
  with available non-locked dependencies; Ruff 0.15.20 check and format
  passed on all seven changed Python files after formatting.
- Native receipt explicitly records deployment_fails_closed=true,
  jurisdiction_verified=false, provider_io_enabled=false. EU residency
  remains a live provider acceptance gate, not something inferred from
  local simulation.
- Pending: Windows installer locked tests, frontend checks, actual new
  branch head and CI, verified cloud release gates. No cloud operations
  performed; keep new PR in Draft. Next: verify exact published head and
  green CI, then separately review actual account and deployment scope.

### Activation r03 — locked development extra (2026-12-26)

- Branch `feat/platform-file-storage-activation`; input/main
  `1b21d0ccd71ce25d82cddd4896e52242bb230618`. Windows r02 report
  PFS-activation-20261226-160807-252 confirms clean patch application,
  28/28 Node tests (zero skips), all seven Python files passed locked
  Ruff check/format, and no provider I/O. No commit or push occurred.
- Targeted pytest could not start: the fresh uv environment was created
  without the project's `dev` optional dependency extra. The project
  declares both Ruff and pytest in `[project.optional-dependencies].dev`.
  The installer now uses `uv run --locked --extra dev` consistently,
  and checks pytest availability inside that exact environment before
  running targeted tests. No lockfile or application dependencies changed.
- All prior tests remain required, no skipped acceptance gates and no
  change to cloud scope, quota, authentication, stop, or EU restrictions.
- Next: finish the Windows locked checks and frontend verification, push
  the same feature branch, verify Draft PR CI, then separately review
  cloud account prerequisites. No live cloud activation approved.

Additional preparation checks for r03: npm ci succeeded using the exact
main frontend lockfile; the three changed frontend files passed TypeScript
(with original compiler settings, real imported source modules and a minimal
generated-catalog fixture) and targeted ESLint. Repository Cyrillic checker:
8/8 tests passed, and the checker passed on the available source subset.
Whole-project frontend typecheck and locked Python execution still require
the user's full checkout.

### Activation r03 - local publication acceptance
- Branch: feat/platform-file-storage-activation; input head: 1b21d0ccd71ce25d82cddd4896e52242bb230618; integrated main: 1b21d0ccd71ce25d82cddd4896e52242bb230618.
- Locked targeted pytest, Ruff, repository hygiene, frontend typecheck and targeted ESLint passed.
- Pinned local workerd: 28/28 Node cases (zero skips); managed local SQLite/R2 lifecycle, authorization and durable stop verified. Deploy entrypoint fails closed without EU support; actual jurisdiction remains unverified.
- Provider I/O disabled; no cloud release approval inferred.
- Next: verify exact published commit and Draft PR CI, then separately review live account/activation gates.

## PFS isolated delivery — post-activation follow-up (2026-12-26)

- Control checkpoint: PR #435 merged into main, squash
  `41420c93f56d6862b6d3ce3d922567e2c5a86875`. GitHub main was compared
  with this hash and was identical. Prior PR CI was green; it is not
  evidence for the new code or live release.
- New branch to publish: `feat/platform-storage-isolated-delivery`.
  Patch is based on the exact GitHub blob identities from that main.
  New head, PR and remote checks are pending installation/publication.
- Code: custom first-party storage hostname, Access context and audience
  verification, pinned Owner email for browser reads, scoped service
  authentication for the host, no workers.dev or preview ingress.
  The protected no-binding probe and one-shot masked service check
  permit preflight without a DO or R2 operation. Bootstrap remains
  separately gated; v2 review/approval replaces v1. No reuse of old
  plans or restart of an initialized namespace.
- Read path: Next BFF -> existing Firebase Owner and durable admission ->
  short-lived JSON permit -> browser sends credentialed same-site POST
  directly to Cloudflare -> same fixed EU DO and reserved R2 GET.
  Read tickets remain single-use, short-lived, bounded and no-store;
  exact Origin, HMAC, Access identity, object state and byte digest are
  required. The service path refuses read and any image response.
- Uploads retain bounded trusted Python child-process re-encoding and
  therefore still transfer source bytes through Vercel/Render. No raw
  originals, public media URL or new profile attachment. No changes
  to rooms, games, existing avatars or other projects. No new cloud
  dependencies or broad account Access rule. All indirect-resource
  review floors remain conservative, with the same 70%/90% allocation,
  lifetime R2 caps, no refund, no automatic retries and durable stop.
- Local preparation: 10 Python unittests with available dependencies,
  Ruff format/check (0.15.20), 28 portable Node tests passed; one native
  runtime opt-in skipped because pinned Miniflare is unavailable in
  this execution environment. Four frontend contract tests passed
  using a small local Playwright config; targeted TypeScript and ESLint
  passed against the available source with a minimal generated-catalog
  fixture. Eight repository hygiene tests and the raw Cyrillic scan
  passed on the clean verified source subset; the patch applied cleanly
  to all 25 paths in a separate exact-blob worktree. Full locked Python, full frontend typecheck, hygiene and
  genuine local pinned workerd without skips are required by installer.
- Live provider Access, custom route, exact account budgets, physical
  kill switch, EU location and actual managed R2 transaction remain
  unverified. No credentials created, routes deployed, variables changed
  or provider operations performed in this increment. No new billing
  risk acceptance inferred from the old one-shot microtest.
- Next: publish the single follow-up PR and verify exact CI; then obtain
  specific approval for the protected no-R2 probe, verify Access on the
  real dedicated hostname, and only after valid account-wide review and
  explicit residual-risk decision enable the finite Owner pilot. If any
  prerequisite is unknown, keep storage off. Production attachment,
  other users/projects and long-term rollover remain out of scope.
- Current runbook: `docs/runbooks/PLATFORM_FILE_STORAGE_ACTIVATION.md`.

### Isolated delivery - local publication acceptance
- Branch: feat/platform-storage-isolated-delivery; input head: 41420c93f56d6862b6d3ce3d922567e2c5a86875; integrated main: 41420c93f56d6862b6d3ce3d922567e2c5a86875.
- Locked targeted pytest, Ruff, repository hygiene, frontend typecheck, targeted ESLint and frontend storage contract tests passed.
- Pinned local workerd: 29/29 Node cases (zero skips); synthetic direct delivery, SQLite/R2 lifecycle, authorization and durable stop verified. Provider Access and EU jurisdiction remain unverified.
- Provider I/O disabled; no cloud release approval inferred.
- Next: verify exact published commit and Draft PR CI, then separately approve and verify the protected no-R2 probe and actual account review.

## PFS service-auth and finite account delivery (2026-12-27)

- Control checkpoint: PR #436 merged into main, squash
  `8c3d5c36ec86b05943d5fd4d91a037cd37fa4ec1`. The GitHub main commit
  and each changed baseline blob were verified before preparation.
  Target branch: `feat/platform-storage-service-auth`. New branch head,
  Draft PR number and remote CI are pending installation.
- Provider checkpoint from the prior inspection: Workers Free,
  `platform-storage-dev-pilot` Standard EU bucket empty, 60 Class A and
  15 Class B operations displayed, $0 billed. This is historical,
  not current or complete account-budget evidence. Zero Trust Free was
  not activated: the checkout required overage payment authorization.
  No provider requests or state changes were made in this increment.
- Decision: ordinary account users sign in with existing Firebase only.
  Exact storage hostname Access policy authenticates the backend service
  token; the only public path override is `/v3/delivery`. Signed POST
  permits are single-use and cookie-free. The service uses
  `/v3/service/managed` and `/v3/service/probe`, requires the actual
  provider Access audience and returns only JSON. Old paths and
  compiled v1/v2 plans/receipts are refused; no new namespace or reset.
- Immutable v3 plan pins the Owner and up to seven explicitly reviewed
  admitted account hashes. Host and EU DO enforce the cohort, an exact
  file owner, one-use admission and Owner-only admin operations.
  Private account settings surface is shown to reviewed members;
  existing Owner controls remain, all features default off. The
  template can collect masked Firebase UIDs locally and persist only
  hashes. Render and Vercel receive matching private cohort configuration.
  Existing avatar, SamePlace room/game and legacy storage behavior
  remain untouched. Global lifetime caps / 70% allocation / 90% stops
  unchanged; no per-user quota multiplication or automated retry.
- Residual risks: a stolen unused permit is a one-use bearer capability;
  invalid public traffic can consume Worker capacity, and valid replays
  can consume DO capacity even when R2 is untouched. A public Origin
  header is not authentication or an exact traffic bound. Admin admission
  is still charged before Firebase verification; unauthorized attempts
  may exhaust the two emergency tickets. Physical off/route removal is
  mandatory. No claim of a provider-wide financial cap or production
  release. General sharing/ACL, profile attachment, cohort changes and
  long-term verified rollover remain pending capabilities.
- Preparation checks: 37 Python unittest checks passed (managed gateway,
  identity, cloud budget and authority transport; actual available
  dependencies, not the locked project environment). 31 portable Node
  checks passed, one opt-in native workerd test not executed here.
  Five frontend contract cases passed; targeted TypeScript (verified
  source subset, minimal generated catalog fixture) and ESLint passed.
  Eight repository hygiene tests and a raw Cyrillic scan of the verified
  subset passed; the 28-file patch applied cleanly in a new worktree.
  Ruff and pinned Miniflare not available in the preparation environment;
  the external installer must run locked Ruff/pytest, full frontend
  typecheck, targeted ESLint/contract tests, real pinned workerd without
  skips, and repository hygiene before publishing. No live provider proof.
- Next checkpoint: install and publish this single PR, confirm the exact
  GitHub CI and no-skip local acceptance report. The Owner must separately
  decide on Free Zero Trust checkout terms if overage authorization is
  required. Configure only the service policy and then approved no-R2
  probe with the route kill switch, verify exact public-path override
  and service identity. Do not bind R2 until fresh account-wide cost,
  jurisdiction, traffic bounds and separate residual-risk approval
  are established. Keep both backend and frontend gates disabled until
  all real release checks pass. Runbook:
  `docs/runbooks/PLATFORM_FILE_STORAGE_ACTIVATION.md`.

### Service-auth - local publication acceptance
- Branch: feat/platform-storage-service-auth; input head: 8c3d5c36ec86b05943d5fd4d91a037cd37fa4ec1; integrated main: 8c3d5c36ec86b05943d5fd4d91a037cd37fa4ec1.
- Locked targeted pytest, Ruff, repository hygiene, frontend typecheck, targeted ESLint and frontend storage contract tests passed.
- Pinned local workerd: 32/32 Node cases (zero skips); synthetic cookie-free direct delivery, account isolation, SQLite/R2 lifecycle, authorization and durable stop verified. Provider Access and EU jurisdiction remain unverified.
- Provider I/O disabled; no cloud release approval inferred.
- Next: verify exact published commit and Draft PR CI, then separately decide on Zero Trust terms and verify the protected no-R2 probe, exact public path override, physical stop and fresh account-wide budgets.

## 2026-12-27 — protected/public delivery acceptance and Owner synthetic smoke preparation

- Control: PR #437 merged to main; verified current main commit
  1065f9c711ab8a6b229b6255ac1edae2c74d1d7d, green CI run 52130917186.
  Target next branch: feat/platform-storage-owner-smoke. New commit and
  remote CI pending; no source mutation to main.
- Prior no-R2 boundary acceptance: protected probe (unsigned 403,
  service-auth 200), then public delivery probe (11/11 checks).
  Exact /v3/delivery public override; service paths still protected
  by the reviewed Access application. No R2 binding or DO operation in
  probes. The public probe receipt recorded off deployment acknowledged,
  route-removal control API response unknown; independent dashboard
  subsequently showed PFS_MANAGED_MODE=off, no active routes, production
  workers.dev/preview disabled and only PFS_MANAGED_DO bound. No post-stop
  application request and no managed R2 transaction. Last recorded R2
  observations: one empty private EU Standard bucket, 72 Class A, 15
  Class B, zero billed; Workers 7/100000 (historical observations).
- Fresh Render visual check: Hobby workspace, Visa payment method exists
  (no payment details recorded), 1026 MB displayed outbound consumption
  / 5 GB, 30 / 500 pipeline minutes, 620.52 / 750 free instance hours,
  USD 0.00 accrued. Starter build pipeline and USD 0 monthly spend limit
  already configured. No change to payment, build or service settings.
  Cloudflare dashboard returned Too many requests (429); fresh provider
  facts and physical off state could not be rechecked on this turn.
  Do not reuse historical counters as fresh or assume a lack of charges.
- Owner accepted one limited synthetic test with estimated quota reserve
  and residual billing risk, not production/account activation. The strict
  v3 compiler still cannot infer verified ingress/lag upper bounds from
  incomplete telemetry. A distinct v4 one-shot profile is prepared: fixed
  diagnostic object in the same existing EU namespace; no account object
  initialization/reset; separate smoke/ prefix; exact synthetic PNG and
  pinned encoder output digests; one Owner; at most one admitted upload,
  portrait read, delete and status; bounded usage/emergency stop; automatic
  durable stop on successful deletion. No lease renewal, new cohort,
  profile attachment, user picture, new S3 key or provider operation.
  Maximum 30-minute lease, fixed caps and 70/90 allocation preserved.
  Separate conservative estimated review reserves half the free allowance
  against lag/competition. Observations mandatory for paid-risk and
  principal free request dimensions. Unavailable non-billable submetrics
  remain explicitly unknown; actual hard Free ceilings and the exhaustion
  risk decision must be verified, not inferred. Render build minutes and
  existing zero-spend limit are additional preflight checks.
- Preparation: 36 direct Python unittest cases with available dependencies
  (18 managed, 6 cloud budget, 12 transport), 35 portable Node cases,
  7 frontend contract cases, targeted TypeScript and ESLint, 8 repository
  hygiene regression cases and raw Cyrillic scan of intended paths passed.
  Full locked pytest (including image/host identity suites), locked Ruff,
  full frontend typecheck and real pinned native workerd unavailable in
  preparation (native opt-in skipped). Installer runs all with no skip
  for native managed acceptance, verifies patch and receipt, commits and
  publishes a single feature branch only after checks. Existing task ci
  discovers the modified tests. Remote CI pending. No R2 data request,
  plan compilation from real evidence, route/credential change or
  production host activation performed here.
- Next checkpoint: verify installer report and green new Draft PR CI;
  review current build quotas before merge and deploy disabled code.
  After merge, independently recheck fresh provider facts, availability
  and residual-risk acceptance, active scoped credentials, off state and
  finite deadline. Use the new synthetic profile for exactly one real site
  lifecycle then physical off, independent absence verification, credential
  revocation and delayed billing review. No retry on ambiguous outcome.
  No paid plan upgrade or intentional paid usage. Strict v3 account release,
  actual profile photos and Friends Notebook attachment remain pending.

### Owner synthetic smoke - local publication acceptance
- Branch: feat/platform-storage-owner-smoke; input head: 1065f9c711ab8a6b229b6255ac1edae2c74d1d7d; integrated main: 1065f9c711ab8a6b229b6255ac1edae2c74d1d7d.
- Locked targeted pytest, Ruff, repository hygiene, frontend typecheck, targeted ESLint and frontend storage contract tests passed.
- Pinned local workerd: 36/36 Node cases (zero skips); separate nonrenewable synthetic lifecycle, account isolation, authorization and durable stop verified.
- No provider I/O or cloud activation; actual provider Access and EU jurisdiction remain unverified by local tests.
- Next: verify exact published commit and Draft PR CI; recheck fresh provider headroom and physical off procedure before merge/disabled deployment and one live diagnostic.


## 2026-12-29 — closure of the failed Owner smoke and pristine-only recovery

- Control: reviewed main b58875b5d18fc01e92cfde2a440913dd5aaaa54a.
  Candidate branch: fix/platform-storage-owner-smoke-recovery.
  The v4 site diagnostic was bootstrapped but the Owner controls did not
  appear: a correctly formatted reviewed actor hash did not match the
  existing Vercel Owner UID. The email/provider confusion does not require
  a change to Firebase identity, account linking or profile code. The
  one-shot runner correctly refuses to repeat the consumed attempt.
  Its original private report and attempt markers must be retained.
- Independent closure on 2026-12-29: managed Worker mode off, no routes
  or custom domain, workers.dev disabled, no R2 binding, only the existing
  DO binding. Managed DO dashboard showed one request, two SQL rows written
  and zero rows read; R2 pilot bucket empty, 0 B, 89 A and 18 B account
  operations displayed, USD 0 billed. These observations corroborate
  bootstrap-only activity but are not definitive proof of durable state
  or future billing. Temporary deployment API token revoked and the
  prior pilot service token disabled. No new token or R2 data request.
- Production Render and Vercel storage flags turned off; temporary
  managed release values cleared on Render. Backend off deploy live,
  Vercel off deployment ready and production alias verified, both at
  b58875b5. Existing authentication, other project settings and paid/free
  plans preserved. Render Hobby showed 664.12/750 free instance hours,
  1.01/5 GB transfer, 31/500 pipeline minutes, zero projected/accrued
  spend and zero monthly pipeline spend cap at inspection. Vercel Hobby.
  Do not reuse these observations as fresh release evidence.
- Changes: a distinct v5 recovery profile and fresh explicit approval,
  same fixed smoke object and prefix, no namespace reset, no counter
  replenishment after an admitted operation. Atomic bounded enumeration
  of the original state and journal proves expiry and zero admissions,
  usage, emergency and stop before recovery. Original provision hash
  and state archived permanently; only one possible recovery, no R2
  binding in bootstrap, no v4 receipt reuse. Ordinary v3 release
  unchanged. Added existing configured Owner UID input (no manual UID
  entry), Owner-only local UI configuration diagnostics, and regression
  coverage. All original 70/90 policy and synthetic hard caps kept.
- Checks: 19 portable Node managed tests and 20 Python managed activation
  unittest cases passed with available local dependencies. Targeted ESLint
  for the storage settings page also passed. The native
  pinned workerd test now exercises real SQLite recovery and the one
  synthetic lifecycle. Native workerd, locked pytest/Ruff, full frontend
  typecheck and remote CI are not verified locally; existing task ci
  includes the edited managed test suites. GitHub candidate CI pending.
- Next checkpoint: green CI and native local acceptance, merge only with
  storage disabled. Independently compare the canonical Owner hash with
  both deployed hosts before starting any finite lease. Obtain separate
  explicit approval for the single bounded recovery file cycle; verify
  actual quotas and temporary scoped credentials, then use the same
  fixed object and v5 receipt. If the durable pristine proof fails or any
  outcome is ambiguous, leave off, never retry or reset. No actual profile
  upload, production release, or personal image migration yet.

### Owner smoke recovery - local publication acceptance
- Branch: fix/platform-storage-owner-smoke-recovery; integrated main: b58875b5d18fc01e92cfde2a440913dd5aaaa54a.
- Pinned native workerd and portable managed Node tests: 20/20, zero skips; pristine recovery and synthetic stop verified in local simulation.
- Locked targeted Python tests, Ruff, targeted frontend ESLint and repository hygiene passed. Full GitHub CI pending.
- No provider I/O, credentials, namespace reset, or cloud release. Next: verify published CI before any separate live recovery approval.

### Storage settings localization - PR #441 follow-up
- Branch: fix/platform-storage-owner-smoke-recovery; reviewed input HEAD:
  00aa6a3c1ca59339d52d6a5958b3880cec015533; integrated main:
  b58875b5d18fc01e92cfde2a440913dd5aaaa54a.
- Added Russian (default) and English to the storage settings content,
  using the existing Access settings language controls and an independent
  route-scoped preference cookie. Localized both gated readiness and the
  Owner/member pilot controls, messages, confirmations and dates. Switching
  language preserves current diagnostic state. Global settings navigation,
  authorization, release gates, 70/90 policy and operation protocol unchanged.
- Previous recovery revision: all GitHub CI jobs green (run 52562143575);
  local locked Python and native/portable Node tests passed as recorded above.
  Localization: 10/10 focused Playwright contract cases passed, including
  default language, placeholders, quota values and display-only states;
  targeted TypeScript and ESLint passed. Full application build and CI for
  the localization follow-up pending; no deployed visual verification yet.
- No provider requests, credential changes, activation or paid usage.
  Next: publish follow-up to PR #441 and confirm green CI; then merge with
  storage disabled. Continue the pristine-only recovery checkpoint above.

## 2026-12-30 — Owner diagnostic v5 closed before site acceptance

- Control branch main, 37166d88572b1f016db1a7ceca1250a91efe5cb1, PR #441
  merged. GitHub push CI 52575900810 succeeded. This is an operational
  checkpoint only. Public uploads and profile migration remain disabled.
- The first v5 report showed a successful protected probe, a control API
  error, no bootstrap or serve attempt, route removed and physical off.
  The precise failing endpoint was not recorded. A separately gated local
  continuation preserved the previous markers, checked the old report and
  expired plan, and reached the Render prompt after the v5 initialization
  receipt and serve checks. Treat that recovery as consumed. Never replay
  bootstrap or erase the durable history, namespace or local receipts.
- Local checks: 32 offline continuation tests passed. The Windows helper
  to replace the signing key was tested with mocked API responses. The
  operator reported completing the Render step; no independent comparison
  of secret values was performed. The live backend deployment completed
  at 03:35 UTC. The Windows clipboard handoff proved unreliable.
- The diagnostic could not proceed through the site. Production Vercel
  had an old actor hash shared with Preview. The plan matched the hash of
  the configured production Owner UID. The existing Vercel actor did not.
  The two storage UI flags were false and no new frontend deployment was
  observed. The host setup deadline elapsed before the UI was enabled.
  Production actor configuration was separated and corrected through
  Vercel, then verified by readback. Preview retained its prior value;
  no new deployment or activation was requested on Vercel.
- Closure: Render managed mode disabled; temporary key, Access fields,
  approval, epoch and expiry cleared. Off deployment live at 03:39 UTC.
  Cloudflare showed Worker off, no R2 binding, no signing secrets, no
  attached custom domains or routes. Service token disabled. EU bucket
  displayed zero objects, 0 B, and USD 0 billed at inspection. This is
  not delayed billing confirmation or proof of zero durable admissions.
- Final continuation report reconciled on 2026-12-30. The control commit,
  previous report digest and review expiry match. The runner confirmed
  v5 bootstrap, entered serve mode, removed the route and verified shutdown.
  It advanced past Render and timed out waiting for local confirmation of
  the Vercel settings at 03:38:29 UTC, seven minutes before expiry. The
  stale Owner setting was a separate issue. The final HTTP 200 covered
  only the Worker domain inventory. No site upload, retrieval, deletion
  or final usage response was verified. Do not replay either helper.
- Pending: confirm deployment-token revocation or expiry and review
  delayed billing. The corrected Production setting takes effect on the
  next deployment. Keep smoke and pilot flags off.
- Next engineering checkpoint: validate both host identities and deployed
  settings before any timed test. Prepare a single reviewable change
  that separates host preparation from timed operation and verifies
  readiness without dispatching media requests. Design a bounded path
  for a previously provisioned v5 authority with no admitted operations,
  retaining audit evidence and fail-closed rejection of any ambiguous
  outcome. No active release or new data cycle is authorized by this note.

## 2026-12-30 — Prepare both production hosts before the Owner window

- Branch fix/platform-storage-host-preflight. Reviewed main checkpoint
  37166d88572b1f016db1a7ceca1250a91efe5cb1. The publishing tool appends
  the actual integrated base and the implementation commit below.
- Added opt-in preparation on both hosts, signed configuration agreement,
  a process-bound dormant gate, one Owner grant, a single synthetic
  browser action and an operator with automatic physical shutdown.
  No user files, ordinary pilot or profile changes. No production deploy.
- The existing expired v5 object is eligible for one handoff only after
  durable inspection of intact v4/v5 history and zero admissions. Any
  inconsistent state, extra key, timeout or stop blocks continuation.
  No re-bootstrap, new epoch, namespace change or renewal of a used lease.
- Local checks on selected sources passed: 32 Python cases, 21 portable
  Worker cases, one native workerd SQLite and simulated R2 lifecycle,
  12 Playwright contract cases, targeted TypeScript, ESLint, Ruff 0.15.20
  and eight source hygiene cases. Provider deployments mocked. Full build,
  locked repository suite and remote CI on the proposed branch pending.
- Publishing via the GitHub integration returned 403 on create-tree.
  The local package uses the operator's Git credentials for one Draft PR.
  No production credentials were created, read from a host or changed.
- Next: verify the Draft PR and its CI, then review and merge with all flags
  off. Reconcile previous key expiry and delayed billing. Stage production
  with the same commit and validate the signed host check before collecting
  fresh evidence. Explicit approval is required for one real synthetic test.
  No successful site lifecycle or public photo storage release is claimed.

### Local publication checks

- Branch fix/platform-storage-host-preflight, integrated main 37166d88572b1f016db1a7ceca1250a91efe5cb1.
- Implementation checkpoint 649ad436856847df555f23e3434a802fea521af6. Locked targeted Python, Ruff,
  portable and native Worker, frontend contracts, ESLint and hygiene passed.
  GitHub CI and live acceptance pending. Storage remains disabled.

## 2026-12-31 — Protected host window confirmed; site action not executed

- Reviewed main: 877c7c7cd0f486c90d63e1598847a4d3b043cbee (#442);
  prior GitHub CI green. Both host preparations and the no-R2 Access
  probe passed. The one-time handoff was acknowledged and the window
  opened. The Owner did not click/see the website test control.
- Received private result confirms off_verified, route_removed,
  access_probe_confirmed, handoff_confirmed and
  site_cycle=operator_finished_unverified. HTTP 200 was the final control
  domain inventory, not an image operation. Independently verified off,
  removed temporary host values and disabled/revoked temporary tokens.
  Bucket dashboard displayed zero objects/bytes and USD 0.00, but
  delayed billing remains unverified. No user photo was uploaded.
- New branch fix/platform-storage-final-acceptance; base above. Adds
  final-handoff, solely for an entirely pristine, expired previously
  acknowledged window, retaining every prior journal in the same EU
  namespace. Neither prior admission nor an extra key is recoverable
  through this path. The new fifth key permanently prevents a repeat.
- Automates the existing Owner-authenticated website action, with
  page readiness before any lease, no new login method, no exported
  browser state, one click and strict completion evidence. Physical
  shutdown still occurs on every outcome. Free allocations, 90% hard
  stop, exclusive fixed synthetic image, credential and billing
  requirements are unchanged. Ordinary storage remains disabled.
- Selected local checks: 37 Python cases, 23 Worker controller cases,
  three browser-runner cases, native local workerd persisted SQLite
  and simulated R2 lifecycle (including final-handoff), targeted ESLint.
  Full pinned Ruff/pytest and GitHub CI on the new branch pending.
  No cloud changes or additional production request were made by this
  implementation. Direct GitHub branch creation was denied (403);
  local publisher uses the existing Git credentials.
- Next: publish and review one PR, merge with flags off. Following
  fresh separate approval and current account evidence, stage both hosts
  and prepare the authenticated Owner browser without a timed lease.
  Execute the one approved synthetic lifecycle automatically; verify
  off, empty bucket, host cleanup, revocation and delayed billing.
  This is not yet a production photo-upload release. Once acceptance
  is verified, Friends Notebook Premium can consume the storage service
  after its distinct application authorization/release gates.

### Local publication checks

- Branch fix/platform-storage-final-acceptance, integrated main 877c7c7cd0f486c90d63e1598847a4d3b043cbee.
- Implementation checkpoint 25ffe1c092cf3aac33ef229454f772734a4b365c. Locked targeted Python, Ruff,
  portable Worker, browser driver and hygiene passed.
  GitHub CI and live acceptance pending. Storage remains disabled.

## 2027-01-01 — PFS Owner live acceptance passed; temporary access closed

- Branch: main. Reviewed and deployed control commit:
  f853876ec8e3c315d914c6a99e8f84803adfe599 (PR #444).
  GitHub CI on the main push was independently checked: completed/success.
  This checkpoint is an append-only documentation update; no runtime code
  change, additional storage attempt, namespace reset, or new release.
- The Windows operator initially failed before activation because its
  browser could not launch. A local compatibility launcher (outside the
  repository) supplied the Windows browser-discovery paths, allowed
  Edge/Chrome/Chromium launch fallback before any navigation, reused the
  exact reviewed browser readiness and one-shot functions, and prepared
  the Owner's authenticated browser before collecting credentials.
  The three temporary credentials were transferred as one X25519/HKDF/
  AES-GCM encrypted block to an ephemeral local key; no secret was put
  into the project, report, chat plaintext, or distributed archive.
  Cross-runtime encryption and mocked browser fallback/one-shot protocol
  tests passed; the real Windows browser and signed host check then passed.
- Current cloud evidence observed 2027-01-01 01:43:45 UTC. One private
  EU Standard pilot bucket, zero objects/bytes, 188 Class A and 30 Class B
  operations, USD 0.00 displayed. Workers and DO free resource limits,
  Firebase Spark and the Render/Vercel free plans were reviewed, with
  conservative lag/competition reserve and prior larger observations as
  applicable. The one 30-minute lease retained the original allocation,
  90% stop, immutable Owner cohort and epoch. No intentional paid usage.
- The received local operator result for host-71f9a973afbf8f3e confirms:
  access_probe_confirmed=true, handoff_confirmed=true,
  site_cycle=verified_synthetic_lifecycle, off_verified=true,
  route_removed=true, result=physical_off_verified_site_closure_pending.
  This is the first verified real website synthetic lifecycle:
  authenticated synthetic image upload, retrieval/integrity verification,
  deletion and final internal usage verification, followed by the
  physical off sequence. No personal photo was used. The final HTTP 200
  is the domain-inventory control response, not a media response.
- Independently checked closure: Worker workers.dev disabled, no custom
  domains or routes, exactly one remaining DO binding and no R2 binding.
  The existing namespace and journals were retained. Cloudflare Access
  service token pfs-storage-444-automated is Disabled; temporary deployment
  API token pfs-deploy-444-automated was deleted (No API tokens shown).
  R2 overview after closure: one pilot bucket, 0 objects, 0 B, 194 Class A,
  34 Class B, USD 0.00 displayed. The observed changes (+6 and +4) are
  dashboard deltas, not an exact attributed invoice or guaranteed final
  charged count.
- Render: temporary PFS_ACCESS_CLIENT_ID, PFS_ACCESS_CLIENT_SECRET,
  PFS_MANAGED_KEY and PFS_PREPARE_OWNER_SMOKE were removed and their
  absence verified by rereading the environment page. Off deployment
  dep-dcrgejss728c73ci1jrg is Live on the same main commit (finished
  2027-01-01 01:55:26 UTC). Vercel: Production PFS_PREPARE_OWNER_SMOKE
  set false; off deployment dpl_N54oruq4Nr5uk5T9wuj4CM8j6QZa is READY on
  that same commit. Ordinary storage and paid-use flags remain off.
- Status: infrastructure integration and one real Owner synthetic
  acceptance COMPLETE; physical shutdown, revocation and empty bucket
  independently confirmed. Billing remains provisional until delayed
  provider statistics settle; no provider-enforced zero-dollar invoice
  cap has been established. Do not repeat the accepted diagnostic,
  regenerate the final-handoff epoch, or delete the DO namespace.
- Next: review delayed R2/host billing read-only (no new provider data
  test). Proceed with Friends Notebook Premium application engineering
  against the storage service contract. Ordinary user uploads, privacy
  authorization, image policy, quotas and the distinct production
  release gate must be implemented/verified in that feature; existing
  profile photos remain on the legacy service until expressly migrated.
  This success is not a grant for unrestricted or paid production traffic.

### Documentation-only publication

- Publication branch: docs/platform-storage-live-acceptance; reviewed base
  f853876ec8e3c315d914c6a99e8f84803adfe599. Only this progress document
  is changed. The local publication patch is append-only; GitHub CI on the
  documentation branch is pending. No additional deployment or R2 test was
  requested by this documentation change.
