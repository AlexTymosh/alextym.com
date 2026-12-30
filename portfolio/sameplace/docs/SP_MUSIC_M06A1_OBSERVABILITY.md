# SP-MUSIC M06A1 — server control-plane observability

Base PR #403 `df2eea1ade9887e4b23a02014b8b535b71f2e7d6`, main `f77d3f1f636a9dbcf19ee97d606bb65bf1dde7f4`. CI 48760984558 all five jobs successful. M05-R02 report: 3602 backend passed, 18 skipped, 119 Node, six shared controls/skin browser scenarios, seven library scenarios including collapsed drop, 208 synthetic design checks, lint/typecheck and locked Ruff lint/format passed; push exact HEAD confirmed. Art/rights and actual hosted UI approval remain release gates, not implied by these tests.

## Metrics and ownership

Extend the existing SamePlace storage telemetry payload exposed through the existing protected host metrics exporter. No new exporter, public route, provider, Firestore operation, polling, background task, file content, per-user or per-room metrics. Use process-local counters/histograms and the existing lock order (Hub -> music metrics; scrape only takes music metrics lock and never Hub). Reset on process restart. Labels are finite operation/outcome/readiness/source category/reason/phase; never interpolate request IDs, publisher IDs, titles, file paths, exception text, SDP, or tokens. No new dependency. Counters are aggregate, not durable accounting. Labels are selected from finite vocabularies rather than truncating untrusted strings. Maximum music series count is bounded by these vocabularies and histogram buckets, irrespective of room/user count. Review actual scrape/remote-write volume before using a hosted dashboard.

| Metric family (`sameplace_music_` prefix) | Meaning |
|---|---|
| `api_requests_total{operation,outcome}` | Calls entering the validated shared_music service, including failed ACL/disabled/conflict inside service. Replayed requests count as calls. Router rejects before entry are not counted; existing HTTP telemetry covers them. |
| `api_duration_seconds{operation}` | Server wall-clock service duration including durable authorization and Hub work, not client RTT. |
| `readiness_transitions_total{previous,current}` | Committed readiness changes, not view requests or idempotent replay. |
| `source_changes_total{previous,current}` | Committed category changes none/radio/personal; same-category track changes and legacy binding are not counted. |
| `fallback_total{reason,result}` | Committed fallback selection; `radio` means selected fallback source (can be paused/stopped), `stopped` means no approved station. Reasons: deadline, stale_source, radio_unavailable, explicit_loss, publisher_failed, inactive. |
| `recovery_total{outcome}` | Start, restored, fallback or cancellation on committed state transitions. Controller destruction/flag shutdown or legacy rebind bypasses commit and is not a completed recovery sample. |
| `ready_seconds{phase}` | Successful owner readiness ACK from preparing anchor, same epoch; initial or recovery. Not decoded remote audio startup, does not include failed attempts. |
| `recovery_seconds{outcome}` | Observed elapsed time from original recovery start (deadline minus existing 30-second window) until committed outcome; may exceed 30s if maintenance observes deadline late. |

The six isolated tests parse real Prometheus exposition and verify outcome classification, bounded labels, bucket semantics, same-epoch ACK, recovery and fallback. Two integration tests exercise actual LocationPlayback timeout, real HTTP adapter and existing export. Full checkout integration and locked Ruff are owner gates. Grafana dashboard file `infra/observability/grafana/dashboards/sameplace-music.json` uses existing datasource provisioning, no alerts or hosted changes. No samples before traffic is expected; missing is not proof of zero errors. Counters require two scrapes for increase/rate and reset on restart. Histograms measure server ACK/command latency, not audible startup. Use Prometheus range variables and aggregate buckets by `le` and bounded phase/outcome/operation.

## R01 — integration gate correction

Owner M06A1 initial gate: locked Ruff passed, 799 files formatted; 81/82 focused tests passed. One integration assertion incorrectly expected disabled-route HTTP 404 to enter the music service. PrivateRoute rejects before dependencies/service; R01 verifies zero additional music observations and reads, then an actual service ACL 404 and epoch conflict 409. Production code and all metric families unchanged. Full focused/backend/hygiene gates and push still pending.

## Next gates

M06A2: audit existing MeshProvider getStats and actual selected publisher/receiver; use sampled interval deltas per stats identity, reset on scope/pair/SSRC change, derive inbound bitrate/loss/jitter and actual decoded start where possible. Prefer local diagnostic/acceptance report first; no new network telemetry until authenticated bounded rate/consent/retention/privacy/cost reviewed. Active publisher/room gauges need correct lifecycle cleanup, not a cumulative counter. A1 intentionally does not fabricate RTP quality or resource gauges. M06B: actual integration and cost/failure scenarios, actual host UI and fallback radio. M06C: six participants, five hours including AV/game/rematch and resource report. M06D: final privacy/security/rollout/rollback, visual fidelity, rights, supported browsers, hosted auth and owner approval. M07 shared queue remains second stage. No production activation, merge, new billing or external requests in A1.
