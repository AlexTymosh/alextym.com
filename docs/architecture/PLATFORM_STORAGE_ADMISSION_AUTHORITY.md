# Platform storage: independent admission authority proposal

Status: PFS02B3A design recommendation; no cloud resource created or approved for
activation. Related: [ADR-0002](../adr/0002-platform-object-storage.md),
[recovery ledger](PLATFORM_FILE_STORAGE_PROGRESS.md).

## Decision needed before production

Firestore's own quota ledger cannot bound its rejected/failed transactions by
charging a counter in that same transaction. It needs an independent, finite,
restart-safe authority. PFS02B2 SQLite is suitable only on one trusted local
filesystem, with explicit provisioning. Render Free loses local state on
restart/redeploy; its free Key Value has no persistent storage. Neither is a
safe production source of an account-wide spend boundary. Do not install a
paid disk or paid Redis to solve this without a separate approval.

| Candidate | Persistence / safety | Decision |
| --- | --- | --- |
| Render local SQLite / free Key Value | State can disappear; replicas may diverge | Reject for production |
| Firebase Realtime Database on verified Spark | Durable transactions and no-cost plan; separate download/connection limits; additional Firebase workload | Alternative; verify plan and retry behavior |
| Cloudflare SQLite-backed Durable Object on verified Workers Free | Durable single logical authority, serialized state transitions, independent free-plan quota | Preferred candidate, subject to explicit account/plan and deployment acceptance |
| Paid persistence / managed database | Could support durable admission, but changes cost requirements | Not approved |

Cloudflare documentation reviewed 2026-12-15 states that Workers Free supports
SQLite-backed Durable Objects and rejects further operations of an exhausted
free dimension. Published DO quotas include 100,000 requests/day, 13,000
GB-s/day, 5 million rows read/day and 100,000 rows written/day. These are
shared provider allowances, not capacity granted to this project. Workers Free
also has its own request and execution limits. Actual Cloudflare account plan,
other workloads, entitlement and configuration remain unverified. R2 billing
is separate: choosing a free DO does not cap the R2 invoice.

A small control-plane DO (not a media gateway) is a candidate change to the
original no-extra-service preference in ADR-0002. Do not change the ADR from
accepted design until the choice is confirmed and tested. If not acceptable,
keep storage disabled and evaluate the alternative. No public upload route,
new dependency, account upgrade, DNS change or Worker deployment in PFS02B3A.

## Proposed authority contract for PFS02B3B

One stable object per verified account/environment budget partition, with a
single explicitly configured identity; never derive a new authority ID from a
request or each Render instance. All callers share the same authority. A
separate dev authority needs its own partition of the account budget. The
production gate must prevent copied configurations, competing authorities or
rollback of spent state. Missing state means disabled, never initialize zero on
request. Initial setup and period rollover are separately authenticated Owner
operations; no automatic reset/refund or restore-to-old-counters. No R2 secrets
or file metadata/bytes in the authority. Storage stays in FastAPI plus R2.

The authority owns only bounded, durable admission counters and a stop flag.
It does not grant domain access or replace the Firestore storage/operation
ledger. The interface needs: consume explicit transaction/RPC allowance;
verify active period and generation; emergency stop with pre-reserved capacity;
read bounded diagnostic usage. Each consume must be committed before an allowed
response. If the reply is lost, the allowance stays spent. Retrying must not
reuse a previous allow response; a new attempt costs new allowance. Unknown
outcome, expiry, authentication failure, stale policy, corrupt/missing state,
network error or quota exhaustion means deny. Enforce a bounded timeout and no
implicit retry. The local request lifetime uses monotonic time and server-issued
short validity; never trust browser timestamps.

