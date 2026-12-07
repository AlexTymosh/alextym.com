# DOM03.2: game-scoped storage telemetry (candidate)

Independent of the DOM03.1 harness patch. Source base `23db881f7cc7ae7ae47156c8240908354346699c` (DOM02 merge); install only on the expected unchanged source blobs. Production pilot remains off. No Firebase, Render, Vercel or Grafana Cloud configuration is changed by installation.

## Attribution contract

The existing `sameplace_firestore_*` operation metrics and Pacific-day quota proxy are unchanged. The new `sameplace_game_firestore_*` metrics form an **overlapping subset**, never sum them with global totals. Fixed labels: `game=domino|preferans`, `scope=command|projection`. No room, user, seat, activity, request, document, error or other dynamic label. Unsupported modules and unclassified transactions remain visible only in the original global metrics. The new metric families add 80 fixed time series per process, not per player or room.

- Command scope: mark the transaction after server-owned activity metadata, access, seat and controller connection/generation checks. It includes the receipt replay path and later rejected commands, but not attempts rejected before this point. This attributes the whole isolated command transaction, including its necessary authorization reads. It does not make authorization reusable.
- Projection scope: mark one successful homogeneous live-view batch from its server-generated authorized results. Never attribute the same batch once per viewer. Mixed-module or partially rejected batches, explicit view/notebook reads and shared maintenance remain in original operation metrics only. A failed provider commit after classification is counted as a failure. Authorization still happens separately for every recipient.
- Count all observed attributed read and staging attempts; a retried attempt is a separate attempt. Confirmed writes and committed transaction count are recorded only after the provider returns successfully, based on the final attempt. If the final attempt loses attribution, its outcome is not attributed to the game. This undercounts rather than inventing a classification. A committed transaction may be a receipt replay or read-only projection; it is not necessarily a committed move.
- A bounded histogram records provider transaction wall time (including retries), NOT end-to-end action-to-authorized-packet latency. The new counters are process-local, not persisted, and do not change access, cache, quota guard, state schema, reads/writes or network calls. No label per room; per-room attribution requires a separate bounded diagnostic mechanism and review.

## Grafana

The existing `sameplace-firestore-efficiency` dashboard retains all panels. Six new panels show reads, confirmed writes, retries, failures, transaction p95 and committed transactions by game/scope. PromQL uses the existing datasource and dynamic rate interval. The protected host metrics endpoint already exports `StorageMetrics.payload()`. No new exporter, credentials or scraping target. Re-import the changed JSON into the existing dashboard only after CI; do not provision a second scrape job. A zero or absent line is not proof that a game used no Firestore. Check the existing aggregate panels and official provider usage separately.

## Verification

Isolated storage tests cover explicit provider retry, read deduplication, confirmed writes, uncertain commit, unclassified final attempt, fixed labels, histogram and MemoryStore parity. The emulator test uses the existing opt-in and fixed demo project, anonymous credentials, loopback host, isolated document and cleanup. It tests real concurrent provider transactions and telemetry, not a complete Domino match. Run on a complete checkout:

```powershell
cd backend
uv run --locked --extra dev python -m pytest -q ../portfolio/sameplace/tests/test_game_storage_metrics.py ../portfolio/sameplace/tests/test_firestore_metrics.py
```

Only if the local Firestore emulator is already running on port 8080:

```powershell
$env:SAMEPLACE_FIRESTORE_EMULATOR = '1'
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
uv run --locked --extra dev python -m pytest -q ../portfolio/sameplace/tests/test_game_storage_metrics_emulator.py ../portfolio/sameplace/tests/test_firestore_emulator_efficiency.py
Remove-Item Env:SAMEPLACE_FIRESTORE_EMULATOR
Remove-Item Env:FIRESTORE_EMULATOR_HOST
```

Run full `task ci` at repo root. The full local integration suite, emulator, six browser harness, live provider quotas and Grafana queries with actual telemetry remain unverified by the isolated authoring environment. No deployment or pilot activation. Keep DOM03 release acceptance pending until actual game-room journeys, real media, reconnect/replay, provider usage and latency measurements pass. Do not infer a five-hour budget from the isolated test counts.
