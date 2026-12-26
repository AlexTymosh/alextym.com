# Managed platform storage: finite Owner activation runbook

## Scope and decision

The foundation was merged in #426, squash 1b21d0ccd71ce25d82cddd4896e52242bb230618;
CI run 51866376766 succeeded. The activation code was merged in #435,
squash 41420c93f56d6862b6d3ce3d922567e2c5a86875. The isolated delivery
follow-up supersedes the workers.dev exposure and compiled plan v1. The previous R2 one-shot is retired;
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

The isolated follow-up uses a first-party custom domain, e.g.
`https://storage.example.com` for `https://example.com`, protected by one
Cloudflare Access self-hosted application for the exact hostname. No
workers.dev or preview route. An Access service token and HMAC identify
the host; the browser needs both the existing Firebase Owner session
(to mint a one-use permit) and the pinned Access Owner email (to redeem it).
Provider-authenticated `ctx.access` and exact audience are required;
forwarded Access headers are not trusted. Direct delivery is a short-lived
signed POST envelope, not a URL credential. Only the storage Worker returns
WebP, and the DO consumes the ticket durably before the R2 read. The host
receives a small JSON permit, never a retrieved image. Upload bytes still
pass through Vercel/Render for bounded trusted Pillow re-encoding; the
conditional gateway is not a public upload service. Do not weaken image
validation or claim all host/auth bandwidth is isolated.

The first release is **Owner only, private account image assets, not live
profile attachment**. It produces avatar and portrait WebP variants, not
originals. The existing account photo service and SamePlace rooms remain
unchanged. Do not claim multi-tenant production readiness: project ACL,
managed-profile CAS/attachment, long-term lifecycle closure, verified quota
rollover and consumer integration are not part of the Owner pilot.

## Independent cost review; do not guess

Official references reviewed 2026-12-26:
- https://developers.cloudflare.com/workers/configuration/cloudflare-access/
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

The v2 review compiler additionally requires the protected custom-domain
policy and direct-delivery boundary to be established. These gates are
separate from actual R2 authorization. V1 compiled plans and receipts from
the old ingress cannot be reused, including as renewal plans.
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
and duration (including Access session, service-token and probe overhead), SQLite rows and retained storage, Firebase Auth/Firestore,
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
acceptance test verifies refusal by the native deploy entrypoint without
provider Access; portable tests independently exercise the EU guard. It
then uses an isolated synthetic-only entrypoint with local namespace identity
and a simulated Access identity for
SQLite/R2 lifecycle and stop testing; the shared controller, signatures,
quota and storage code are unchanged. No production configuration references
the fixture. The receipt requires `deployment_fails_closed=true`,
`jurisdiction_verified=false`, `provider_access_verified=false`,
`direct_delivery=true` and `provider_io_enabled=false`.
Real Access enforcement, custom-domain routing and EU location verification remain separate live gates. Do not deploy
the test-only fixture or treat its result as proof of EU residency.