Use a private server-to-server authenticated boundary (no public client or
CORS access). Authenticate before touching durable state, reject malformed or
oversized requests; explicit operation allowlist and key rotation, no secret
logging. A Worker entry point can still receive public abuse; verify plan-level
limits and choose a protection strategy before deployment. No ability for a
normal caller to provision, reset, raise quota or clear stop. Do not add alarms,
polling, background tasks or a general KV API in the first implementation.
Require cross-process, concurrency, lost-reply, restart, revoked credential,
wrong environment, billing-window and emergency-stop tests. A local simulator
is not real DO acceptance. Inspect actual plan and usage, then explicitly
approve an isolated dev pilot. Do not activate paid features.

## Budget partition, not additive budgets

The existing total daily pilot hard ceilings for Firestore are 1,800 logical
reads and 450 writes, subject to lowering for actual account availability.
The independent admission allowance and metadata/auth work are partitions of
that same total, not an extra 1,800/450. Example for review only: ordinary and
emergency ledger/RPC work together at most 900 reads/225 writes, other media
auth/metadata work at most the remaining 900/225. The former internal budget
could be 1,000/250 with a 90% hard stop; reserve emergency capacity within it.
Count both successful and denied transaction attempts, transport retries,
rollback/commit overhead and reconciliation. Establish per-operation upper
bounds before choosing an actual partition or throughput target. Other site
usage still needs an independently verified available allowance. The Firestore
quota ledger's modeled downstream charges remain a separate conservative
admission check, not permission to spend a second budget.

PFS02B3A adds one independently precharged control read per SDK read attempt
before local credit consumption. With a 16-call block, the allocation and
control refreshes use at most 6 + 16 logical reads and 5 writes, excluding
other service/auth/metadata work and transport overhead. The refresh reduces
stale epoch exposure but does not eliminate a stop race before a future socket
send. The existing offline transport fence remains active; PUT, DELETE and
LIST have no accepted wire contract yet. Production still requires a governed
one-attempt transport for all allowed operations, explicit per-request
concurrency bounds and tests with actual configured services.

References (review again at PFS06):

- https://render.com/docs/free
- https://render.com/docs/key-value
- https://developers.cloudflare.com/durable-objects/platform/pricing/
- https://developers.cloudflare.com/workers/platform/limits/
- https://firebase.google.com/docs/database/usage/billing
- https://firebase.google.com/docs/database/usage/limits

## PFS06B1 implementation candidate (2026-12-17)

The dev-only Worker entry and SQLite DO adapter now exist, along with a
non-active example Wrangler configuration. This is an isolated control
plane candidate, not a new deployed service. It fixes the object name and
Worker hostname, authenticates at ingress and again in the DO, requires a
durable provision marker, and separates one-time bootstrap from the normal
admission path with an independent signing key. Neither a changed policy
nor a new authority ID selects a new object. No R2 binding, automatic
provisioning, reset, rollover, refund, production activation or account
change is introduced. See infra/cloudflare/platform-storage/README.md.

Remaining gate: verify actual Workers Free entitlement, traffic, request and
row cost (including unauthenticated ingress, denied/replayed requests,
bootstrap, provider retry and clock/connection failures), namespace
exclusivity and a non-rollback operational procedure. The signed exchange
continues to represent only transaction admission, not a media wire permit.

## PFS07D1 — Workers Free review and local SQLite acceptance

The cloud authority budget is independent of the R2 and Firestore budgets.
Use `authority_cloud_budget.review_cloud_authority` for a review only. Bind
the proposal to one account scope, existing policy fingerprint, current UTC
day and fresh evidence (maximum 15 minutes; expiry within period). One row
per metric; unknown or duplicate evidence is invalid. The reviewed Free
ceilings are Workers requests 100,000/day, DO requests 100,000/day, DO
duration 13,000 GB-s/day, SQLite reads 5,000,000/day, writes 100,000/day,
total SQLite storage 5,000,000,000 bytes (conservative decimal cap). Account
entitlement and all competing/lagged usage must be reviewed independently;
these are ceilings, not a grant, a statement of observed usage, or a quota
monitor. See the Cloudflare pricing/limits references above, reviewed
2026-12-24.

