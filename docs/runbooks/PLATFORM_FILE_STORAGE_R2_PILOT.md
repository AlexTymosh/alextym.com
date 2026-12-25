# Platform Storage - R2 pilot acceptance and rollback

Status: **offline preparation only**. Do not execute provider requests from this
checkpoint. No actual account, credentials, budgets or deploys have been verified.
The code deliberately rejects PLATFORM_STORAGE_ENABLED=true. Passing CI or the
arithmetic preflight cannot change that. Continue Draft PR #426.

## 1. Owner evidence (no secrets in chat, Git, reports or frontend)

Record dates, verified billing windows and sanitized evidence, not raw keys.

- Verify all R2 buckets, storage classes, account-wide usage and outstanding
  requests, current free allowance, billing terms and whether the provider can
  actually enforce a spending/usage cap. An external billing alert is not a
  hard stop. Recheck the official current [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
  and [S3 compatibility](https://developers.cloudflare.com/r2/api/s3/api/) before
  activation. Do not assume the whole free tier is available to this project.
- Verify account-wide Firebase/Firestore, Render and Vercel usage and limits,
  including unrelated projects and operation overhead. Use upper bounds for
  competing workloads and queued/retried requests, not delayed dashboard values.
- Use the existing 70% internal allocation ceiling and 90% hard-stop of that
  allocation, with lower actual pilot caps. The offline preflight validates a
  complete explicit per-metric/window proposal against remaining allowance and
  existing internal ceilings, with a conservative 15-minute maximum age.
  This age is a pilot proposal, not a verified provider reporting-lag bound.
  Missing/stale evidence or insufficient remaining headroom is a blocker.
- No paid usage, no automatic provisioning/refill or rollover. Until a
  provider-side bound and globally exclusive admission are proven, the
  application cannot promise a zero invoice. Obtain an explicit Owner decision
  before any activity with residual financial risk.

## 2. Pre-activation engineering gates

All are independently required. Do not treat the offline reference as completed
production storage or mount any offline router in a deployed host.

1. Live durable admission authority: one globally exclusive namespace and
   budget; authenticated bounded transport, with tested stop handshake,
   replay/expiry/failure handling, independently bounded request costs and
   measured provider/RPC/transfer limits. Prove writer quiescence and
   post-stop handling of already-issued permits; no automatic restart.
2. Production transport: one wire attempt bound to a confirmed reservation
   or credit, exact method/host/key/bytes, no redirect/retry/bypass. Replace
   the deliberately denying offline fence only in a separately reviewed
   change. Bound full request/response and decoder CPU/memory/egress.
3. Epoch and recovery: monotonic billing/daily identity, conservative
   carry-forward, global no-rewrite and authenticated absence authority.
   Do not use a LIST or receipt alone to release bytes. Preserve immutable
   reservation/deletion/once-only markers across backup, restore and
   retention. Lost outcomes remain charged.
4. Actual host/Firebase authorization, CSRF/ingress and profile CAS integration:
   verify all writers, account deletion/merge, revocation races, legacy
   fallback and directory projections. The current live path remains legacy.
   No cross-account access, direct public URLs, or shared demo identity.
5. Measure/partition all downstream costs, including denied requests, auth,
   metadata, independent admission emergency path and cleanup. Verify bounded
   audit retention, Owner controls and privacy-safe monitoring. The offline
   admin router is not currently mounted.
6. Verify isolated emulator acceptance (including PFS03B1) and GitHub CI,
   and check privacy/DPA/jurisdiction, access, retention, export, deletion and
   backup policy. Prove cleanup does not exhaust reserved maintenance budget.

## 3. Isolated connection and real acceptance (future PFS06B; not yet authorized)

After the above gates, explicitly agree tiny per-day/period caps, evidence
freshness and test budget, including failure/cleanup costs. Owner then creates
one separately named dev bucket in the agreed jurisdiction, Standard class,
with all public access denied, no public custom domain or direct presigning.
Create a narrowly scoped dev credential (not account-wide), distinct from
production. Store secrets only in an approved backend secret environment.
Do not put credentials in Vercel, CI, frontend, this runbook or diagnostics.
Keep production disabled, and verify public/anonymous requests are denied.

Use a separately reviewed, bounded one-shot pilot runner only after admission
and the transport gate are accepted. Make one synthetic image, verify exact
content and digest, conditional create-only mutation, bounded GET, HEAD,
single-page LIST, DELETE plus separately admitted absence verification.
Every actual call, including failure and cleanup, counts against the pilot.
Record observed operation and byte/rpc bounds and provider account usage
with lag. Do not retry unknown outcomes automatically. Stop on any divergence,
unknown outcome, unexpected cost, expired evidence or budget threshold.
No provider operations are included in CI or this ZIP. Real smoke runner is
not supplied because the live authority/transport gates are still closed.

## 4. Rollback and decision

Keep uploads/reads disabled, revoke dev credentials using the provider control
plane if needed, keep ordinary website/legacy profile paths available.
Stop admission, verify both durable control acknowledgements and resolve any
in-flight permits independently. Do not reset counters, delete evidence or
retry ambiguous mutations. Preserve journal, receipts and markers; investigate
any retained synthetic objects only through explicitly admitted maintenance.
Record all results in PLATFORM_FILE_STORAGE_PROGRESS.md. Only after successful
actual PFS06B and independent Owner review decide readiness, PR squash/merge
and a separate production activation plan. CI green is necessary, not sufficient.

## 5. PFS06B1 candidate and next acceptance boundary

The control-plane code now has a dev-only Worker/DO entry point and one-attempt
Python HTTPS exchange. The example Wrangler configuration is inactive:
no route or preview, disabled mode, no R2 binding, no automatic deploy.
The Python client requires deliberate construction and enablement, accepts
only the fixed dev workers.dev hostname and has no app/CI/production wiring.
All media SDK fences and PLATFORM_STORAGE_ENABLED=false remain in force.

Before asking the Owner to deploy even a control plane, inspect the actual
account's Workers Free plan, dedicated namespace/provisioning lifecycle,
request/DO-read/write/CPU budget (including denial, retry, bootstrap and
untrusted ingress), other workloads and limits. Do not rely on a budget
alert as enforcement. Cloudflare explicitly documents budget alerts as
notifications, not usage limits:
https://developers.cloudflare.com/billing/manage/budget-alerts/ .
R2 pricing and aggregation remain separate:
https://developers.cloudflare.com/r2/pricing/ .
Do not enable R2 if a zero-invoice boundary cannot be established under
the approved policy. A limited account/control-plane smoke is recorded in
section 6; provider accounting evidence is incomplete.

The dev client enforces certificate verification, no environment proxy,
no redirect/retry, fixed endpoint and signed request/reply, bounded body
processing, async exchange deadline and finite non-refundable local attempts
including a separate emergency reserve. An OS resolver or cancellation
cleanup may delay synchronous return; any late response is rejected.
Limits do not prove Cloudflare-internal attempts, exact wire/header byte
count, provider row charges, or all denied/unauthenticated ingress costs.
Local counters are not durable across process replacement. The remote
singleton is the authoritative ordinary admission counter. No permit is
an R2 mutation authorization. Bootstrap has one local attempt, with a
separate operator key and signed durable acknowledgement. No retry after
uncertain outcomes. Never bootstrap an existing or lost/restored namespace.

Next acceptance checkpoint, **control plane only**, after verified plan,
partition and explicit approval:

1. Review a fresh dedicated dev namespace and exact stable Worker binding,
   protect ingress, select lower measured budgets and a short fixed period;
   verify actual account free allowance, competing traffic and recovery.
   Do not add R2 binding, R2 credentials, public media or production routes.
2. Explicitly provision once in bootstrap mode using the separate operator
   key, then disable bootstrap permanently and remove that key. Verify
   durable state/marker and consistent policy fingerprint. If acknowledgement
   is unknown, disable and inspect; never recreate the object or reset quota.
3. In admit mode, verify signed bounded transactions from two independent
   clients, reject replay and wrong credentials, exercise lost reply and
   stop acknowledgement, confirm exhaustion/expiration and repeat after an
   actual DO eviction/restart without increasing budgets. Verify actual
   provider metrics with reporting lag and all accounting overhead against
   the approved bounds. Return to off. No automated refill or rollover.
4. Only after acceptance decide the R2 wire/admission integration, all
   remaining Firestore/profile/retention/security gates and actual isolated
   R2 smoke. No R2 calls or deployment are part of the current ZIP or CI.


## 6. Isolated control-plane functional smoke (PFS06B1C)

The 2026-12-18 Owner report and separate dashboard inspection are recorded
in PLATFORM_FILE_STORAGE_PROGRESS.md. A dedicated SQLite DO namespace was
provisioned once and the signed protocol, denial, persistence across
redeployment, and stop reserve passed the functional pilot. Worker route
and previews were disabled, mode returned to off, active keys removed and
the temporary management API token revoked. No R2 activation.

Do not interpret blank/zero DO metrics as proof of zero cost. Real eviction,
billing/row/ingress accounting, bounded denial overhead, and a lost live
reply remain unproven. No new deployment or namespace bootstrap is needed
for the synthetic integration checkpoint. The previous acceptance steps
continue to govern any later live test.


## 7. Synthetic media-wire gate (PFS06B2A)

All media SDK hooks still prohibit network dispatch. A fixture-only
exchange tests the signed request envelope, precharged transfer bound,
one-attempt semantics, monotonic deadline, bounded raw response and
verified read metadata/digest. It accepts only the synthetic connection
and an exact HTTPX MockTransport. A successful observation is not a data
result or a permission to complete a reservation. No LIST inventory parser
or real socket factory is provided. Tests must not use real credentials.

The next gate requires accounting for actual provider operations and bytes,
including denial/lost responses and cleanup; a reviewed single-attempt
transport, strict authenticated response/result handling, domain
authorization, and safe reservation settlement. The account-level zero-paid
usage boundary remains unresolved. Do not activate or subscribe to R2
based on the mock test results or a green CI alone.


## 8. Whole-scenario, inventory and local TLS review (PFS06B2B)

The current code validates a proposed six-attempt, single-object scenario
against all supplied global budget windows and separately checks the
ordinary and emergency control-plane partitions. It counts PUT and LIST
as Class A, the two HEAD calls and GET as Class B, and DELETE as
maintenance/downstream work. It includes a full estimated application
envelope, credit allocation and closure overhead, and one stop. It
does not allow a retry or deduct bytes after DELETE. All proposed
charges must fit before starting; this is not a durable grouped
reservation and does not establish that cleanup can run after a stop.
No real absence operation or live closure is authorized by this review.

The published R2 pricing document, reviewed 2026-12-18, still describes
a Standard monthly allowance of 10 GB-month, 1 million Class A and
10 million Class B. Conditional failures after authentication, such
as a failed create-only write, can be billable. R2 storage is based
on daily peak usage aggregated over the billing period. Include
previous as well as concurrent account workloads in the evidence.
Standard storage pay-as-you-go price changes from 2027-01-01 for new
subscriptions; review current pricing before any later activation:
https://developers.cloudflare.com/r2/pricing/ .
R2 implements conditional PUT and ListObjectsV2:
https://developers.cloudflare.com/r2/api/s3/api/ .
Cloudflare's threshold alerts do not stop usage:
https://developers.cloudflare.com/billing/manage/budget-alerts/ .

The inventory XML contract rejects nonconforming or foreign entries,
not silently interpreting them as absence. The actual socket
transport is confined to IPv4 loopback with a disposable TLS trust
anchor. The real signed R2 endpoint stays uncontacted and the SDK
transport fence always denies. This is an engineering acceptance
test, not Cloudflare media acceptance. The local TLS tests require
only the locked dependencies (including the transitive cryptography
package), not an external service or provider credentials.

Keep R2 disabled. To reach a real provider pilot, explicitly review
all of the following together:

- Actual account-wide R2 Standard headroom with billing-period
  peaks, competing consumers and in-flight/uncertain operations;
  account-wide Worker/DO ingress/row/RPC/CPU and downstream quotas
  including unauthenticated traffic. Independently measure and
  constrain provider charge amplification and reporting lag.
- Confirm one exclusive authority and verified period without
  reset; durable grouped reservation and reserved maintenance path
  including failed/lost replies and a separately admitted absence
  proof after all relevant writers have quiesced. No refund on
  uncertainty or on a successful LIST response.
- Approve a tightly scoped live media transport and observed provider
  result contract only after evidence and zero-paid policy are
  resolved. Separately review host authorization, account isolation,
  runtime CAS integration, image processing bounds and rollback.
- Provider-side zero-spend enforcement is not established. If no
  financially safe option meets the strict policy, do not enable
  R2, do not create a paid subscription or API token, and obtain
  a separate decision on an alternative. No production drift
  or automatic upgrade is acceptable.

## 9. Host preparation boundary (PFS05H / PFS04CH)

Verified host admission and a pinned Owner are distinct from storage permission.
The backend host identity adapter is deliberately unmounted; never wire it into
a public route or call Firebase before a bounded ingress/admission gate. The
legacy site profile route now merges only self-edit fields and uses the current
transaction revision and photo fallback. No managed asset is created or served
by this path. Once real attachments exist, replacing/removing a legacy avatar
must coordinate pointer invalidation and metadata lifecycle in the same durable
transaction, or be blocked during migration; deleting a dormant pointer alone
does not authorize deleting an object, settling a reservation or releasing quota.

The Owner page is a policy/readiness view, not a live status API. It cannot report
subscription state, balances, provider usage, quiescence or stop confirmation.
Do not display zero for unknown counters or enable control buttons before a
real authenticated, budgeted authority exists. No new polling, metrics collection
or provider calls were introduced by this preparation.

Before a live host or provider pilot, review the actual isolated emulator profile
transaction, provider billing boundary and authority/absence/settlement gates.
If a free-only hard boundary cannot be established across the relevant accounts
and all ingress, keep the gateway off and agree a different deployment model.
Do not enable R2 just because the code or selected tests are green.

## 10. PFS06C/PFS06D — grouped offline hold and provider release decision

The six-step pilot (PUT, HEAD, GET, one-page LIST, DELETE, final HEAD) is
now reserved all-or-nothing against all four applicable quota scopes by
`OfflinePilotGroupLedger`. It additionally charges its reserve, bounded
transition sequence, optional quarantine and emergency-stop overhead.
The older PFS06B2B per-step arithmetic is not the grouped admission total.
The independent transaction authority still charges every attempt, including
denials and read-only replays. No retry, group or proof bypasses the kill
switch or renews an expired epoch. The group namespace is separate from
ordinary reservation records; its snapshots are not SDK dispatch permits.

Every step has at-most-once claim semantics and a short deadline, and
changes are serialized in the same durable repository. Unknown or late
results require quarantine; the caller must not proceed after an unknown
commit response. The only closure attestation implemented is a synthetic
HMAC fixture over the exact binding, epoch, completed cursor, last-event
time, writer-barrier identity and observation time. It asserts, but cannot
establish, real exclusive-writer quiescence or exact provider absence.
There is no live issuer or cleanup dispatch. Closure retains all counters;
the separate once-only quota release contract is not invoked by this group.

### Financial go/no-go checkpoint — 2026-12-18

**NO-GO for R2 activation under a strict zero-paid requirement.** Reviewed
official documentation:

- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/):
  Standard storage has a free monthly allowance (10 GB-month, 1 million
  Class A and 10 million Class B operations), with usage beyond it
  billable. Quantization/rounding and billing-period usage matter.
- [Cloudflare R2 setup](https://developers.cloudflare.com/r2/get-started/):
  activation involves subscription checkout; do not perform it as part
  of this package.
- [Cloudflare spend management](https://developers.cloudflare.com/billing/manage/spend-management/):
  documented spending limits cover selected services, not R2 in the
  reviewed coverage list, and are not an exact invoice ceiling.
  Budget alerts are notifications, not a synchronous deny mechanism.

No authoritative R2 account-wide provider-enforced zero-spend ceiling has
been verified. This is not a claim about the Owner's actual subscription or
balance; neither was inspected by this package. Internal fail-closed
admission, 70% allocation and the 90% stop reduce exposure but cannot
remove provider-side in-flight work, metering lag, other account consumers,
or unbounded financial effects outside the governor. No real credentials,
subscription, token, buckets, provider transport, upload, activation or
hosting configuration is created or changed. The existing disabled runtime
configuration remains the hard code gate, and the Owner readiness page
now explicitly reports the financial release decision without claiming
access to the account.

Before changing the decision, either establish a documented, independently
enforced zero-spend boundary for all relevant resources or obtain separate
Owner approval of a different provider/deployment model or changed financial
requirement. Do not silently accept a residual billing risk. An actual
provider verification run would additionally need exclusive authority,
real bounded dispatch and authenticated quiescence/absence settlement.

## 11. PFS07A — Owner provider decision (2026-12-18)

The Owner selected Cloudflare R2 as the platform storage provider, including
the documented residual billing risk (option C). Section 10 remains the
historical strict-zero-spend decision. The revised policy targets zero
spend and forbids intentional paid usage, but does not promise a provider
invoice ceiling. This selection is not approval to create a subscription,
issue a credential, deploy a Worker, provision a bucket, or send a real
data request. The explicit code flags remain disabled/strict.

Keep all internal allocations and hard stops: at most 70% of verified
remaining free headroom, at most 90% of that allocation for admission. For
an otherwise unused R2 Standard free allowance, these imply ceilings of
6.3 billion physical bytes, 630,000 Class A and 6.3 million Class B
operations per billing period, subject to tighter daily/global/project/user
and purpose bounds. The provider actually bills GB-month (daily peaks),
not free instantaneous capacity or refundable deletion credits. Account
competition, prior peaks, unconfirmed requests, lag, billing rounding
and downstream infrastructure must still be included, not treated as zero.

Official sources reviewed on 2026-12-18:
- https://developers.cloudflare.com/r2/pricing/
- https://developers.cloudflare.com/billing/manage/spend-management/
- https://developers.cloudflare.com/r2/api/s3/conditional-operations/
- https://developers.cloudflare.com/r2/reference/consistency/

The selected provider does not authorize live dispatch. The separate
PFS07C checkpoint must establish actual account status, a strictly
scoped dev-only bucket/credential, independently budgeted durable
authority and transaction store, bounded ingress, exclusive writers
and a fresh evidence window, and obtain explicit activation approval.
Production profile activation is separate. Do not change the existing
legacy avatar path, enable public URLs, or enable paid usage.

## 12. PFS07B — grouped R2 protocol candidate (synthetic only)

A dedicated six-step runner now combines the previously separate offline
group, budget review and bounded wire mechanisms. The fixed schedule is
conditional create, HEAD metadata, GET digest, one ListObjectsV2 page,
DELETE and negative HEAD. It uses the locked Botocore SigV4 signer directly
(no SDK client, background retries or environment credential resolution).
The target identity and payload digest are bound into the durable group.
Use only a synthetic WebP test object in the acceptance harness; never
a user photo. The accepted credentials are fixed fake values and the only
transport implementations admitted are an exact MockTransport or the
already isolated TLS loopback fixture. No endpoint can reach Cloudflare
through these implementations. This is not a live R2 adapter.

Before the first request, all six operations plus group transaction
overhead fit the global, project, purpose and user quota in one transaction.
The earlier conservative budget review is additionally recomputed for
group overhead, independent authority and its emergency reserve. Check
active status, group claim, epoch and remaining lease before every send;
the claim is refreshed without renewing its deadline. On ambiguous
reservation, claim, network response or finish, stop. A best-effort
quarantine may be impossible after a stop or authority outage. Do not
automatically resume, including after process restart. No automatic
cleanup request after an uncertain write. No retry, redirect, cursor
continuation, raw-body serving or credit. HTTP results are narrow verified
status/body/metadata observations, not durable proof of provider absence.
The final state is AWAITING_PROOF; synthetic closure attestations are
rejected for wire-bound groups. Keep every charged unit.

The test plan checks real locked-SDK signatures with independent HMAC
verification, all six signed steps over literal loopback TLS, fault
injection per step, stopped/uncertain transaction behavior, and a complete
signed sequence with a local Firestore emulator and independent SQLite
admission. This does not establish actual R2 response/platform billing
behavior. A real transport, deployed exclusive authority, verified
provider/account evidence, and authenticated writer quiescence/absence
remain PFS07C prerequisites. The real pilot is explicitly not enabled.

Before PFS07C, inspect the exact green CI head and the local installer
report, then review those prerequisites with the Owner. If real billing
headroom cannot be established, do not create or consume cloud resources.

## 13. PFS07C1 — actual account intake and evidence contract (2026-12-18)

Read-only Owner account dashboard inspection: Billing > Subscriptions showed
one active product, Workers Free; R2 was not listed as active. The user API
token list was empty (this does not establish the state of account API tokens).
No payment, token, bucket, deployment, credential or cloud data request was
performed. No account identifiers, payment details or screenshots are retained
in the repository. Subscription status must be rechecked before later checkout.

R2 S3 credentials are issued from R2 Overview > API Tokens after subscription;
use Object Read & Write for the single dedicated private Standard dev bucket,
not DNS Write or account-wide administration:
https://developers.cloudflare.com/r2/api/tokens/ .
The official free allowance and tariff must be reviewed again before activation:
https://developers.cloudflare.com/r2/pricing/ .

The proposed bucket name is `platform-storage-dev-pilot`. Use one empty private
bucket (no public dev URL, custom domain, other writers or lifecycle automation).
If the name is unavailable, review a separate explicit configuration change;
do not fall back to a production bucket. Do not create it yet.

`pilot_live_preflight.py` records a typed bounded *proposal*, not a signed
provider observation. Account identity, exact plan, target binding and authority
policy fingerprint must match. Every gate is explicitly observed, denied or
unknown; missing/unknown/denied gates block. All checks share a fresh window
of at most 60 seconds for an eventual real one-shot run, with timestamps
from the same reviewed authority period. Recompute the existing full grouped
budget and independent emergency partition; no budget from an unknown value.
The short fixture evidence window does not establish actual provider meter
freshness; historical peak/other workload upper bounds and an independent
exclusive writer barrier must be conservative, even while telemetry is lagged.

Keep the evidence off Git and out of logs. Do not equate asserted OBSERVED
with proof: no provider telemetry issuer or live approval token is implemented.
Even a consistent proposal always returns activation and provider I/O false.
Account-wide headroom, actual scoped credentials, authority and transaction
path, bounded ingress, amplification, quiescence and recovery remain unverified.
The current decision is NO-GO for a real pilot. The Owner's choice of option C
does not authorize checkout, credential creation or real resource consumption.

## 14. PFS07C2 — real-endpoint envelope candidate, no live transport

The same direct SigV4 envelope builder is shared with PFS07B; the existing
fixture entry point continues to reject any real credential/target. The new
dev candidate requires the exact evidence-bound account and dedicated bucket,
credential identity, dev authority fingerprint, unique group, gallery purpose
and separate pilot scope. It will sign only a fixed tiny synthetic WebP with
invented keys in CI. No user photos, URL override, environment credential
lookup, Boto3 client, automatic retries or presigning. No key material or
signed headers should be written to disk or a diagnostic report.

The future transport policy specifies explicit bundled CA roots, hostname
verification, TLS >= 1.2, HTTP/1.1, one connection, no keepalive pool, no
environment/proxy, no redirect and no retry, with the existing bounded timeout.
The constructor arguments are review material, not a constructed network
transport. The candidate's send seam unconditionally denies. The existing
exchange fence still admits only MockTransport and literal loopback.
An evidence review, a signed request or a TLS configuration is not a wire
permit. No runtime route, SDK or settings flag is enabled.

PFS07C3 requires a separate explicit Owner decision. First verify current
account terms and subscription; if separately authorized, activate only R2,
create the private Standard dev bucket, issue a bucket-only Object Read &
Write credential with short expiry, keep it outside Git and the browser, and
verify that no other writers or direct public access are possible. Do not
treat checkout consent as consent for a real data request. Record account
headroom including prior peak and uncertain work, budgeted authority ingress
and DO/RPC/Firestore costs, and a verified real durable transaction path.
A fresh short-lived review alone is not protection against provider metering
lag. Implement/review the real one-attempt dispatcher and ownership/lease
fence, re-sign inside the reviewed live execution window, and demonstrate
stop/quiescence and independent emergency admission without consuming real
resources first. Only then consider a separately authorized real synthetic
object sequence; unknown result means stop/quarantine, retain all charges,
no retry or automatic deletion. A negative HEAD is not settlement proof.
Keep production and managed profile activation out of this pilot.

## 15. PFS07C3 — Owner-approved subscription and dev bucket setup (2026-12-22)

This section updates the historical account/setup facts in sections 13-14;
the live data-plane prohibition remains in force.

| Control | Observed or intended state |
| --- | --- |
| R2 activation | Active after Owner completed checkout |
| R2 standard monthly free allowance | 10 GB-month, 1M Class A, 10M Class B |
| Dashboard initial usage | 0 B / 0 Class A / 0 Class B / $0.00 billable |
| Bucket | `platform-storage-dev-pilot` only |
| Jurisdiction / SDK endpoint | EU / `https://<ACCOUNT_ID>.eu.r2.cloudflarestorage.com` |
| Default storage class | Standard |
| Public access / dev URL / custom domain | Disabled / disabled / none |
| CORS / locks / notifications | None / none / not enabled |
| Default multipart abort | Enabled, after 7 days; no multipart in pilot |
| Provider Data Access Logs | Unavailable for jurisdictional buckets |
| R2 Account and User API tokens | Both lists empty at inspection |
| R2 data-plane requests / production activation | No test dispatch / disabled |

The observed account usage window was December 22 to January 22; the
new bucket page separately showed December 1 to December 22. The two
dashboard displays do not establish an authoritative billing epoch or
all preceding/concurrent storage peaks. Preserve the current limits:
70% of independently verified remaining free allowance and a hard
admission stop at 90% of that allocation. On an otherwise unused full
monthly Standard allowance, at most 6.3 billion physical bytes,
630,000 Class A and 6.3 million Class B operations; actual pilot caps
must be much smaller and include all independent downstream work.
Never use the physical limit as a provider GB-month accounting substitute.
The R2 checkout had $0 base fee and monthly overage authorization.
No provider-side zero-spend hard cap is established. No Workers Paid
upgrade was made. Recheck plan, usage, all writers and terms before use.

### Credential provisioning (deferred until PFS07C4 gate)

Do not issue a key just because R2 is now active. At the ready checkpoint
explicitly authorize a new dev-only User API token (or independently
review an equivalent short-lived account credential), Object Read &
Write, restricted exclusively to the named EU bucket. Require at most
seven days of provider-issued validity; use a shorter duration if practical.
No Admin permission, all-bucket grant, IP bypass, production credential
or automatic rotation. Review the provider's actual scope and expiration
controls and record only sanitized state, never secret or raw IDs.
Store credentials outside Git and the browser in the approved dev-only
secret environment; no CI secrets or public URLs. Revoke after the test
or when the gate stops, then verify actual revocation independently.

The inert review now requires that the credential's reported issuance
and expiry bind to the same hashed target/key identity. They must cover
the entire review interval and a conservative 60-second expiry margin,
within the maximum 7-day validity. The current EU bucket must match the
dev evidence; server/SDK general configuration remains unchanged.
The diagnostic `credential_window_status` distinguishes missing, invalid,
wrong target, not yet valid, expired, expires too soon and valid windows.
Even valid timing does not prove a token is active or limited to the bucket.
A revoked, incorrectly scoped or unavailable token denies the gate.
If a later request returns an authentication error, first reconcile
expiry, actual provider token status, scope, exact EU endpoint and clock
without replaying the request or logging an authorization header. Do not
create a new token to hide an uncertain outcome. Keep the entire reservation.

### Independent gates still open

- Demonstrate exclusive actual durable authority/transaction namespace,
  bounded ingress and failure/stop/quiescence before any media dispatch.
  Do not bootstrap or reset the previously stopped control-plane object.
- Review actual provider/transport limits, account-wide prior peaks and
  competing workloads, metering lag, all downstream allowances and
  emergency partition. Require a fresh verified evidence window; UI
  counters alone are not evidence of full headroom.
- Decide bounded first-party audit/receipts and independently attested
  absence without R2 Data Access Logs. No cross-jurisdiction fallback.
- Implement and review a real, one-attempt, dev-only dispatcher bound
  to a fresh durable claim, exact target/key/bytes and lease. Authentication
  failure is not permission to retry; unknown outcomes stop/quarantine.
  Keep existing SDK/live route fences until reviewed. Real synthetic
  PUT/HEAD/GET/LIST/DELETE/HEAD cycle needs separate permission.
- Do not turn on `PLATFORM_STORAGE_ENABLED`, mount public routes, serve
  user photos, consume unverified quotas, use actual S3 keys in CI, or
  merge Draft PR #426 based on subscription availability or green code
  checks alone.

## 16. PFS07C4A — exact budget and claim rehearsal; live gates stay closed

The previously proposed budget cannot override a durable quota document.
Before charging all four scopes, the reviewed group path compares the exact
control generation and billing/daily interval, the proposal's plan binding,
validity window, and every global metric/window allocation and used counter
inside the same transaction. A mismatch is a denial even if both separate
calculations would admit. Reconcile the evidence independently, never
silently overwrite a counter, use an old report, or automatically retry.
The group expiry also cannot outlive the reviewed window. This additional
check uses existing document reads and the existing independent allowance.

The new dev sequence uses only the fixed invented connection in rehearsal.
It signs a new exact envelope only after each claim, checks the refreshed
lease and admission again, enforces a monotonic deadline with the verified
wall-clock window, verifies the exact response, and advances one step only.
A declined or ambiguous result, late claim/response, or unknown commit
stops the whole cycle with all charges retained. A lost reservation reply
does not grant ownership or permit quarantine of an unknown group.
Best-effort quarantine can fail. Attempt one independently budgeted stop
even then; if a stop reply is uncertain, do not automatically retry or
read it as success. A successful six-step rehearsal also attempts stop.
BOTH_ACKNOWLEDGED is not proof of drained provider work or absence.

The private real socket candidate checks the exact envelope and uses the
reviewed concrete HTTPX transport settings; the code release latch is
false and the live entry point unconditionally denies. Tests intercept
the transport factory, including redirect denial; no real network traffic.
The public synthetic transport fence is unchanged. The rehearsal may
use only the exact invented connection and distinct MockTransport objects.
No real credential can be passed to that path. Do not wire this module
into any public or production route. Do not flip the code latch to bypass
the independent authority and operator decision.

The optional local-demo Firestore acceptance exercises confirmed durable
transactions with real local SQLite independent admission. Run it only
against the explicitly isolated, already-running loopback emulator, with
PFS_RUN_FIRESTORE_EMULATOR=1 and FIRESTORE_EMULATOR_HOST=127.0.0.1:<port>.
It must pass (not skip) before accepting the next release gate. The usual
pytest suite collects the new default regression tests automatically; CI
without the explicit emulator opt-in skips only the emulator scenario.

### C4B go/no-go

This is a software acceptance checkpoint, not live account acceptance.
The exact live authority identity, exclusive writer and transaction
namespace, real budget/counter provenance, verified account-wide prior
peaks, competing consumers, reporting lag, bounded ingress/CPU/RPC and
charge amplification have not been established. An application envelope
bound does not cap DNS/TLS transport or HTTP parser buffers and provider
billing. Before any real send, review those conservative upper bounds,
in-flight cancellation and process stop behavior, and ensure sanitized
first-party receipts without HTTP client trace/URL logging. All previous
public access, production, SDK and no-refund gates stay in force. Keep
the previously stopped authority namespace stopped. No permanent token,
automatic retry, automatic reset, R2 request, activation or merge until
the appropriate subsequent gate is explicitly satisfied.

## 17. PFS07C4B — local-only proposed smoke-test authority

This section splits the first synthetic smoke-test path from the future
distributed authority acceptance in section 16. The existing live gate,
production restrictions and cloud emulator acceptance are unchanged.
Do not treat this local alternative as approval of real network I/O.

The private local journal has two files, under an explicitly prepared,
exclusive local directory: journal.sqlite stores control, scope/group
documents and a one-use latch; admission.sqlite contains the independent
finite transaction/stop allowance. Use private filesystem ACLs and a
dedicated non-public single process. Never put these files in Git, on a
synced directory, an ephemeral deployment disk, a shared cluster or on a
network drive. Never copy or restore them to rerun a pilot. New directory
creation is explicit and must not follow an unknown result. Missing files
must not be recreated. Partially initialized directories are retained for
investigation. Do not place any real key in the journal. The local
rehearsal API accepts invented credentials only.

The new journal commits its consumed bit before any execution port
escapes. One SQLite transaction serializes competing opens. The
transaction port restricts keys to the bound control, four quota scopes
and one planned group, enforces one callback/transaction, read-before-
write and declared costs, commits synchronously, and stops on expiry or
clock reversal. Emergency control writes have a separately admitted
allowance and cannot access the group/scope documents. Failure rolls
back only the current document transaction; independent previously
charged transaction counts are not refunded. A successful mock cycle
retains the full group reservation and disables the authority. A later
application/process crash cannot re-acquire this same journal. A trusted
operator can bypass local guards with backups or alternate directories:
this is not a cloud authorization boundary.

### Account-wide R2 readiness checklist (independent of code CI)

Dashboard observation dated 2026-12-23: active R2, dedicated private EU
Standard bucket empty, no R2 account/user tokens listed; displayed
Dec 22–Jan 22, Class A 11, Class B 5, current storage 0 B, $0 billable.
Provider/dashboard management traffic may contribute; origin is not
verified. Record only these observations; the remaining values below
must be actually bounded before release.

1. Confirm Standard free-tier billing window and all account R2 consumers,
   including dashboard activity, other API credentials, Workers bindings,
   public domains, imports, lifecycle/multipart work and any competing
   activity. Freeze competing writes; no public bucket or other clients.
2. Establish full-account upper bounds on historical daily storage peaks
   and metering lag (including unknown/in-flight activity and rounding).
   Use the full-period operation counts plus unobserved upper bounds also
   for proposed daily rows. Current empty-bucket bytes are not evidence
   of past peaks. Unknown evidence blocks, not zero.
3. Review provider amplification/rounding, TLS and network safety,
   operator audit receipts, failure/revocation and independent absence
   procedure. No automatic retries or cleanup following uncertain results.
4. The local proposed allocation is capped at 64 KiB, 16 attempted Class A
   and 32 attempted Class B; use the smaller amount if the 70% residual
   limit requires it. At 90%, reject further admissions. The nominal
   fixed schedule is one synthetic PUT, HEAD, GET, bounded LIST, DELETE
   and final HEAD (2 Class A, 3 Class B, 1 deletion). Reserves are
   not refunds; do not plan additional calls.
5. Recheck the fresh reviewed evidence at release. Real scope must be
   the single private bucket, Object Read & Write, not account admin;
   verify actual provider expiry within seven days and enough validity for
   the bounded cycle. Secure local credential delivery and prompt
   revocation need a separate approval. A 403/expiry is a stop, not a
   retry or a reason to silently create a replacement key.

Cloudflare references checked 2026-12-23:
- https://developers.cloudflare.com/r2/pricing/ (Standard free allowance,
  storage GB-month based on average daily peak, operation rounding).
- https://developers.cloudflare.com/r2/api/tokens/ (scope and EU endpoint).
- https://developers.cloudflare.com/billing/ (billing tools do not imply
  a guaranteed R2 spending cap; review actual account feature availability).

The local journal and proposal review cannot prove Cloudflare usage,
revocation, provider quiescence or billing. The first real network release
is separately gated; any SDK-based cloud/production release still needs
the independent emulator/authority tests and account review. Leave the
draft unmerged and all application feature gates unchanged.

## 18. PFS07C5A — bounded interactive local command candidate

The Owner authorized the future conditional token and single synthetic cycle
on 2026-12-23; no token was created or provider request sent. The new
operator-only candidate is `python -m app.platform_storage.pilot_local_release`
from the backend environment. It is never invoked by the web server or CI
against real credentials. The default invocation takes only a non-secret
JSON account review file and validates its structure, freshness and proposed
R2 allowance; it does not fetch or certify provider telemetry. The optional
execution mode is deliberately still code-disabled in this checkpoint,
before even reading credentials, touching the journal or opening sockets.
Never override that release latch locally. In particular no local fixture
or assertion of OBSERVED may release cloud access.

Use the packaged evidence template **outside the repository**. Leave
unknown facts null/false; the command must reject them. Account binding is
SHA-256 of the exact 32-character account ID (no raw ID in the review).
Billing/daily start and end and evidence capture/deadline are explicitly
verified UTC epoch milliseconds, not guessed dates. The complete review
is valid for at most 60 seconds. Do not automatically refresh its
timestamp without a genuinely fresh account review. For each metric
supply the complete account-period usage bounds; storage means historical
daily peak upper bound (not current empty size); counts include recorded
operations plus separately bounded metering lag and competing work.
The same full-period operation bound also feeds the conservative daily
restriction. All seven applicable account/recovery checks must be
supported by independently reviewed facts. The two distributed gates
are marked LOCAL_ONLY, never OBSERVED: the local command has no Worker,
DO, Firebase, Render or Vercel network I/O.

Once separately released, start only from a private interactive terminal,
using the dedicated non-synced, access-controlled directory under the
operator's home `.pfs07c5-single-use`. Ensure Windows ACLs/private disk
before use, and no prior run or other copy. The candidate requires explicit
scope/expiry verification in Cloudflare and a typed cycle confirmation,
does not read key/secret from shell arguments or environment, suppresses
library logging and refuses echo fallback for secret prompts. The key
still exists in process memory and may be exposed by privileged debugging
or crash dumps: use a trusted machine, not cloud CI or a shared terminal.
No seed file, local journal, Git history, test fixture, screenshot or
chat may contain the raw credentials. The independent local admission
and transaction journal is consumed before the first possible send.

Success is the six expected statuses 200, 200, 200, 200, 204, 404 plus
BOTH_ACKNOWLEDGED stop. A 403, expired or unverified token, timeout,
unknown reply, interruption or unexpected body does not permit another
attempt; revoke the token and preserve the journal. Even the exact
successful sequence only gives a point-in-time negative HEAD and local
stop; independently confirm credential revocation and bucket absence,
do not refund charges or claim provider quiescence from local receipt.
If an object persists, a separately reviewed and authorized recovery
procedure is necessary. No auto-cleanup or repeated negative HEADs.
The provider's no-cost allowance is not a hard spend ceiling; pricing
update reviewed 2026-12-23: existing R2 Standard PAYG subscriptions move
from $0.015 to $0.0185/GB-month on March 15, 2027; free allowance unchanged.
See https://developers.cloudflare.com/changelog/post/2026-12-08-r2-pricing-update/
and https://developers.cloudflare.com/r2/pricing/ .

Account observations as of 2026-12-23: 0 objects, 0 B, Class A 14,
Class B 5, $0.00 billable, no listed R2 tokens. Dashboard bandwidth
only counts >=100 KiB and is unsuitable as proof of prior peaks. Owner
confirms no outside use; this narrows the competing workload risk but
does not independently establish metering-lag upper bound. Before
issuing an actual token, verify the remaining whole-account and transport
gates. This checkpoint does not open the network path, change quota,
activate storage, or merge the draft.

## 19. PFS07C5B — execute the approved single local microtest

**Historical instructions — completed and retired on 2026-12-24.**
Do not create another token or run this command again. See section 20.

This narrowly supersedes section 18's execution denial ONLY for
`--microtest`. The generic `--execute`, provider SDK, normal
application and distributed live path still deny. On 2026-12-23 the
Owner explicitly accepted the additional half-free-tier estimate for
one synthetic cycle despite the unavailable absolute provider bounds.
No paid use, repeat, user media, new storage or production activation
approved. No key created by the package itself.

Before issuing the token, confirm the latest CI and account view:
one private empty Standard EU `platform-storage-dev-pilot` bucket,
0 B, $0.00 billable, no existing R2 tokens, no outside use/Workers
bindings, migration, public endpoint, competing writes or lifecycle
activity. Confirm period Dec 22–Jan 22; if it changed or any fact is
unknown/contradicted, stop. Freeze other clients; no concurrent
console mutations. The half-free allowance reserve is a conservative
operator estimate in addition to fresh dashboard counts, not a Cloudflare
attestation or proof of no billing. Do not proceed with new uncertainty.

Use a private normal terminal, not a transcript, remote terminal, CI,
shared or synced machine. In the local Cloudflare dashboard create only
one temporary **User API token**, **Object Read & Write**, **specific
bucket** `platform-storage-dev-pilot`, shortest TTL available, maximum
7 days, and verify actual selected permissions and expiration. Record
the UTC time just before issuance (conservative lower bound) and the
verified UTC expiry; a conservative earlier expiry bound is acceptable
only if the actual TTL has separately been verified within seven days.
Never send credentials in chat or store them in a project file, shell
arguments, clipboard history, CI, screenshots or output logs. If
credential expiry or scope is uncertain, revoke rather than testing.

From the updated dedicated branch's backend directory:

```powershell
uv run --locked python -m app.platform_storage.pilot_local_release --microtest
```

The command prompts for account ID, masked Access Key ID and Secret,
UTC ISO dates/times of the issuance/expiry lower bounds (include +00:00),
and the scope confirmation `VERIFIED BUCKET ONLY TOKEN`. Supply the
displayed billing dates in ISO YYYY-MM-DD. With the fresh account
dashboard available, supply the exact displayed A/B counts and enter
`VERIFIED PRIVATE EMPTY STANDARD EU AND EXCLUSIVE` only after checking
all account, local filesystem and recovery prerequisites. Enter
`APPROVE ESTIMATED HEADROOM AND RUN ONCE` within 60 seconds of the
fresh review. A nonzero current storage, nonzero billable usage, another
consumer, invalid credential, insufficient headroom, boundary date,
unknown count or uncertain gate means abort. Do not substitute zero
for a missing field. Do not copy/restore/delete the single-use journal
or repeat after an error.

Expected sanitized result: steps [200, 200, 200, 200, 204, 404],
stop both acknowledged, closure_proven false, revoke_credential true.
Immediately revoke the token on the local Cloudflare panel, verify it
is no longer listed, and independently check bucket empty. On error
or uncertainty revoke immediately and do not retry or automatically
delete; preserve journal and report the failure. Copy only the sanitized
JSON/result, not credentials or screenshots containing them. Record
later dashboard usage after metering catches up; zero billable usage at
a single instant is not a guarantee. Continue the Draft PR without
merging; distributed authority acceptance is still required.


## 20. PFS07C6 — retire the local pilot and continue offline acceptance

PFS07C5B completed with expected statuses 200, 200, 200, 200, 204,
404 and both stop acknowledgements; closure_proven remains false.
The pilot bucket was independently observed empty, and after the
Owner revoked the temporary scoped token both token lists were
empty. The local release is closed. Keep the consumed journal private
and unchanged; do not delete, copy, restore, reissue or retry. The
generic socket and normal provider/application routes still deny.
Point-in-time billing displayed $0.00; delayed or final provider
charges are not certified by this observation.

The next acceptance is local only. With the previously installed
Firestore emulator running on a trusted private loopback port, run
only the explicit test selection below from the backend directory.
The external installer can run this selection automatically when
given the verified loopback host. The adapter independently requires
the explicit opt-in, literal 127.0.0.1 host and fresh demo-pfs-* test
namespace with anonymous credentials. Never use a live Firebase
project. Do not enable the opt-in in deployed/runtime environments.

```powershell
$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"
$env:PFS_RUN_FIRESTORE_EMULATOR = "1"
uv run --locked python -m pytest -q tests/test_platform_storage_wire_emulator.py tests/test_platform_storage_quota_firestore.py::test_real_local_emulator_restart_and_single_claim tests/test_platform_storage_metadata_journal.py::test_local_emulator_metadata_journal tests/test_platform_storage_metadata_journal.py::test_local_emulator_lost_claim_reply tests/test_platform_storage_live_dispatch.py::test_dev_rehearsal_with_emulator_transactions
Remove-Item Env:PFS_RUN_FIRESTORE_EMULATOR,Env:FIRESTORE_EMULATOR_HOST -ErrorAction SilentlyContinue
```

The expected result is nine passing cases with no skip, xfail or
unexpected failure. If a local emulator is not running, start the
previously approved local emulator, not a deployed Firebase service.
Normal CI intentionally does not contact an emulator. Emulator
acceptance is a prerequisite for the next distributed-authority
review, not authorization to deploy or a guarantee of no spending.
