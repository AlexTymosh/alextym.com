# ROOM01E — transition source fencing and observability

Base: `6e609e09fe548f604d6d5153b8ca9d2b0629a4dd` (merged PR #391). Product authority: [Room & Activity Lifecycle v2.0](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md), especially R09/R10/R13. The approved specification is not modified.

## Contract

- The explicit navigator, gossip and legacy locations UI, activity catalogue, invitation, workspace and finish departure actions send a `transition` envelope with the exact request ID, meeting ID, connection ID, expected location and live membership generation. The generation already issued by the local chat SDK is reused. The proof is not a credential; the server continues to check authenticated identity, ACL, entitlement, invitation/grant, capacity and existing game admission rules. Unknown or stale sources fail closed in the migrated UI. Setup, consent, play commands and rematch in the same location are not transitions.
- Both existing server entry paths share a bounded receipt ledger (64 per currently present participant). Under Hub.lock the proof is compared with the authenticated live connection and exact source membership. The fingerprint includes the command family, action and strict model body. A matching committed request is acknowledged without re-executing the move even after A-B-A; reuse with changed content is rejected. The old activity projection is never cached or replayed. The navigator keeps the same request ID for a repeated unresolved action within the same source membership; an authoritative membership change remounts it. Receipts are intentionally process-local, not indefinite or cross-restart deduplication. The activity endpoint replay is an acknowledgement, not a new projection; consumers must use the current snapshot.
- Activity transition checks the same source again after the existing storage transaction and existing epoch/presence/revision fence. A concurrent social move cannot cause the stale activity command to switch the participant's live location. The durable grant/descriptor transaction may already have committed; existing directory and grant semantics remain, and the failed live operation does not assert that durable work rolled back. There is still one live activity mutation slot; no additional lock is held across provider IO. Social authorization is now fenced by Hub epoch and parent room identity immediately before the live command. This does not make independent distributed storage and live presence one transaction.
- Backwards compatibility: the envelope is optional for old clients, older harnesses and the automatic activity-reentry path. No change to game state or to the existing media scope protocol. Unmigrated legacy or reconnect calls are not guaranteed the new receipt semantics. Use a matched release; old servers reject the new envelope rather than accepting it silently.

## Observability

The existing protected metrics payload includes four bounded metric families:

| Metric | Meaning |
| --- | --- |
| `sameplace_transition_committed_total` | Actual changes between live membership scopes, aggregated by source/target type, not IDs. Initial admission and disappearance are not moves. |
| `sameplace_transition_guard_total` | New guard rejections, replay and commits; not a count of distinct moves. |
| `sameplace_transition_command_total` | Backend command outcome by family/action/outcome; includes legacy calls and successful replays. |
| `sameplace_transition_command_duration_seconds` | Histogram for backend operation duration, including authorization/transaction work within the measured service/endpoint. Not browser or RTP latency. |

Import `infra/observability/grafana/dashboards/sameplace-transitions.json` into Grafana Cloud with the existing Prometheus datasource, or use the existing local dashboard provisioning. No automatic cloud deployment or alert rules. All labels are from fixed enumerations. No UID, room, game or session IDs, content, SDP or private error text. Counters reset with the process. No new Firestore writes/listeners, network services or polling.

## Verification and limitations

Seven isolated Python tests and five isolated Node tests passed, including ES5 compilation with the exact base scope/chat dependencies. Prometheus text was parsed with the existing client parser. Additional service and activity coordinator tests are supplied for replay, changed payload, stale A-B-A, wrong connection and a source change after a durable transaction. They require the full checkout and have not run in the package environment. The PowerShell runner executes existing CI equivalents without Task and uses one local Playwright worker.

This is a partial ROOM01E checkpoint, not certification of ROOM01: full cross-endpoint reservation/reconciliation, persistent/gossip recovery, complete location directory, invitation reissue/cancellation, cross-tab races, media cutover and first-packet telemetry, actual backend multi-client RTP and hosted acceptance remain open. Do not infer an end-to-end SLO from the backend histogram. LAUNCH01 and ROOM02 remain separate.
