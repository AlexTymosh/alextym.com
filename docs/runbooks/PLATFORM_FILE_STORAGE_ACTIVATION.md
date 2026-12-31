# Managed platform storage: finite account activation runbook

## Scope and decision

The foundation was merged in #426, squash 1b21d0ccd71ce25d82cddd4896e52242bb230618;
CI run 51866376766 succeeded. The activation code was merged in #435,
squash 41420c93f56d6862b6d3ce3d922567e2c5a86875. PR #436 (squash
8c3d5c36ec86b05943d5fd4d91a037cd37fa4ec1) introduced isolated delivery.
The service-auth follow-up supersedes the browser Access login and compiled
plan v2. It does not bootstrap or reset any previous namespace. The previous R2 one-shot is retired;
do not create a replacement S3 key or replay it.

The managed runtime uses a narrow, separate Cloudflare-native data plane:
a single EU SQLite Durable Object, one fixed object name, and a single
private EU Standard R2 binding. No S3 secret in Render, no public bucket,
no reusable signed GET URL, no client-supplied object locator. The existing
provider-neutral contracts, account authorization and bounded image processor
remain; the earlier Firestore-based offline prototypes and all their
live-socket latches remain unchanged. The new runtime uses the DO for both
metadata and reservation, removing the need for per-file Firestore journal
writes. Authentication still uses the existing host Firebase identity
boundary; this is not a second free Firestore partition.

The service-auth architecture uses one first-party hostname, for example
`https://storage.example.com` for `https://example.com`. Protect the exact
hostname with a self-hosted Cloudflare Access application using only
Service Auth for one specific backend service token. Allow exactly one
public path override, `/v3/delivery` (no trailing slash or wildcard).
All other paths remain behind Access, and the code accepts only the
service paths `/v3/service/managed` and `/v3/service/probe`.
Verify the provider-authenticated `ctx.access.aud` on service requests;
never accept forwarded Access headers as authentication. No workers.dev,
preview ingress or public bucket.

The existing Firebase session identifies the user; FastAPI verifies
current personal Lab admission and a finite reviewed cohort before signing
the short-lived, one-use POST envelope. The immutable v3 plan pins one
Owner hash first and at most seven explicitly selected member hashes, sorted.
The single EU DO checks the cohort, admin role and exact asset owner
independently. Owner administration does not grant access to members'
images. Only the Owner can inspect global counters or stop the release.
No browser Cloudflare account, second login, Access cookie, Firebase token,
or service secret is sent to the storage origin. The permit is a short-lived
bearer capability for one exact account, asset and variant; Origin is a
browser constraint, not proof of identity. A stolen unused permit may be
redeemed once before expiration. Keep permits out of URLs, logs, storage
and third-party analytics; no automatic retry or cache.

Public unsigned requests can reach the Worker on that exact path, but
malformed/expired/forged/cross-action requests are rejected before DO/R2.
Valid permit replays can invoke the DO (and consume compute), but the
DO consumes the ticket durably before its only R2 read. Access does not
protect this path from request exhaustion; independently bound public
ingress and replay cost before live routing with R2. Do not replace those
bounds with CORS or a rate limit assumed to be an exact global cap.
Cloudflare Workers Free limits are account-wide; other services may be
affected by exhausted capacity. The physical stop is mandatory.

The host receives only a small JSON permit, never a retrieved image.
Upload bytes still traverse Vercel/Render for bounded trusted Pillow
re-encoding. The first release is a finite reviewed account pilot for
private self-owned image assets, not general production or live profile
attachment. The existing avatar and SamePlace behavior remains unchanged.
Cross-user sharing (including Friends Notebook), project grants/attachment,
safe membership changes, long-term verified rollover and deletion closure
require separate engineering. There is no self-service enrolment or
additional quota per account; all pilot users share the same global caps.

## Independent cost review; do not guess

Official references reviewed 2026-12-27:
- https://developers.cloudflare.com/workers/configuration/cloudflare-access/
- https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/
- https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/
- https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/
- https://developers.cloudflare.com/workers/configuration/routing/custom-domains/
- https://developers.cloudflare.com/r2/pricing/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/durable-objects/platform/pricing/
- https://developers.cloudflare.com/billing/manage/spend-management/
- https://developers.cloudflare.com/workers/platform/spend-management/
- https://developers.cloudflare.com/r2/api/workers/workers-api-reference/
- https://developers.cloudflare.com/durable-objects/reference/data-location/
- https://firebase.google.com/docs/firestore/quotas
- https://render.com/docs/outbound-bandwidth
- https://vercel.com/docs/plans/hobby

R2 Standard free allowance: 10 GB-month, 1M Class A and 10M Class B per
month; storage is average daily peak and billing rounds up. It is not a
provider invoice cap. Workers Free request ceilings are account-wide.
Workers/DO spending limits cover their own products, not R2; alerts alone
do not prevent charges and enforcement can lag. Firestore free quotas are
project-wide with daily reset around Pacific midnight. Render outbound
bandwidth can incur charges; Vercel plans and actual quotas must also be
checked. Do not upgrade any plan or alter other workloads to pass a check.

