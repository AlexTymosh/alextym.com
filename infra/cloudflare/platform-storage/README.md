# Platform storage admission authority (offline prototype)

PFS02B3B2 implements a candidate SQLite-backed Durable Object control plane,
not a deployed service. There is intentionally no Worker router, Wrangler
configuration, public URL, provisioning route or real HTTP transport. The
Python client in `backend/app/platform_storage/remote_admission.py` implements
the existing `TransactionAdmission` and `BlockAdmission` ports through an
injected one-attempt exchange. No host wiring or R2 SDK fence is changed.

## State and limits

One fixed environment/authority ID, generation and verified daily period.
The signed policy fingerprint binds all these fields and both budgets. For
the initial proposed partition the independent authority internal ceiling is
1,000 logical Firestore reads and 250 writes/day; hard stops are 900/225,
including the emergency reserve. The remaining 900/225 of the existing
platform pilot hard ceilings is for other media auth/metadata work, not new
allowance. Actual account usage, RPC multipliers and other site operations may
require lower values. Multipliers are unverified estimates. The additional
prototype internal authority-call budget is 1,000/day by default, max 2,000,
with 90% hard stop and finite emergency reserve. This bounds authenticated
state transitions and nonce rows, not all Worker requests: unauthenticated,
replayed, denied or malformed requests can still consume provider capacity.
Workers Free, independent account budget verification, abuse protection and
measured provider row/request cost are mandatory activation gates.

State is a single pre-provisioned KV value under `admission-v1` (SQLite-backed
DO synchronous KV API), plus bounded `nonce:<uuid4hex>` keys. No automatic
initialization or reset. State fields: `fingerprint`, `reads`, `writes`, `er`,
`ew`, `calls`, `ec`, `stopped`, `last` (verified period milliseconds). Initial
zero counters are permitted only in a separate explicit verified provisioning
procedure, not in this adapter. Do not restore an earlier snapshot, rotate
object IDs or generate a new authority per replica. Policy mismatch, missing
state, expiry, backwards time or uncertain commit deny access. No refund.

## Protocol v1

All payloads are canonical compact JSON arrays of ASCII strings, booleans and
safe integers, followed by a single LF and lowercase HMAC-SHA256 hex. Maximum
message length 1,024 bytes. Use a dedicated 32-byte random key for this protocol,
never R2 credentials; synthetic keys in tests are not production secrets.

Policy array:

```text
["pfs-policy-v1", authority_id_hex, environment, generation, daily_id,
 start_ms, end_ms, internal_reads, internal_writes, emergency_reads,
 emergency_writes, read_multiplier, write_multiplier, internal_calls,
 emergency_calls]
```

Request and allowed response:

```text
["pfs-admission-v1", authority_id_hex, policy_sha256, nonce_uuid4_hex,
 "request", "consume"|"active", reads, writes, emergency, issued_ms]
["pfs-admission-v1", authority_id_hex, policy_sha256, nonce_uuid4_hex,
 "response", signed_request_sha256, "allow", server_now_ms, expiry_ms]
```

Policy hash is SHA-256 of the compact policy JSON. Request hash is SHA-256 of
the entire signed request (including LF and signature). The authority validates
authentication, exact identity/policy/operation, time and bounded input before
using `transactionSync`. It writes nonce and counters atomically, then awaits
`storage.sync()` before signing an allow response. Replays never obtain a second
allow. Failed or ambiguous response does not refund; no transport retry or
cached reply. `active` costs one authority call but no Firestore transaction;
`consume` costs the independently reserved transaction allowance. Emergency
`consume(1,1,true)` latches stop before returning permission for the ledger stop.
The Python client also latches local stop before an attempted emergency RPC,
even on failed delivery. A failed delivery cannot guarantee other replicas stop;
a verified global operator shutdown path is needed. Already admitted attempts
remain bounded but cannot be assumed cancelled instantly. Clock drift results in
denial, not an extended lease. Replies expire within five seconds of request
creation; both wall and monotonic clocks are checked by the client. This result
is neither a resource authorization nor an actual R2 dispatch permit.

## Acceptance

`node --test infra/cloudflare/platform-storage/admission.test.mjs` uses a
transactional in-memory storage double, WebCrypto and synthetic signed messages.
`backend/tests/test_platform_storage_remote_admission.py` covers the client.
Both suites share a cross-language golden signature; no cloud access.
`task repo:check` includes Node tests, `task backend:check` collects Python tests.

Real deployment remains blocked: Workers Free/account and quota verification,
one stable DO binding, separately authenticated one-time provisioning and safe
period rollover, key lifecycle, verified HTTP timeout/body/redirect/no-retry
implementation, provider RPC measurements, binding the authority generation to
actual Firestore control, real DO/Workers integration tests, global kill switch
and operator recovery. No production configuration or deployment instructions
are provided at this checkpoint. Keep `PLATFORM_STORAGE_ENABLED=false` and all
R2 transport fences. An application hard stop does not guarantee zero invoice.

References:

