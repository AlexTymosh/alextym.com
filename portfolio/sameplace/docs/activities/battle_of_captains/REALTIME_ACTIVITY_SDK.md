# Realtime Activity SDK — proposed extension (BOC00)

**Current integration (2027-01-02).** [Room SDK](../../ROOM_SDK.md) and
[Activity SDK](../../ACTIVITY_SDK.md) header rules apply to realtime play and
review. `RealtimeParty` supplies `GameMenu` to the host `RoomHeader`. A completed
match uses the existing authorised result request and cannot attach or send input.
The adapter renders the saved chart independently of the live channel. A role
limited to a summary receives statistics only. See [API](../../API_CONTRACT.md).
While status refreshes in the same room, meeting, connection, space and activity,
`mediaOnly` retains admitted room video elements. The board receives `finalResult=null`
and is inert: clear the live chart, scores and input until fresh authorisation.
An identity change or revocation drops this presentation immediately.

Status: design, not implemented. Baseline reviewed main `b6854af38242e739b169c4d4ca66e035668a03f0`; prior detailed audit at `366951bac74450d9ffc54bed191c93c482665353`. Re-audit changed seams before BOC02. No runtime changes in BOC00. The first consumer is `battle_of_captains`; do not introduce game-specific semantics into shared Room Core or turn-based games.

## Current architecture amendment (BOC02 CP6, 2026-12-07)