Collect actual entitlement, period boundaries, observed previous usage,
conservative competing usage and lag/in-flight upper bounds for every row
in the generated private review. Use decimal bytes for R2 and Render, binary
where the provider uses GiB. For R2 bytes use a bound on historical daily
peaks plus outstanding physical occupancy and other future writes, not
the displayed current bucket bytes. Do not infer zero from an empty
bucket or no listed credentials. A charged byte is retained in the
application accounting even following successful deletion.

The v3 review compiler requires the verified service-only Free Access
policy, exact public delivery boundary, public ingress bound and finite
account cohort. These gates are separate from actual R2 authorization.
V1/V2 compiled plans and receipts are not accepted, including as renewal
plans. Check that no v2 managed namespace has ever been bootstrapped; if
one exists, stop for approved migration rather than provision another.
The review compiler rejects unknowns, stale evidence, mismatched accounts,
cross-period leases, unsupported caps and all unconfirmed gates. It computes
70% allocation of residual independently per metric, then 90% hard stops.
The managed runtime has additional lifetime allocation ceilings (16 MiB,
200 A, 500 B and 100 tickets; hard stops 14.4 MiB approximate, 180 A, 450 B,
90 tickets); the smallest reviewed allocation applies. A PUT costs two
Class A attempts times the reviewed amplification multiplier, plus both
variant byte sizes. GET uses the reviewed Class B multiplier; deletion
revokes first, performs at most two R2 delete calls and does not refund.
88 ordinary tickets and two emergency tickets are within the 90-ticket
stop; each ticket admits one authentication attempt and one matching
operation. Admission is durably committed before the host verifies Firebase;
data reservations are durably committed before R2. Unknown mutations freeze
the plane and retain charges. A stop blocks new operations; already-dispatched
I/O cannot be cancelled or assumed absent.

The other resource rows are review partitions, not runtime provider
meters. Establish whole-lease upper bounds separately for public rejected
ingress, authenticated forwarding/replay/timeout, provider amplification
and duration (including service-token and probe overhead), SQLite rows and retained storage, Firebase Auth/Firestore,
Render outbound, Vercel transfer/invocations. Include actual conservative
upper bounds for retries inside provider identity SDKs, host replicas and
rest of the site's consumers, not only successful storage operations. The
review floors are not measured upper bounds. If ingress, metering lag,
provider amplification, non-rollback or any competing consumers cannot
be bounded, **stop; do not deploy a live gateway**. This approval is distinct
from the old one-shot risk acceptance. Complete the actual account review
and explicitly accept the remaining nonzero billing risk, or leave disabled.
No account dashboard values are fetched or certified by the compiler.

## Local acceptance versus deployed jurisdiction

Pinned workerd does not implement jurisdiction restrictions. The actual
deploy entrypoint retains the EU-only namespace guard and additionally
verifies the canonical fixed EU object ID. It explicitly refuses requests
when provider Access context or EU jurisdiction is unavailable. The local
acceptance test verifies service refusal by the native deploy entrypoint without
provider Access; portable tests independently exercise the EU guard. It
then uses an isolated synthetic-only entrypoint with local namespace identity
and a simulated Access identity for
SQLite/R2 lifecycle and stop testing; the shared controller, signatures,
quota and storage code are unchanged. No production configuration references
the fixture. The receipt requires `deployment_fails_closed=true`,
`jurisdiction_verified=false`, `provider_access_verified=false`,
`direct_delivery=true` and `provider_io_enabled=false`.
Real Access enforcement, public path override, ingress and EU location verification remain separate live gates. Do not deploy
the test-only fixture or treat its result as proof of EU residency.

## Setup (operator only, after CI and no-skip local runtime acceptance)

Zero Trust Free activation is a separate billing agreement. The provider
checkout may require permission to charge for overages. Do not accept
terms or activate the subscription under a strict no-overage condition.
Obtain the Owner's separate informed decision first; only the service
token will use Access in this release. No ordinary user seat is needed.
No platform upgrade or paid service is authorized by this runbook.

Use a private nonsynced directory outside Git. Examples assume PowerShell
and the dedicated storage checkout. All operator-generated files are
non-secret but private. No command below runs during CI or ZIP installation.