- https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
- https://developers.cloudflare.com/durable-objects/platform/pricing/
- https://developers.cloudflare.com/workers/platform/limits/

## PFS06B1: disabled dev deployment candidate

The earlier admission core remains usable in offline tests. The new
`pilot_worker.mjs` provides the portable Worker and SQLite DO adapter; its review-only
`wrangler.pilot.example.toml` has no route, preview URL or R2 binding and
defaults to disabled. It must not be deployed by CI. No actual Cloudflare
account, Worker or DO namespace has been created or verified.

Only an explicitly configured
`platform-storage-admission-dev.<account-subdomain>.workers.dev` HTTPS
origin is accepted. Configure that exact hostname as PFS_PILOT_HOST only
after an independent Owner review. The Worker validates the complete signed
message before using the fixed DO name `platform-storage-admission-dev-v1`.
The object repeats authentication and binds the policy fingerprint to
durable state. The operator-only bootstrap and normal admission modes are
mutually exclusive:

- PFS_AUTHORITY_ENABLED=false or PFS_PILOT_MODE=off: deny.
- PFS_PILOT_MODE=bootstrap: only POST /v1/bootstrap; independently generated
  32-byte PFS_BOOTSTRAP_SECRET, distinct from PFS_AUTHORITY_SECRET.
- PFS_PILOT_MODE=admit: only POST /v1/admit; remove the bootstrap secret and
  never re-enable bootstrap on that namespace.

An authenticated bootstrap request initializes the state and separate
provision marker in one transaction, then waits for durable acknowledgement.
If either value already exists it refuses initialization, including on a
policy/identity change. The normal path requires both values. It does not
repair, reset or roll over a period. Restoration of a matching older snapshot
is not detectable by this protocol.
If both values are lost, software cannot prove this is a new namespace;
do not reinitialize. Owner must verify binding, account, namespace and
non-rollback externally. Lost replies never justify a retry or refill.
The dedicated bootstrap protocol uses the same canonical signed envelope:

```text
["pfs-bootstrap-v1", authority_id_hex, policy_sha256, nonce_uuid4_hex, "initialize", issued_ms]
["pfs-bootstrap-v1", authority_id_hex, policy_sha256, nonce_uuid4_hex, "initialized", signed_request_sha256, server_now_ms, expiry_ms]
```

There are intentionally no actual deployment commands in this checkpoint.
No production backend configuration references this candidate. No bootstrap
endpoint in admission mode, no automatic rollover, no generic reset or
admin API. Authentication rejects invalid requests before a DO call, not
before Worker ingress; repeated authenticated denials still consume provider
requests/reads. Normal admission adds one marker read to the modeled DO
transaction. Bootstrap requires two reads, two writes and its own separately
approved request/CPU budget. Actual billed request/row counts, provider
retries and timing are not established by the transactional fake. Verify
Workers Free and account-wide competing workloads before enabling even the
control plane, independently of R2. The existing 70% share / 90% hard-stop
rule remains unchanged for platform storage.

## PFS07D1: explicitly local SQLite runtime test

The cloud budget review and HTTPS release latch remain closed to provider
IO. Normal repository CI runs both fast Node suites and discovers
`pilot_worker_runtime.test.mjs`; the latter skips unless explicitly opted
in. The external checkpoint installer provisions Miniflare 5.20261217.1
in an isolated temporary npm directory (Node >=22.19), no changes to the
project lockfiles or dependencies, and runs this runtime test before
publishing. It sets PFS_RUN_LOCAL_DO=1, PFS_MINIFLARE_PREFIX and
PFS_LOCAL_DO_REPORT to private local paths. All fixtures are synthetic,
loopback-only, with external fetch disabled and no Cloudflare credentials.
A report is emitted only after both SQLite scenarios complete and cleanup
succeeds. No `wrangler deploy`, dev proxy, remote mode, binding or R2 call.
See the architecture document for the separate six-resource account review.

The actual runtime package must be available locally; missing package,
runtime failure, skipped test or absent report is not acceptance. Local
SQLite persistence is not proof of provider billing or cloud operability.

PFS07D1 r02: Miniflare 5.20261217.1 requires its v5 option schema.
The test uses the release's official convertV4MiniflareOptions adapter
with both local ES modules declared explicitly (no automatic dependency
discovery assumption). Converted settings must preserve SQLite, local
persistence, loopback-only ingress, disabled registry/telemetry and the
outbound blocker before any workerd startup. Installer output is captured
even when the runtime fails.

PFS07D1 r03: the review template and actual workerd test both select
`pilot_worker_entry.mjs`, which exports only the default fetch handler and
the real `PilotAdmissionObject` extending the built-in `DurableObject` from
`cloudflare:workers`. The private adapter delegates to the existing
portable module (which remains importable by Node tests); constants and
other helper exports are never exposed as Workerd entrypoints. All three
ES modules are declared explicitly. The template remains disabled, no
preview/public route, R2 binding, or deployment. The runtime test asserts
the disabled template and same class/entrypoint before any startup.

See https://developers.cloudflare.com/durable-objects/api/base/ and
https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/.