For each resource subtract independently bounded competing and unmetered
usage, allocate at most floor(70% of residual), then stop at floor(90% of
allocation), including previously charged project usage. Total storage
retains its prior occupied bytes across UTC days; it is not reset daily.
Count all ingress (even malformed requests) and separately all forwarded
attempts (including replay, denial, bootstrap, and emergency). Include
multipliers for delivery, billing rows and full active duration. Each
forwarded attempt is conservatively costed as three logical reads and
two logical writes before multipliers. Storage growth includes a positive
conservative review floor of 64 KiB plus 4 KiB per possible DO delivery,
not a measured SQLite or WAL upper bound. Use a higher externally
established upper bound if needed. Do not treat a future traffic estimate,
internal call limit, or HMAC validation as enforcement of account usage.
Unknown amplification, external ingress or duration prevents release even
if arithmetic fits. No automated cloud polling or paid plan is added.

The existing HTTPS client now has a code-level closed release latch before
any attempted network call, including direct invocation of its private
HTTP method. Mock-only tests can override the latch within test scope.
A planning result never opens this latch. The new optional Miniflare/real
workerd test starts local loopback workers with a single fixed SQLite
namespace per synthetic scenario, no R2 binding, no remote resources,
no Cloudflare CF fetch, no cross-process registry, and external outbound
fetch blocked. It checks concurrent one-time provision, signed response
binding, fresh same-nonce replay, quota across runtime disposal/recreation,
independent emergency reserve and durable stop even with remaining ordinary
headroom. A second synthetic DB verifies the latter independently. No
external Cloudflare endpoint is invoked. A local result is not provider
metering, real namespace acceptance or account-wide ingress enforcement.

Before any deployment, decide how to physically bound ingress and maintain
a verified global kill switch without duplicating budgets or relying on
polling lag. Confirm Workers Free and its account-wide fail-closed limits,
storage occupancy, provider delivery and duration measurements, and
Firestore budget evidence. Namespace non-rollback must remain externally
enforced. No paid service, key creation or live authority activation in
PFS07D1.

## Managed finite Owner runtime (activation candidate)

The activation PR introduces a separate single-name EU SQLite DO data plane
with an exclusive R2 binding; the previous local/Firestore wire-fenced
authority remains closed. Its metadata and precharged R2 attempts share
the same durable transaction, preventing a second metadata budget or
per-file Firestore writes. The host authenticates only after spending a
durable admission ticket; tickets and immutable policy caps persist.
The runtime uses the existing bounded image transformation and host Owner
identity. See the activation runbook for independent cost review, strict
allocation, stop, no-refund semantics and remaining release blockers.

## Isolated read delivery (v2 plan)

The same durable admission and read reservation protects the direct path.
A host-authorized read ticket is packaged into a signed short-lived POST
envelope; the protected Worker validates its own Access context, the
pinned Owner identity, exact first-party origin and HMAC before forwarding
only the original signed read to the fixed EU object. Service calls cannot
return media and the direct path cannot invoke non-read operations.
No delivery permits in URL parameters, no public GET, no automatic retries.
Existing caps/stop and provider amplification model are unchanged;
review v2 explicitly blocks old unprotected plans. The no-binding probe
mode establishes ingress and authentication prerequisites without R2 or
DO operations. All whole-lease host, Access and cloud cost evidence
remains mandatory. This is not a replacement for a provider billing cap.


## Managed service-only Access follow-up

The v3 managed data plane keeps the fixed EU SQLite DO and unchanged
global 70% allocation / 90% stops. A finite immutable cohort identifies
the pinned Owner and up to seven reviewed personal Firebase accounts.
Service-only Access controls service traffic; an exact public delivery
path accepts signed one-use reads without any browser Access identity.
The DO rechecks actor/asset ownership, admin privilege and ticket in
the same durable transaction as reservations. Public rejected ingress
and replay cost are not covered by R2 reservation; verify independent
whole-lease bounds before live enablement. No automatic quota rollover
or production profile attachment is implied. See the
[activation runbook](../runbooks/PLATFORM_FILE_STORAGE_ACTIVATION.md).