```powershell
Set-Location "$HOME\Documents\_FastAPI_Template\alextym-platform-storage"
git fetch origin --prune
git switch main
git pull --ff-only origin main
$repo = (Get-Location).Path
$private = Join-Path $HOME ".pfs-managed-private"
New-Item -ItemType Directory -Force $private | Out-Null
$account = Read-Host "Cloudflare account ID (not an API key)"
$site = Read-Host "Exact HTTPS site origin (no trailing slash)"
$origin = "https://storage." + ([uri]$site).Host
# Copy the audience of the exact service-only Access application after approved setup.
$aud = Read-Host "Access application audience tag (64 lowercase hex)"
$accessFlags = @("--site-origin", $site, "--access-aud", $aud)
Set-Location "$repo\backend"
uv run --locked python -m app.platform_storage.activation_operator template --account-id $account --prompt-actors --output "$private\review.json"
```

The masked prompts accept the configured Owner Firebase UID, followed by
zero to seven allowed, already admitted personal account UIDs (blank to
finish). Verify admission independently. The local tool persists only the
hashes, not UID strings; it does not verify identities or grant access.
Keep this private. A member cohort cannot be altered by a lease extension.
Save the review outside Git and never submit private hashes or secrets
in chat or logs.

Fill review.json only with supported evidence. Every null/false is an
intentional blocker. Choose a lease no longer than 24 hours and ending
before every actual provider period boundary. Timestamps are UTC epoch
milliseconds. Use the actual observation time, never simply refresh a
timestamp without a new review. The first review must be at most 15
minutes old when the plan is compiled and at bootstrap. Keep this private
directory protected by local OS ACLs. The compiler performs no cloud I/O.

```powershell
uv run --locked python -m app.platform_storage.activation_operator config --account-id $account --origin $origin --mode off --site-origin $site --output "$private\off.json"
uv run --locked python -m app.platform_storage.activation_operator config --account-id $account --origin $origin --mode probe @accessFlags --output "$private\probe.json"
```

Before creating a probe route, obtain approval for the no-R2 protected
ingress check, verify account cost limits and activate the Free Access
subscription only with its separate approval. In Cloudflare Zero Trust
create a self-hosted Access application for exactly the storage hostname
(not the main site, wildcard hostname or account-wide Worker protection).
Initially protect every path. Configure **only** a Service Auth policy
for one scoped short-lived backend service token. No human Allow policy,
no broad email domain, no Everyone/Bypass. Once the protected probe and
physical route stop are verified, configure the exact public path override
`/v3/delivery` only while testing the no-binding probe deployment. Verify
signed-out access to it returns an application denial, never an Access
login prompt, image, redirect or DO access. All service paths must still
require the token. Check TLS, normalized paths, no workers.dev/preview,
no public R2 domain, the actual application AUD and the full account
cost/abuse bounds. Service token ID and secret stay off the browser.
If a boundary or provider policy cannot be verified, leave the Worker
off. No R2 binding or operation is permitted during this setup.

If review fails, do not create a config by hand or change latches. Confirm
the latest verified CI and the scope of the temporary Workers deployment
credential before any deploy. Obtain a reviewed Wrangler version using
the official registry; install it in an isolated private npm directory,
not into the repository. Use a scoped deployment credential locally,
not in Git or CI. Do not request R2 S3 credentials. Verify this account has
one private, empty, Standard EU pilot bucket with no other writers or
tokens. Confirm the actual Workers plan is Free without automatic
upgrade. Confirm no other managed deployment/namespace exists.

```powershell
$wranglerVersion = Read-Host "Reviewed exact Wrangler version (no latest tag)"
if ($wranglerVersion -notmatch '^\d+\.\d+\.\d+$') { throw "Exact version required" }
$wranglerPrefix = Join-Path $private "wrangler"
New-Item -ItemType Directory -Force $wranglerPrefix | Out-Null
npm.cmd install --prefix $wranglerPrefix --save-exact --no-fund --no-audit "wrangler@$wranglerVersion"
if ($LASTEXITCODE -ne 0) { throw "Wrangler installation failed" }
$wrangler = Join-Path $wranglerPrefix "node_modules\.bin\wrangler.cmd"
& $wrangler whoami
```

Review that whoami matches the intended account. Cloudflare deployment is an
explicit state change. Do not deploy if any gate is unresolved. Create a
disabled deployment first (no R2 binding, no workers.dev route) and only
then perform the separately approved Access probe. After the probe and review, configure two independent random 32-byte hex keys generated securely
in a password manager. Do not print or paste into a command line, chat,
repository, shell history or a transcript. The shared key goes into the
Worker secret and later Render only; the temporary bootstrap key goes into
the Worker and a masked local prompt only.

```powershell
& $wrangler deploy --config "$private\off.json"
if ($LASTEXITCODE -ne 0) { throw "Disabled deployment failed" }
# Only after the exact hostname Access application has been checked:
& $wrangler deploy --config "$private\probe.json"
if ($LASTEXITCODE -ne 0) { throw "Protected probe deployment failed" }
```

Before the path override, check the exact `$origin/v3/service/probe`
without credentials in a private browser; it must refuse or require Access.
Use the built-in masked one-shot service check, in the private terminal
only. Enter PROBE and the Access service token's two fields, not R2 keys:

```powershell
uv run --locked python -m app.platform_storage.activation_operator probe --origin $origin --site-origin $site
```

Expected: Protected probe acknowledged. No R2 operation requested.
This command performs one GET with redirects and retries disabled.
Establish a separately approved finite budget for these checks. Add only
the exact `/v3/delivery` public path override in this no-binding mode.
Validate signed-out GET and invalid POST at that path fail closed with
application denial, no redirect/cookie/Access login. Verify neighboring
paths and service requests without the token remain protected; do not
send real images or permits. Confirm no alternate Worker route, no R2
binding and no DO calls. Remove the route and test the physical kill
switch in this mode. Recheck the service is not reachable. No retries
after ambiguity; preserve private redacted outputs, do not log credentials.
Verification of a probe does not establish account-wide cost bounds.

Now fill the v3 review with actual evidence and obtain a separate explicit
decision on residual billing risk before enabling R2. Do not reuse the
old one-shot acceptance or hand-edit a compiled plan.

```powershell
uv run --locked python -m app.platform_storage.activation_review "$private\review.json" --output "$private\plan.json"
if ($LASTEXITCODE -ne 0) { throw "Review refused" }
uv run --locked python -m app.platform_storage.activation_operator config --account-id $account --origin $origin --mode bootstrap @accessFlags --plan "$private\plan.json" --output "$private\bootstrap.json"
if ($LASTEXITCODE -ne 0) { throw "Bootstrap configuration refused" }
& $wrangler secret put PFS_MANAGED_KEY --config "$private\off.json"
if ($LASTEXITCODE -ne 0) { throw "Shared key setup failed" }
& $wrangler secret put PFS_MANAGED_BOOTSTRAP_KEY --config "$private\off.json"
if ($LASTEXITCODE -ne 0) { throw "Bootstrap key setup failed" }
& $wrangler deploy --config "$private\bootstrap.json"
if ($LASTEXITCODE -ne 0) { throw "Bootstrap deployment failed" }
uv run --locked python -m app.platform_storage.activation_operator bootstrap --plan "$private\plan.json" --origin $origin --site-origin $site --access-aud $aud --attempt "$private\bootstrap-attempt.json"
```

Bootstrap has no R2 binding. It consumes a locally retained attempt record
before its single signed HTTPS request. If any call fails, do not retry,
reset the DO, change epoch/namespace, or delete the attempt journal. Disable
the deployment and review. After the confirmed receipt, delete the
temporary bootstrap secret and verify it is absent. Never restore it or
roll back to a bootstrap version. Only the same namespace and existing
provision marker can serve.

```powershell
& $wrangler secret delete PFS_MANAGED_BOOTSTRAP_KEY --config "$private\bootstrap.json"
if ($LASTEXITCODE -ne 0) { throw "Bootstrap key removal failed" }
uv run --locked python -m app.platform_storage.activation_operator config --account-id $account --origin $origin --mode serve @accessFlags --plan "$private\plan.json" --receipt "$private\bootstrap-attempt.confirmed.json" --output "$private\serve.json"
if ($LASTEXITCODE -ne 0) { throw "Serve configuration refused" }
# Only after verifying actual expiry, approved account, private binding,
# bootstrap key absence and kill switch, deploy the reviewed configuration:
& $wrangler deploy --config "$private\serve.json"
if ($LASTEXITCODE -ne 0) { throw "Serve deployment failed" }
```

The operator must not call any real storage operation until plan, binding,
downstream budgets, exclusive namespace and physical stop have been verified.
The existing single-use R2 pilot is not rerun. Any real-data acceptance
requires separate explicit approval for this release, not the old microtest.

### Render configuration

Keep existing Firebase, project, backend and avatar configuration unchanged.
Set the following in Render Environment only for the reviewed service; no
new secrets in Vercel or the repository. Leave the old PLATFORM_STORAGE_ENABLED
false. The shared key must match the Worker secret. Use the private secret
input UI, never a printed CLI value.

| Variable | Value |
| --- | --- |
| PLATFORM_STORAGE_ENABLED | false |
| STORAGE_ALLOW_PAID_USAGE | false |
| PLATFORM_STORAGE_MANAGED_ENABLED | false until actual approval; then true |
| PFS_MANAGED_RELEASE_APPROVAL | ACCOUNT_PILOT_V3_VERIFIED_BOUNDS only after approval |
| PFS_MANAGED_WORKER_ORIGIN | exact reviewed storage custom origin |
| PFS_SITE_ORIGIN | exact reviewed site origin, no trailing slash |
| PFS_ACCESS_CLIENT_ID | scoped Access service client ID (secret input) |
| PFS_ACCESS_CLIENT_SECRET | scoped Access service client secret (secret input) |
| PFS_MANAGED_KEY | shared 64 hex secret |
| PFS_MANAGED_ACTORS | comma-separated plan actors, Owner hash first |
| PFS_MANAGED_EPOCH | plan epoch |
| PFS_MANAGED_EXPIRES_MS | plan expires_ms |

