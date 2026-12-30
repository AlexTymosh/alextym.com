# ADR-0002: Platform object storage and strict budget control

- **Status:** Accepted design by Owner; implementation and production activation pending.
- **Date:** 2026-12-15
- **Reviewed baseline:** `180b6862d5747e9ce9fd750bb8e4e196a1bfb6d1` (main, #424)
- **Specification:** [Platform File Storage v1.0](../specifications/PLATFORM_FILE_STORAGE_TECHNICAL_SPECIFICATION.ru.md)
- **Recovery ledger:** [Platform File Storage progress](../architecture/PLATFORM_FILE_STORAGE_PROGRESS.md)

## Context

The repository has one Next.js host and one FastAPI host, independent portfolio
modules, shared Firebase identity/project grants and existing Firestore, SQLite,
Qdrant and local browser persistence. The account photo is currently a small
WebP profile value. SamePlace needs a richer private gallery and future meeting
photos. Fleet and Workforce may eventually need scoped documents. Their domain
rules and data stores must remain independent. Workforce has a shared password
mode (`demo-member`) which is not a personal identity.

R2 offers S3-compatible storage and a free Standard allowance; it does not
provide a verified hard zero-spend boundary for this account. Direct presigned
URLs are reusable until expiry, and provider usage reporting can lag. Free R2
egress is not equivalent to free Render/Vercel transfer or Firestore operations.

## Decision

1. Build a host-owned Platform File Storage capability in the existing FastAPI
   process. No extra service, queue, Worker or paid plan is needed for the
   first implementation. A small neutral protocol or injected project port is
   preferable to cross-project imports. The host owns provider wiring; each
   domain owns the authorization decision for its resource.
2. Store immutable object variants in a private, Standard-class R2 bucket and
   bounded metadata/references in Firestore. Projects store opaque asset IDs,
   not provider paths, URLs, binary data or credentials. Existing profile and
   media behavior stays available when the feature is disabled.
3. Use a narrow provider port with an in-memory fake and R2 adapter; provider
   selection is explicit, not automatic failover. Support B2/S3 later through
   a separately tested adapter and migration. Do not assume all S3 features are
   portable. No provider credentials in Next.js, browsers or project modules.
4. Strict mode is the only initially implemented mode. All real R2 data calls
   pass through the governor, including retries, HEAD, list and maintenance.
   No reusable presigned read/write URLs, public bucket or anonymous origin.
   The initial data gateway is authenticated FastAPI through the existing host
   transport; measure transfer, latency, memory and auth reads before production.
5. Define a global internal budget of at most 70% of each verified free quota.
   Hard-stop new admissions at 90% of that internal budget (63% of the free
   quota). The initial absolute ceilings are 6,300,000,000 physical bytes,
   630,000 Class A and 6,300,000 Class B requests per provider billing period,
   only if the account has the stated free capacity. Reduce for other account
   usage, lower pilot limits and downstream constraints. Owner UI cannot raise
   these ceilings or switch to paid operation. Count reservations, in-flight,
   uncertain and pending-delete work conservatively. Freeze on unknown state.
6. Durably reserve capacity before provider I/O. A Firestore transaction
   reserves bounded process-local operation/transfer credit blocks; burn
   uncertain or abandoned credits, do not silently reclaim them. Storage
   reservations are durable per asset/operation. Use small blocks to bound
   in-flight work and recheck an expiring control epoch before each dispatch.
   No provider I/O inside a retriable Firestore transaction. A kill switch
   stops new admission; already dispatched calls may finish within reserved
   capacity. Freeze at period boundaries until reset is verified.
7. Apply a smaller daily operational budget for Firestore, Render and Vercel;
   account for auth, failed attempts and reconciliation overhead. A high R2
   Class B ceiling is not a throughput target. No automatic polling per user.
   Local cache cannot substitute for authorization or durable admission.
8. Validate and re-encode bounded images server-side; strip metadata. Use
   immutable generated keys, explicit ownership and scope, fail-closed policy
   checks, idempotency keys and revision fences. Only READY assets may be
   served. Use a recoverable state machine rather than a fictitious distributed
   transaction between Firestore, R2 and project persistence.
9. Isolate development and production buckets and credentials. Separate
   account, SamePlace and later project buckets by security boundary. Public
   content is out of scope. Keep RAG sources, music files, live game state,
   static UI assets and existing databases out of this migration.
10. Implement on one draft branch with checkpoints PFS00-PFS06. Production
    is disabled by default; no real bucket access in CI. Test quota enforcement
    and fault recovery before exposing an upload route. Account activation,
    cloud credentials and real data require explicit Owner-controlled setup and
    evidence of account-wide budget controls. No automatic paid upgrade.

## Alternatives considered

- Project-local R2 integration: fast but duplicates security and quotas, and
  creates conflicting accounting for one Cloudflare account. Rejected.
- Separate media service or Cloudflare Worker: useful if measured gateway load
  exceeds existing free limits, but adds execution/quota/identity complexity.
  Deferred. A future gateway must enforce the same authority and quotas.
- Backblaze B2 / Oracle Always Free: possible alternatives if R2 billing risk
  is unacceptable. Verify the actual account, S3 semantics, egress, API limits
  and migration cost; no automatic fallback or provider activation.
- Direct presigned upload/download: efficient data path, but reusable URLs
  undermine strict per-request accounting. Deferred outside strict mode; no
  production bypass.

## Consequences and residual risk

The application can enforce its own admission bound, not an absolute provider
invoice cap. Other account usage, compromised credentials, tariff changes,
provider billing semantics, traffic outside the gateway and downstream usage
can cause charges. If the Owner requires an absolute zero-charge guarantee,
leave R2 disabled unless a verified provider-side cap or non-billable account
satisfies it. An alert is not a cap. Do not promise instant revocation of bytes
already downloaded. Do not claim an R2 object store is a backup system.

Availability deliberately yields to security and spending control. Existing
profile avatars and the rest of the site remain functional if storage fails.

## Evidence and implementation gates

- [Portfolio boundaries](../architecture/portfolio.md)
- [ADR-0001](0001-portfolio-lab-identity-access.md)
- [Deployment](../deployment.md) and [security](../security-privacy.md)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [R2 S3 compatibility](https://developers.cloudflare.com/r2/api/s3/api/)
- [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)
- [Firestore quotas](https://firebase.google.com/docs/firestore/quotas)
- [Render outbound bandwidth](https://render.com/docs/outbound-bandwidth)
- [Vercel limits](https://vercel.com/docs/limits)

Provider terms reviewed 2026-12-15; actual account settings and production
usage have not been inspected. Revalidate at PFS06 and whenever pricing changes.