## Setup (operator only, after CI and no-skip local runtime acceptance)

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
# Non-secret values from the exact hostname Access application.
$aud = Read-Host "Access application audience tag (64 lowercase hex)"
$email = (Read-Host "Approved Owner Access email").Trim().ToLowerInvariant()
$sha = [Security.Cryptography.SHA256]::Create()
try { $ownerHash = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($email)) | ForEach-Object { $_.ToString("x2") }) }
finally { $sha.Dispose(); Remove-Variable email }
$accessFlags = @("--site-origin", $site, "--access-aud", $aud, "--owner-email-hash", $ownerHash)
Set-Location "$repo\backend"
uv run --locked python -m app.platform_storage.activation_operator template --account-id $account --output "$private\review.json"
```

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

Before creating the probe route, obtain specific approval for a no-R2
protected ingress check. In Cloudflare Zero Trust create a self-hosted
Access application scoped to the exact storage hostname only (not the main
site, wildcard, or account-wide Worker protection). Use the Free plan.
One Allow policy for the exact Owner email; a separate Service Auth
policy for one short-lived service token restricted to this application.
No Bypass/Everyone policy, no broad email domain. Confirm TLS, no
workers.dev/preview, no public R2 domain, and the actual application AUD.
Use the Access service token's client ID and secret, not an R2/S3 key.
Do not expose token credentials in command arguments. Protect the custom
hostname before it is routed. If the account or policy cannot be verified,
leave the Worker off. The probes below never bind or access R2.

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

Open the exact `$origin/v2/session` in a signed-out browser and confirm
Access refuses unauthenticated access and a non-Owner identity; then sign
in as the exact permitted Owner and expect only `{"authenticated":true}`.
Use the built-in masked one-shot service check, in the private terminal
only. Enter PROBE and the Access service token's two fields, not R2 keys:

```powershell
uv run --locked python -m app.platform_storage.activation_operator probe --origin $origin --site-origin $site
```

Expected: Protected probe acknowledged. No R2 operation requested.
The command performs one GET with redirects and retries disabled.
Do not log headers; no repeated requests or a real file. Verify no alternate Worker route and no R2
binding. If CDN, Access context, service token, TLS or origin checks fail,
deploy off and stop. Test the physical kill switch in this no-R2 mode,
removing the custom route as well as disabling the Worker. Recheck that
unprotected ingress cannot reach storage. Record only redacted outcomes.
These probes establish route and identity behavior, not account-wide cost
bounds. Keep probe traffic within a separately reviewed finite budget.

Now fill the v2 review with actual evidence and obtain a separate explicit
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
| PFS_MANAGED_RELEASE_APPROVAL | OWNER_PILOT_V2_VERIFIED_BOUNDS only after approval |
| PFS_MANAGED_WORKER_ORIGIN | exact reviewed storage custom origin |
| PFS_SITE_ORIGIN | exact reviewed site origin, no trailing slash |
| PFS_ACCESS_CLIENT_ID | scoped Access service client ID (secret input) |
| PFS_ACCESS_CLIENT_SECRET | scoped Access service client secret (secret input) |
| PFS_MANAGED_KEY | shared 64 hex secret |
| PFS_MANAGED_EPOCH | plan epoch |
| PFS_MANAGED_EXPIRES_MS | plan expires_ms |

Get non-secret values from the plan:
```powershell
$plan = Get-Content -LiteralPath "$private\plan.json" -Raw | ConvertFrom-Json
$plan.epoch
$plan.expires_ms
$origin
```
Do not enable before the merged deployment contains this package and actual
review. Invalid settings or expired leases leave the gateway unmounted;
storage errors must not take down the site. For a preview test instead,
use a separate reviewed backend/preview environment and never share
production authorizations or duplicate the R2 writers.

### Vercel configuration

Keep BACKEND_ORIGIN and PORTFOLIO_LAB_ORIGIN unchanged (review exact allowed
origin). Set PLATFORM_STORAGE_OWNER_PILOT_UI=false by default; only enable
true for the approved service and after backend readiness. Set
PFS_SITE_ORIGIN to the exact production site origin (same as
PORTFOLIO_LAB_ORIGIN), and PLATFORM_STORAGE_OWNER_PILOT_ORIGIN to the
exact protected first-party storage origin. Both are non-secret. No key
is required in Vercel, and no flags should be set in Preview. Redeploy using existing deployment flow. Sign in as
the configured Owner, open /settings/storage. The page does not poll.
Use the Sign in to protected storage button once to complete the separate
Access session. The storage session check does not access R2. Before
upload, verify the separately authorized release and actual bounds.
Click Refresh internal usage once; do not confuse reservations with billing.
Use only an approved synthetic image at first. Upload, inspect state,
retrieve, delete and verify independently if this has been separately
authorized. Never re-upload after an ambiguous response; retain the asset ID.
During retrieval verify in browser Network that the same-origin operation
returns JSON only and the credentialed POST to the exact custom hostname
returns WebP with no-store, without sending the Firebase token. Check
wrong Origin/expired permit/replay rejection with synthetic evidence,
never repeat an R2 request after unknown outcome. Do not switch existing
avatar or add real user photos without approval.

### Stop and recovery

The Owner emergency stop is irrevocable for the release. Two emergency
tickets within the 90-ticket maximum are reserved for stop/inspection.
If application stop cannot be verified, disable the Worker route and
binding using the same off configuration; verify the custom domain is
removed in Cloudflare (remove it explicitly if the deployment does not
remove it), workers.dev and previews remain disabled. Do not delete the
namespace or roll back. Disable PLATFORM_STORAGE_MANAGED_ENABLED and
PLATFORM_STORAGE_OWNER_PILOT_UI in the relevant deployments. If necessary,
revoke the shared deployment secret in the disabled Worker and remove it
from Render. Revoke the scoped Access service token and remove its Render
variables; retain the deny policy until all routes are confirmed absent. No automated DELETE/HEAD/LIST or quota refund follows uncertainty.
Reconcile any retained object independently and only under specific approval.

An unstopped release can receive a fresh review/lease with the same epoch,
account, immutable caps and multipliers. Use a NEW evidence file with the
actual new review time and the same epoch; include all prior charges and
occupancy in new account evidence. Compile with --previous plan.json, use a
new output plan file and serve config, same confirmed bootstrap receipt and Access audience. Do not extend v1 or
bootstrap a second namespace.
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