Get non-secret values from the plan:
```powershell
$plan = Get-Content -LiteralPath "$private\plan.json" -Raw | ConvertFrom-Json
$plan.epoch
$plan.expires_ms
$plan.actors -join ","
$origin
```
Do not enable before the merged deployment contains this package and actual
review. Invalid settings or expired leases leave the gateway unmounted;
storage errors must not take down the site. For a preview test instead,
use a separate reviewed backend/preview environment and never share
production authorizations or duplicate the R2 writers.

### Vercel configuration

Keep BACKEND_ORIGIN and PORTFOLIO_LAB_ORIGIN unchanged (review exact allowed
origin). Set PLATFORM_STORAGE_ACCOUNT_PILOT_UI=false by default; only enable
true for the approved service and after backend readiness. Set
PFS_SITE_ORIGIN to the exact production site origin (same as
PORTFOLIO_LAB_ORIGIN), PLATFORM_STORAGE_ACCOUNT_PILOT_ORIGIN to the exact
storage origin and PFS_MANAGED_ACTORS to the same private comma-separated
hashes as Render. All are server-only configuration, none are secrets.
No token or key in Vercel. No flags in Preview; do not enable before the
new v3 release is reviewed. Redeploy using the existing deployment flow.
Sign in as the configured Owner through the existing Firebase flow only,
open /settings/storage. The page does not poll or request an Access login.
Verify the UI is hidden for non-cohort users, member users see only account
file controls, and the backend refuses their admin requests. Before upload,
verify the separately authorized release and actual bounds.
Click Refresh internal usage once; do not confuse reservations with billing.
Use only an approved synthetic image at first. Upload, inspect state,
retrieve, delete and verify independently if this has been separately
authorized. Never re-upload after an ambiguous response; retain the asset ID.
During retrieval verify in browser Network that the same-origin operation
returns JSON only and the credential-free POST to the exact custom hostname
returns WebP with no-store, without sending cookies, Firebase token or service credentials. Check
wrong Origin/expired permit/replay rejection with synthetic evidence,
never repeat an R2 request after unknown outcome. Do not switch existing
avatar or add real user photos without approval.

### Stop and recovery

The Owner emergency stop is irrevocable for the release. Two emergency
tickets within the 90-ticket maximum are reserved for stop/inspection.
The inherited admission-first host deliberately reserves before Firebase
verification; unauthorized admin attempts may burn those tickets. The
physical off configuration remains the independent mandatory fallback.
If application stop cannot be verified, disable the Worker route and
binding using the same off configuration; verify the custom domain is
removed in Cloudflare (remove it explicitly if the deployment does not
remove it), workers.dev and previews remain disabled. Do not delete the
namespace or roll back. Disable PLATFORM_STORAGE_MANAGED_ENABLED and
PLATFORM_STORAGE_ACCOUNT_PILOT_UI in the relevant deployments. If necessary,
revoke the shared deployment secret in the disabled Worker and remove it
from Render. Revoke the scoped Access service token and remove its Render
variables; retain the deny policy until all routes are confirmed absent. No automated DELETE/HEAD/LIST or quota refund follows uncertainty.
Reconcile any retained object independently and only under specific approval.

An unstopped release can receive a fresh review/lease with the same epoch,
account, immutable caps and multipliers. Use a NEW evidence file with the
actual new review time and the same epoch; include all prior charges and
occupancy in new account evidence. Compile with --previous plan.json, use a
new output plan file and serve config, same confirmed bootstrap receipt and Access audience. Do not extend v1/v2, change the cohort or bootstrap a second namespace.
A fresh plan must still support the entire old allocation. No credits,
namespace reset, cap increase, rollback or automatic restart. Update Render's
lease expiry only after verified Worker deployment. If already stopped or
exhausted, keep it stopped. Long-term verified rollover is a separate
engineering release gate, not permission to create another namespace.

## Publication gate and limitations

Install and run the targeted locked checks and local native SQLite/R2
simulation. GitHub CI may skip the explicit opt-in runtime test; the installer
requires it with a separate receipt. This establishes local behavior only,
not actual Cloudflare Access, jurisdiction, billing, ingress, provider delivery,
non-rollback, or a genuine provider transaction. Review the new PR and its
CI, actual account evidence and safe kill switch before enabling anything.
The package does not assert real account evidence, deploy a Worker, issue
a credential, change Render/Vercel variables or upload a cloud image.

## Separate one-shot Owner synthetic site diagnostic (v4 smoke profile)

This is a deliberately non-renewable diagnostic, not the v3 account pilot.
Use it only following explicit acceptance of estimated cost and free-service
exhaustion risk. The strict v3 compiler, 24-hour account lease and account
object remain unchanged. Under no circumstances infer verified public
ingress bounds from the smoke test. The existing service-only Access
application and exact public path are unchanged.

