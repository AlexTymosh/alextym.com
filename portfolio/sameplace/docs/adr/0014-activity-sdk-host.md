# ADR 0014 — Generic activity host, next-game lobby and independent presentation

- Date: 2026-11-29
- Status: Accepted product direction / proposed implementation design (SP06 A0); not implemented.
- Context: merged SP05.9, current main `c2017060d6ef3635e924416a614c1f82b3b27cc8`; earlier roadmap ADR 0006 places room AV before SDK and actual Preferans. Owner-approved room-first concept, latest end-game/observer/roster requirements and 18-section presentation brief. Canonical spec §§9–10, 12–13, 17–21 remain applicable; latest SP06 addendum clarifies them.

## Decisions and alternatives

| Decision | Alternatives considered | Reason / consequence |
|---|---|---|
| Room, Meeting, ActivitySession, Round independently scoped; one activated session per room, multiple saved paused sessions | Treat game as room; concurrent active games in one room | Room survives completed game and users keep social/AV; existing one-slot invariant remains, avoid duplicate gameplay complexity. |
| NextGameLobby separate bounded ephemeral proposal before terminal, explicit promotion and fresh consent | Interrupt current game for new visitor; create second active draft; auto-rematch old roster | Non-player guests can express interest, organizer selects willing participants, no active slot/seat lock until actual activation. Restart may lose pending intentions only. |
| Server-authoritative deterministic module and trusted static registry, existing auth/Store/WS | Client authoritative physics; external plugin loader; separate game server now | Preserve hidden information, transaction consistency, no new paid resources or executable untrusted code. Dynamic realtime transport is later scoped capability. |
| Transactional room slot and global human controller locks, snapshots + bounded journal and receipts | Process mutex only; every event forever; Firestore per-frame | Correct concurrent start/retry/restart; bounded cost. Fences and real Emulator evidence required; no unapproved migrations. |
| Independent presentation adapter/scene/input/avatar roles; 2D, 3D Table, Immersive 3D local choices | Put renderer state/coordinates in engine; standardize on Three.js/Unity now | Same engine/session for all users; no migration on renderer changes, no extra AV/network. Two synthetic adapters prove seams only, actual 3D future. |
| Role-based projections, independent room organizer vs module game master, strict observer scopes | Admin raw-state access; renderer hides private cards | No hidden information transmitted, authorization at server. Revocation/reconnect tests required. |
| Actual game end releases slot and writes immutable result; per-user choices new party/lobby, lounge, exit SamePlace | Room closes on completion; automatically start next game; every round finalizes | Protect current company and history; round boundaries module-owned. Exit navigates out of SamePlace, not global account sign-out. |
| Existing assistant receives bounded verified rules and safe authorized summary only | Assistant sees raw hidden state or mutates gameplay; AI monitors room continuously | Preserve consent and quota, separate future host/voice/game-master capabilities. No new paid calls/dependency. |
| One feature branch, A0 docs first, A1–A6 testable checkpoints, single live progress ledger | Multiple tiny PRs, scratch docs as handoff, re-start from memory | Reproducible continuation across context limits, reviewable diffs and no duplicate architecture. |

## Consequences and verification

- Preserve existing v1 manifest compatibility or negotiate explicitly, separate game/module/rules/state/result/renderer versions. Existing 2D scene and room AV/music untouched by renderer lifecycle. No game-specific business logic in Room Core or website host. Current book selection is not authoritative gameplay; use actual SDK state. Strict no new mandatory paid infrastructure; shared storage and real 3D deferred. No legacy Preferans modifications or runtime imports; SP07 extraction independently verified.
- Design refinements requiring A1 evidence: exact API path/DTO schema, record key/read-write budget, fence/revocation race proof, remaining timers/review interruptions, cap/index/pagination, ranking application. Proposed conservative paused cap subject to measured policy; do not delete games. Record new ADR or amendment if a contract choice changes. If product semantics conflict, ask Owner rather than invent a rule.
- Acceptance: [SDK](../ACTIVITY_SDK.md), [presentation](../SP06_PRESENTATION_CONTRACT.md), [compatibility](../STATE_COMPATIBILITY.md), [matrix](../SP06_ACCEPTANCE_MATRIX.md). Actual tests NOT RUN at A0, no production deployment/activation. Supersedes older wording only where canonical SP06 addendum explicitly clarifies; does not supersede freeze, media, permission, £0 or product rules. Link evidence and updated ADR when implementation settles design choices.

### A1 amendment (2026-11-29)

- Accepted implementation seam: manifest v1 unchanged; strict additional runtime models with independent renderer descriptor; Python schemas generate structural TS types, shared fixture and compiler test detect drift. No parallel hand-written schema. Trusted static registrations, exact version resolution and retained-decoder flag, test-only fixture explicitly injected; production registry empty. Module capability method presence is necessary but not sufficient for implementation acceptance. Real renderers and integration remain deferred.
- Existing room receipt method is not sufficient for auth-first committed activity revision receipts; use bounded activity-scoped records in existing UoW, preserve old behavior. Hub epoch alone cannot prove current lease or act as durable lock. A2/A3 must prove room authorization, transactional slot/seat locks, recovery and fence policy; A4 must prove recipient-scoped publication. See [compatibility](../STATE_COMPATIBILITY.md).
- Status: A1 candidate isolated tests passed; full locked repository verification not performed; A2–A6 pending. No runtime configuration or infrastructure change. See [progress](../SP06_PROGRESS.md).

## SP06 partial lifecycle continuation (2026-11-29)

Partial candidate decision: encoded JSON private snapshots, bounded per-room index and auth-first idempotency receipts; module-defined additive rating metrics, no shared game formula. Keep runtime composition unchanged while real-media baseline and Emulator integration are unresolved. This is not a supersession of the acceptance gates. See progress for missing implementation.

### Final candidate decisions

Separate master controller with explicit readiness and narrow reviewed role; consented replacement only at module-approved paused boundary with predecessor-private data rotation, mixed ranking eligibility. Durable process generation supports single-worker recovery without age-only seat stealing; old registered processes cannot reacquire automatically. Lobby configuration independent of willingness; private versioned rule templates. Generic authorized text 2D fallback only, game-specific editors/loaders and actual 3D deferred. Full Emulator/real-device and CI acceptance still open. No new mandatory infrastructure.