The historical audit below describes the BOC00 baseline. For registration and
publication, [ADR 0016](../../adr/0016-unified-activity-registration.md) and
[Module development guide](../../MODULE_DEVELOPMENT_GUIDE.md) at merged PR
[#374](https://github.com/AlexTymosh/alextym.com/pull/374) take precedence.
Main `6e05acd4a9ab4b35a0e148e5446c033426681528` is contained in Captains head
`3b8fcf925f1b4d17650c9dbfbc327ec73f198a0a`. No second registry or per-game ENV
flag. Realtime execution remains a separate opt-in capability under ActivityHost,
not a separate catalogue, identity, room, authorization or media system.

When the host dispatcher, safe transport and compatible client adapter are ready,
register the reviewed module factory and loader `captains_classic` once in
`activities/module_catalog.py` (module ID `battle_of_captains`, game category,
`coming_soon`, `room_opt_in`; default licensing free). The current candidate
factory is test-only; do not turn it into an implemented production declaration
before the safe launch path exists. The administrator can otherwise publish an
incomplete game. Static frontend registration is in `client-adapters.tsx`, with
matching module version, contract version, loader, localization and real rules,
consent and surface components. Reuse generated Python-to-TypeScript contracts;
no duplicate enums or hand-maintained shared DTOs. Installed game monitoring
labels derive from the declaration, not an additional hard-coded allowlist.

Use the existing access policy: new start requires `allows_new()`, saved-session
reconnect and result access require current `permits()` plus their existing
runtime fences. Publication and room selection do not terminate active games;
licence or membership revocation is an authorization change. Default publication
is not a security fence against a race; no public registration until revocation,
room continuity, restart and transport gates pass. Publish through platform
administration only after acceptance and explicit Owner approval. Verify any
persisted policy overrides before deployment.

CP6 implements the internal durable controller rebind in
[checkpoint 6](BOC02_CHECKPOINT_6.md). The remaining integration and security
work is not complete. All historical references to a game-specific feature flag
are superseded by this amendment.

## 1. Existing contract and audit evidence

Relative to `portfolio/sameplace/`:

| Source | Existing behavior / gap |
|---|---|
| `backend/src/sameplace/contracts/activity.py` | Manifest accepts `kind=realtime`, identifiers snake_case, counts 1–10; enum alone does not provide high-frequency execution |
| `backend/src/sameplace/activities/ports.py` | Deterministic command/transition/project/codec, optional deadline/pause/ranking; no tick/input stream port |
| `backend/src/sameplace/activities/host.py` (`_roster`, `command`, `_require_continuity`, `reconcile`, `lifecycle`) | Human roster via members, command transaction with receipt/revision and storage, missing controller/organizer can pause, voluntary pause normally vote |
| `backend/src/sameplace/activities/registry.py` | Reviewed static loaders, exact module versions, capability checks; bot capability is not a complete bot runtime |
| `backend/src/sameplace/activities/runtime.py`, `live_projection.py` | Existing room transport, low-frequency revision/projection and scoped auth, not a per-frame snapshot stream |
| `backend/src/sameplace/activities/rankings.py` | Generic ranking delta storage currently also writes global scope; table ranking projection contains Preferans-specific keys |
| `docs/ACTIVITY_SDK.md` §6 | Future dynamic engines explicitly require separately approved tick/snapshot transport; no per-frame Firestore |
| `docs/ROOM_SDK.md`, `docs/adr/0004-single-worker-realtime.md` | Existing child scope, room ACL, one WS per tab, bounded single-worker runtime |
| `docs/FIRESTORE_EFFICIENCY_STANDARD.md` | Fresh auth fences, no broad positive authorization TTL, bounded telemetry, no per-frame storage |
| `docs/RELIABLE_GAME_COMMANDS.md` | Exact request replay/receipt for durable semantic commands; not a high-frequency input queue |
| `games/domino_activity/adapter.py` (under backend/src/sameplace) | Explicit readiness, retirement, score archive, deterministic state; turn_based, bots false |

Domino PR [#363](https://github.com/AlexTymosh/alextym.com/pull/363) merged; [#365](https://github.com/AlexTymosh/alextym.com/pull/365) remains separate. Oligarch [#369](https://github.com/AlexTymosh/alextym.com/pull/369) is a separate feature branch. The prior audit observed `ActivitySurface.tsx` module-specific branches and `WorkspaceMedia` imported from Preferans; neutral media contract and static presentation registry are potential shared improvements, not a BOC00 mandate to refactor other modules. Source: [pinned main](https://github.com/AlexTymosh/alextym.com/tree/b6854af38242e739b169c4d4ca66e035668a03f0/portfolio/sameplace); [prior audit base](https://github.com/AlexTymosh/alextym.com/tree/366951bac74450d9ffc54bed191c93c482665353/portfolio/sameplace). Source review only; no checkout tests/provider measurements.

## 2. Ownership and proposed ports

Keep ActivityHost the authority for room admission, current permissions, module/version, lifecycle, durable locks and terminal result. Introduce an opt-in runtime capability/registry binding that is additive or separately versioned; do not silently reinterpret existing `kind` or `pause` flags. Existing module behavior and wire schemas remain valid. Runtime is project-local, not an external service. Conceptual pure module port (names provisional): `create(config, roster, seed)`, `advance(state, inputs, tick)`, `project(state, viewer)`, `bot_input(state, seat, rng)`, `result(state)`. Input and tick injected, no DB, network, wall clock or UI in domain. No arbitrary plugins/downloaded executable rules. Generic runtime owns input sequence, scheduler, admission/epoch fences, per-viewer fanout, teardown, telemetry; game owns physics/rules. Lifecycle commands remain reliable durable operations; position inputs use a new ephemeral channel within existing room WS.

## 3. Lifecycle and storage protocol

1. Existing catalogue/child scope, config and explicit consent, human seats and virtual bot slots. Bots are not room members, no user/UID/lease, no human readiness/lock. At least one real controller; exact config/roster and manifest validated. Keep total 8 game slots separate from room/media cap.
2. One active slot and human locks atomically claimed using current authority. Durable marker pins activity, room, module/schema, config/roster, process/meeting epoch, start request/receipt and lifecycle. No live simulation in durable snapshot. Allocate bounded runtime only after committed start (if allocation fails, transition to interrupted via authorized recovery, release slot safely). Duplicate starts do not duplicate runtime. Do not send running frame before committed activation.
3. Single process-local runtime per activity/epoch; fixed step with monotonic clock and bounded catchup; no unbounded backlog. Only trusted input for matching current seat/epoch. Pause freezes game time and simulation but maintains control/auth and real-time disconnect grace. This special pause must retain active reservation, unlike existing saved tabletop pause if it releases slot. No second game while paused; resume cannot create another runtime.
4. Disconnect retains state and last direction for 30 seconds; rebind only same authorized human with fresh connection/generation, reset input sequence scope, prevent old tab authority. Expiry/confirmed departure DNF per rules, release human controller lock using reviewed retirement semantics without changing other modules. Kick/ban/ACL revocation blocks access immediately and triggers safe retirement policy. Organizer loss not automatic tabletop pause; transfer only to authorized eligible controller/organizer, no unauthorized promotion. If no one remains, runtime finalizes according to rules and cleans up; no orphan scheduler.
5. On finish freeze result once, persist result + ranking effects + release slot/locks transactionally via exact activity ID and generation/epoch. Idempotent retry/uncertain commit recovery; never announce committed result before proof. Results bounded, no raw simulation log. On process restart, old running/paused marker cannot restore RAM; reconcile interrupted, no winner/ranking, release old locks under current epoch fence. Recovery must not steal a new runtime's lock. A committed completed result remains completed after restart. No automatic rematch.

## 4. Transport and authority

Use existing `/api/sameplace/realtime`, one parent socket per tab, negotiated additive frame types. Provisional logical envelopes (not actual wire keys): input `{activity_id, epoch, generation, seq, direction, boost_edge}`; full/delta frame `{activity_id, epoch, tick, snapshot_seq, base_seq, map_revision, ack_input_seq, projection}`; control/terminal event `{activity_id, epoch, event_seq, kind, payload}`. Never accept actor or result supplied by client. Strict schema finite numbers, direction norm/range, sizes, rates, boost edge deduplication, monotonic sequences, current actor/connection/controller rights. Latest direction wins, boosts idempotent per sequence; use existing reliable dispatcher for lifecycle not every steering command. On reconnect or gap request bounded full authorized snapshot; map deltas need matching base revision, never assume dropped deltas applied. Server sends state for reconciliation, client interpolation/prediction is cosmetic, no optimistic territorial ownership.

Fresh durable authorization at admission and existing periodic reauth, and synchronous process-local fences on every input and projection. Must prove revocation paths (room ACL, child grants, entitlement, generation, process replacement) invalidate the live fence immediately before send/mutate. No cross-transaction positive authorization cache. If that proof is not possible with current APIs, do not enable runtime; implement reviewed minimal invalidation contract or fail closed. Avoid per-input DB checks by using active scoped authorization capabilities and revocation—not a blanket TTL. No network/storage or simulation-heavy work under Hub lock. Bound per-seat queues/bytes, per-room/global admission; coalesce latest snapshots, prioritize control/revocation and WebRTC signaling, isolate slow clients. Critical events recover via full state/version, not unbounded reliable queues. TCP shared socket can still block; measure queue delays and media continuity under load. No separate WebSocket, polling fallback or per-frame HTTP. Keep existing origin/ticket/auth/lease protections and frame ceilings; exact sizes/rates in BOC02 based on actual constants and wire measurements.

## 5. Resource and compatibility gates

Initial targets: simulation 30 Hz, snapshots 10–20 Hz, bounded state map/active paths. Zero Firestore operations caused by input/tick/snapshot/render; routine auth/room operations and durable lifecycle measured separately. Counted Store test must assert no additional provider calls during steady-state sim at 1/8 seats (subtract explicit maintenance/auth). No added Redis/SFU/provider/service or billing. One-worker process affinity is mandatory; if topology changes, deny new starts until a safe routing design is approved. Metrics finite module/mode/outcome labels, no IDs; room diagnosis via authorized bounded logs. Confirm per-message bytes, queue length/age, tick latency, CPU/RAM, bandwidth, coexisting signaling. New modules remain unpublished by default under ADR 0016; incomplete runtime candidates are not registered for production. Preserve current Room SDK media policies; no increased room capacity without evidence.

## 6. Verification vectors before private pilot

- Contract/manifest validation, old turn-based wire and legacy freeze, unchanged Preferans/Domino state and behavior; Oligarch regressions once merged.
- Concurrent start, duplicate receipt, allocation failure, finish exactly once, uncertain durable commit, restart between start/finish, stale process/connection/generation, pause and slot/lock preservation, transfer failure.
- 1 human/7 bots, 8 humans, observer and late arrivals, retirement and disconnect < / >=30s; paused grace measured in real time. No bot membership or fake identity.
- Wrong room/child, revoked user, entitlement, old controller, forged input/actor, observer input, malformed/oversize/non-finite messages, rate/sequence/replay, slow consumer, bounded memory.
- Real transport harness with synthetic Store, counted operations and Firestore Emulator for lifecycle, actual browser UI/AV separately; old clients receive compatible data or explicit unsupported state, no fallback loops.
- Unified catalogue defaults to `coming_soon`; direct endpoint and start remain denied until policy and runtime gates allow them. Explicit admin publication and room opt-in after approval; drain active sessions before rollback, no data deletion.

Open implementation decisions: exact tick geometry and event precision (BOC01), runtime policy DTO/version, atomic marker format, live authorization invalidation proof, cap sizes and queue scheduling (BOC02), neutral presentation/media port (BOC04/05), generic scoped ranking projection/retention (BOC05), validated resource budgets (BOC06/07). This proposal does not override current shared contract before implementation, review and tests.