The smoke profile uses the reviewed EU SQLite class and namespace, but one
different, fixed object name (platform-storage-owner-smoke-v1), never a
random or user-supplied name. It cannot initialize or reset the account
object and the v4 diagnostic cannot be reinitialized or renewed. The narrow
v5 exception below preserves the expired bootstrap-only journal. R2 keys use a separate
smoke/ prefix; the only allowed payload is the built-in 79-byte 2x2 PNG,
checked byte-for-byte in Next and again in Python. The normal isolated
image pipeline creates avatar and portrait variants. The Worker validates
their pinned digests before any R2 write. An encoder mismatch fails closed.
There is at most one upload admission (two conditional PUT dispatches),
one portrait read admission (one GET), one delete admission (two DELETEs),
one status and one ordinary usage admission; emergency stop and a final
usage inspection remain inside the total ticket limit. Successful deletion
durably stops the object. A failed operation is not automatically retried;
an ambiguous provider mutation freezes it. No personal photo or other
payload, sharing, member account, profile attachment, or production flag
is authorized. The physical off/route removal remains necessary even
after a durable stop or expiry.

### Fresh financial and availability check

Before merging the code or deploying hosts, inspect the actual workspace
billing and standard pipeline spend limit. Before bootstrapping, review
all provider periods and current entitlements. No upgrade, paid pipeline,
public bucket, extra R2 writer or other new consumer is authorized.
Render free instances can run out of included instance hours; confirm
headroom for the short trial and normal site activity. Render pipeline
spend must be limited to zero and the remaining free build minutes must
support the reviewed deployments. Do not change another service to gain
quota. Vercel Hobby, Firebase Spark/no billing, and Cloudflare Workers and
SQLite DO Free must be verified with no paid upgrade/overflow product.

The smoke evidence is deliberately separate from strict v3 evidence.
For paid-risk dimensions (R2 historical usage and operations, Render
outbound bytes and pipeline minutes), freshly observed usage is essential.
Inspect R2 history and the previous peak, not merely current empty bucket
storage; use a conservative observed usage value, never an assumed zero.
For all displayed rows the review reserves an additional half of the
whole free allowance against unobserved use/lag, then applies 70% allocation
and its 90% hard stop. Estimates are not absolute upper bounds or an invoice
cap. Principal hard-free request counters (Workers, DO, Firestore reads
and writes, Vercel transfer) must also be observed. A dashboard-unavailable
non-billable submetric may remain null only when the corresponding Free
provider ceiling is independently verified and the Owner explicitly
accepts availability exhaustion risk. Its actual usage remains unknown;
only the fixed trial estimate versus the entitlement is checked.
Untrusted traffic can consume Free Worker/DO capacity even without R2,
and a paid-risk provider can meter late. Do not claim zero-bill guarantee.

The compiler produces version 4, one Owner hash, exact fixed allocations
(16 KiB, 20 Class A, 20 Class B, 10 tickets), hard stops (14,745 bytes,
18 A, 18 B, 9 tickets), and a maximum 30-minute non-renewable lease.
The controller reserves four units per R2 PUT/GET dispatch as a conservative
amplification estimate; actual application dispatches are limited to
2 PUTs, 1 GET and 2 DELETEs. Provider operations may differ. Observations
must be no more than 15 minutes old at compile/bootstrap, all periods
must cover the lease, and no previous plan/receipt can renew the smoke.
Review the fixed compiled plan and actual account scope, not a hand-written
plan or fabricated booleans.

From the reviewed merged main in the existing storage worktree, in a
private unsynced directory, generate the review template with only the
verified Owner UID prompted (masked):

```powershell
Set-Location "$HOME\Documents\_FastAPI_Template\alextym-platform-storage"
git fetch origin --prune
git switch main
git pull --ff-only origin main
Set-Location backend
$private = Join-Path $HOME ".pfs-owner-smoke-private"
New-Item -ItemType Directory -Force $private | Out-Null
$account = Read-Host "Cloudflare account ID"
uv run --locked python -m app.platform_storage.activation_operator template --smoke --account-id $account --prompt-actors --output "$private\smoke-review.json"
# Fill only freshly observed facts, verified allowances and period boundaries.
# The template contains intentional false/null blockers; do not set them blindly.
uv run --locked python -m app.platform_storage.activation_review "$private\smoke-review.json" --smoke --output "$private\smoke-plan.json"
```

Use the reviewed configuration/one-time bootstrap procedure above with
smoke-plan.json (receipt version must match 4), the existing off Worker
configuration, service Access credentials, and temporary signing/bootstrap
keys. Bootstrap does not bind R2. Verify the actual fixed EU object,
Cloudflare route and receipt before the one serve deployment. Do not
use a new S3 token or a second Worker/namespace. Check deployment and
provider dashboards at action time. Stop if any required information is
unavailable or the time budget is insufficient.

For this trial only, Render's PLATFORM_STORAGE_MANAGED_ENABLED=true
must be paired with PFS_MANAGED_RELEASE_APPROVAL=
OWNER_SYNTHETIC_SMOKE_ESTIMATED_HEADROOM, STORAGE_ALLOW_PAID_USAGE=false,
PLATFORM_STORAGE_ENABLED=false, and the matching expiry, epoch, one
Owner hash, origin, signing key and scoped Access service credentials
described above. Vercel uses PLATFORM_STORAGE_ACCOUNT_PILOT_UI=false,
PLATFORM_STORAGE_ACCOUNT_SMOKE_UI=true and the matching one Owner hash
and configured origins. The two UI flags are mutually exclusive.
Never send these secrets to the client. Both hosts stay off until the
verified lease is ready; reserve time for builds and independent cleanup.
The ordinary account pilot approval string must NOT be used.

On the authenticated site, Settings > File storage, use exactly the
following controls once: Upload synthetic test image, Retrieve portrait,
Delete, then Refresh internal usage. The uploaded fixed image is synthetic;
the portrait is a 2x2 WebP download, not a user's photo. On success the
delete response marks the diagnostic stopped. Verify a stopped usage
response, both R2 objects absent in the provider dashboard, and original
profile/rooms unchanged. For uncertain results, do not retry any operation
and do not interpret absence of a response as successful cleanup.
Use the independent physical off procedure even if the UI reports stopped:
deploy off with no R2 binding, remove exact custom-domain attachment,
verify no workers.dev/preview or zone routes, disable both host flags,
revoke temporary credentials and confirm delayed billing. The bootstrap
attempt is never reused. If physical stop verification is unavailable,
record the uncertainty, disable available routes immediately, and inspect
the dashboard before any further storage use.


### Recovery after an expired bootstrap-only attempt (v5)

Do not erase a local attempt marker, clear Durable Object storage, choose
a new object or deploy an old bootstrap version. A v4 attempt that
admitted any operation (including usage, failed identity, stop), has any
ticket/asset metadata, used a budget, stopped, or has an uncertain result
is not eligible for recovery. Aggregate dashboard metrics alone do not
prove that the durable state was pristine.

A separately authorized recovery can use the same existing fixed EU
smoke object, only after the original lease expired and after physical
off, credential revocation, independent bucket absence and fresh account
billing/headroom verification. The review is a different profile with
the original unused-namespace gate replaced by review of the expired,
closed, pristine evidence and explicit fresh acceptance of residual risk.
All original synthetic caps, expiry, and one-operation admissions remain.
There is no production approval or automatic retry.

Derive the single Owner hash from the existing trusted host configuration,
not from a display name, email, sign-in provider identifier or a newly
typed UID. Independently compare the configured Owner and exact hash on
both hosts before starting the lease. The local template can use the
existing private environment rather than prompting:
`uv run --locked --env-file .env python -m app.platform_storage.activation_operator template --smoke-recovery --configured-owner --account-id ... --output ...`.
Use the v5 profile with the same `activation_review --smoke` compiler
and a new, exclusive private recovery journal filename; retain the original
journal unchanged. Never copy real UID/hash, plan, or secrets into Git.
A local or hosted mismatch must stop before bootstrap.

The recovery bootstrap is separately confirmed with
`RECOVER VERIFIED EXPIRED PRISTINE SMOKE`. It must have no R2 binding.
The authority atomically inspects at most three SQLite KV entries and
requires exactly the original initialized state and provision marker,
matching hashes, an expired valid lease, no admissions, no emergency
counter, no stop and all usage zero. Any other state is denied. It
archives the full prior state and original provision hash under
`smoke-recovery-history` and binds the new version-5 plan once. This
retains audit history and rejects every subsequent recovery and the old
receipt/plan. In case of unknown bootstrap outcome, stop, never retry.
A confirmed version-5 receipt is required to serve; Render additionally
requires `OWNER_SYNTHETIC_PRISTINE_RECOVERY_ESTIMATED_HEADROOM` approval
instead of the v4 approval. Keep the ordinary pilot flag off. Verify the
Owner-only site configuration before any file operation; the Owner page
now explains an invalid origin, conflicting flags or identity mismatch
without calling storage. The synthetic lifecycle and independent
physical off/credential revocation/billing review are unchanged.

Do not proceed without fresh explicit approval for the bounded file
cycle. The retired attempt is not evidence of successful R2 delivery.

### Prepared v5 hosts

This path is only for the confirmed v5 bootstrap followed by a local
Vercel confirmation timeout with verified physical shutdown. Old helpers
are retired. Do not use any bootstrap command. Do not rotate the epoch,
create another namespace, reset counters or delete old receipts.

1. Before staging, confirm independent off, empty bucket, revocation of
   previous credentials, delayed billing, exclusive access, fresh limited
   credentials and approval for this particular trial. Confirm reviewed
   green main. Keep the original private directory and closing report.
2. Stage at leisure. Set PFS_PREPARE_OWNER_SMOKE=true on both hosts.
   On production Vercel set both account pilot and smoke UI flags to false.
   Pin PORTFOLIO_LAB_ORIGIN, PFS_SITE_ORIGIN, PLATFORM_STORAGE_ACCOUNT_PILOT_ORIGIN
   and PFS_MANAGED_ACTORS. Keep Preview unchanged. On Render set
   PLATFORM_STORAGE_MANAGED_ENABLED, PLATFORM_STORAGE_ENABLED and
   STORAGE_ALLOW_PAID_USAGE to false. Clear PFS_MANAGED_RELEASE_APPROVAL
   and PFS_MANAGED_EXPIRES_MS. Use the original v5 PFS_MANAGED_EPOCH,
   single PFS_MANAGED_ACTORS value, PFS_SITE_ORIGIN, PFS_MANAGED_WORKER_ORIGIN,
   fresh PFS_MANAGED_KEY and scoped PFS_ACCESS_CLIENT_ID / PFS_ACCESS_CLIENT_SECRET.
   Use one process and one instance. Both hosts must expose their system
   commit variables and existing authenticated Owner configuration. Wait
   for deployments. No media operation is possible at this stage.
3. In a private terminal in backend, supply only the last three secret
   variables via a private, unsynced external environment. Never put
   secrets in argv, a PR or a review file. The default command below
   discovers the prior plan and receipt, checks both deployed hosts
   through the production alias, then exits without contacting storage.

       uv run --locked python -m scripts.storage_host_window

4. With separate approval use the same command with --run. Provide the
   temporary scoped deployment token locally. Confirm only when ready.
   The runner waits without a countdown for Downloads/PFS-host-review.json.
   An independent reviewer supplies control_commit and review, following
   the existing recovery schema, same epoch and identity. Only collect
   current facts after host verification. No timestamps are refreshed
   automatically. Require evidence at most five minutes old and at least
   24 minutes remaining at acceptance. Retain the original free-tier
   reserve, 70/90 limits, no intentional paid usage and 30 minute ceiling.
5. The runner verifies off, writes an exclusive marker, deploys handoff
   without R2, rechecks the same host process, submits once and requires
   acknowledgement before removing the control key and deploying serve.
   It checks serve before sending open. No host edit, new build, clipboard
   handoff or manual key rotation occurs inside the window. From the
   authenticated Owner page select the single synthetic test. The browser
   checks the returned portrait digest, deletion and stopped counters.
   Record the actual result separately. Enter in the operator terminal
   requests early shutdown. Otherwise shutdown starts five minutes before
   expiry. Keep the terminal open until physical off is verified.
6. On any ambiguous result stop and inspect. No automatic data retry.
   Check the private result, domain, Worker bindings and bucket, disable
   preparation on both hosts, clear temporary secrets and revoke both
   temporary tokens. Verify delayed usage separately. Neither a zero
   object count nor a successful process exit proves site acceptance.

### Automated final unused-handoff diagnostic

This is not a retry of a data cycle. It applies only after the exact
previous handoff was acknowledged, physically shut down and its lease
expired without any admitted data or control operation. Preserve the
original private evidence and the previous window's attempt, confirmed
receipt and result. Do not reset a namespace or any journal.

With fresh separate approval, the existing preparation and cleanup rules
above apply unchanged. Install the locked frontend dependencies locally
before the procedure (Microsoft Edge on Windows); no extra hosted service
is needed. After staging both hosts, the private operator can use:

    uv run --locked python -m scripts.storage_host_window --final --run

The operator validates the previous local receipts and opens an isolated
browser. Sign in as the existing Owner if needed and leave the storage
settings page open. Do not click the diagnostic button. There is no
running lease while waiting for this page or for independently collected
fresh evidence in Downloads/PFS-automated-review.json. The local browser
must report its one idle, enabled control before activation, and is
checked again before the irreversible handoff. No tokens, cookies or
session records are included in the browser IPC.

The runner performs a no-R2 Access probe, uses final-handoff in the
non-media control deployment, then binds the existing EU bucket only
after the durable transaction proves the exact pristine history. Once
the signed host opens the window, the browser automatically clicks once.
Only its verified digest, deletion and stopped usage response can produce
site_cycle=verified_synthetic_lifecycle in the private report. Missing,
failed or timed-out results remain unverified. Physical shutdown begins
automatically, at least five minutes before expiry; verify off, empty
bucket, host cleanup, revoked tokens and delayed billing separately.

A fifth durable journal key prevents any further handoff. A previous
admission, including a usage request, permanently disqualifies this path.
Do not try to bypass that refusal. Keep ordinary photo uploads disabled
until the separate account release gates are fulfilled.
