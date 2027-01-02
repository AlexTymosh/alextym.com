# Activity SDK — SP06 development contract

**Current integration requirement (2027-01-02).** Turn-based and realtime adapters
must follow the [shared room header contract](ROOM_SDK.md). Provide context actions
via `GameMenu`, reuse the existing transition handlers and allocate the remaining
viewport to the scene. Present results in an accessible dismissible overlay over
the authorised final scene. Never use an old socket frame after access is lost.
Modules with a restricted public summary can implement `project_result_summary`
to omit the board for non-players without public-board access.

**Status: DESIGN / not implemented by this documentation commit.** Read [start](SP06_START_HERE.md), [plan](SP06_IMPLEMENTATION_PLAN.md), [presentation](SP06_PRESENTATION_CONTRACT.md), [persistence](STATE_COMPATIBILITY.md) and [acceptance](SP06_ACCEPTANCE_MATRIX.md). Normative product scope: canonical requirements §§4, 8–10, 12–13, 15, 17–21 and SP06 addendum. The existing `ActivityManifest` is not a loader or executable game. This is an incremental extension, not a second room/realtime framework.

### Implemented presentation extension: UX06A GamePrompt

`GameChrome.ru.tsx` exports `GamePrompt` (action, confirmation, hint, notification, announcement) and `GamePromptLayer`. The host supplies a positioned anchor and stacking context. These are presentation-only components: callers decide visibility from the current authorized projection, retain local draft/revision semantics, supply localized accessible labels and dispatch through existing command fences. Non-modal interactive prompts expose a group; passive text exposes status and must not contain controls. Critical dialogs retain the existing dialog implementation and focus/escape policy. Empty layer space does not intercept input; content can wrap and exceptional overflow can scroll. Domino is the first consumer; other games are not migrated by UX06A. No change to wire contracts or game engines.

## UX08 local animation extension

Domino consumes the existing authorized committed presentation events, not private game state. The local GoatSequence accepts only adjacent same-scope revisions and the public place/pass event kinds. It confirms the unchanged active roster, direction, round and board, zero stock, each distinct intervening pass, and return to the mover. Missing, stale, non-pass or terminal states discard the candidate. The existing AnimationRuntime owns cancellation and dedupe; only a local verified decorative event is synthesized. No new backend event, storage schema, command, or per-frame network traffic. The original SVG scene and procedural audio use the current table/seat anchors and local sound/animation settings; reduced motion presents a static announcement. A faster confirmed next revision cancels the effect.

## 1. Domain ownership

| Concept | Owner / invariants |
|---|---|
| Room | Durable room identity, ACL, membership, capacity, design and moderation. Multiple meetings and historical sessions; neither game end nor last person leaving deletes it. |
| Meeting | Ephemeral room presence, leases, two tabs maximum per UID under existing policy, current social location, media channel, chat/music. Not an activity persistence key. New meeting may resume a saved activity. |
| Activity Host | Authorizes proposals, active slot, lifecycle, seats, readiness, locks, commands, result finalization, projection, registry, entitlement and recovery; does not implement a particular game's scoring or turns. |
| ActivitySession | Immutable activity ID, durable room ID, bound module/version, rules snapshot, lifecycle/revision, seats/controllers, domain state and result reference. Independent of meeting lifetime and presentation. |
| Round | Module-owned round/deal/phase within an activity; round completion may start a further round, not automatically release the active slot. Preferans full game (not a deal) ends one session. Other modules define their own boundary. |
| NextGameLobby | Bounded meeting-scoped proposal and intentions for a subsequent game, not a second active activity, seat lock or a durable game snapshot. |
| Engine | Module-specific validated config, rules, deterministic transitions, private state, legal actions, projections, deadlines, results. No HTTP, DB, UI or media dependency. |
| Presenter | Local 2D or future 3D render, input mapping, animation, assets, camera; consumes authorized projection and semantic events. No raw state or direct database. |
| Assistant | Existing project-owned personal assistant; receives explicit versioned verified rule excerpts and minimal approved context via a read-only port, no authority to mutate game. |

Keep room membership, presence, location, observer status, seat, controller, user account, organizer and game-master separate. Game seat is not a video tile or spatial position. Room capacity counts present humans including observers and non-playing guests; bots do not consume room admission slots. Separate module allowed player counts and non-player required roles. Actual effective media capacity stays measured and limited by existing policy; don't broaden it to fit a game.

```mermaid
flowchart LR
  Shell[Persistent room shell] --> Catalogue[Activity catalogue and lobby]
  Shell --> Media[Room-owned AV/music/chat]
  Catalogue --> Host[Activity host]
  Host --> Registry[Trusted module registry]
  Host --> Store[Existing transactional store port]
  Registry --> Engine[Pure module engine]
  Engine --> Projection[Authorized projection and semantic events]
  Projection --> Renderer[Local presentation adapter]
  Projection --> Context[Bounded assistant context]
  Renderer -->|semantic command via host| Host
```

The host composition remains in `social/composition.py` and the public router; the website host mounts only the public SamePlace interface. No direct `sameplace.assistant.*` or game internals imports in `backend/app`, no project import of website internals or other projects. Do not loosen `test_contracts_and_host_import_only_their_owned_layers` or the legacy freeze. Integrate SDK within project package using explicit injection. Root contract modules retain the allowed imports (typing/Pydantic). Keep domain code independent of Pydantic transport models where useful; no new service just to create logical layers.

## 2. Manifest, registry and compatibility

Start with actual `backend/src/sameplace/contracts/activity.py` (`ActivityManifest` v1, `Players`, `Roles`, `Capabilities`, `SpectatorMode`). Preserve validation: unique sorted allowed counts 1..10, min/max correspond, required module-local display key, resume implies pause, spectator modes match spectator capability, no duplicate list values, strict unknown fields. Current fields: `module_id`, `module_version`, `contract_version`, `state_schema_version`, `rules_schema_version`, `display_name_key`, `kind`, `players`, `roles`, `capabilities`, `spectator_modes`, `layout_profiles`, `supported_locales`, `supported_scene_surfaces`, `rules_schema_ref`, `ui_entrypoint_key`. Existing v1 readers/tests stay valid. Do not make new fields required for old manifests. Decide additive optional extension or explicitly negotiated v2; document schema diffs and old/new fixture tests first. `contract_version` currently restricted to 1; do not merely accept arbitrary integers.

Trusted compile-time registry maps stable module IDs/version to validated manifest, backend implementation, rule schema/reader, and independently registered frontend entrypoints. The server registry is authoritative for runtime availability; client registry selects only locally trusted lazy loaders. No runtime import from strings provided by users, no arbitrary JS/HTML/URLs, dynamic evaluation, executable download or plugin marketplace. Build rejects duplicate IDs, missing/invalid schema, unsupported presentation/locales/capabilities, absent registered loaders and invalid version combinations. A backend test-only module and frontend test adapter must be injectable in tests but excluded from production catalogue/build paths; don't present placeholders or sample fixtures as playable games. Default catalogue may be empty after SP06. Module capability flags describe implemented and tested functions only; unsupported buttons hidden, API rejects unsupported calls.

Separate registry (code exists), entitlement (right to use), room activation (selected module/config), membership (may access room) and game rights (seat or permitted observer). Free built-in module or Owner-approved free grant; no payments, pricing, marketplace or license purchase. Room-scope grant and user-scope grant checked independently with approved guest-use policy. Do not allow a user grant to enable the entire platform. Recheck grants and current room authorization on every mutation and private projection; denial cannot delete paused state. Security revoke pauses/denies and invalidates snapshots; ordinary grant expiration defaults fail-closed for new starts/resumes, retain read-only historical data only if authorized. If a grace policy is needed, get explicit Owner approval before implementation.

Rule templates: validated versioned module payload, immutable copy at start, template ID/revision optional provenance, never mutable pointer. Editing template does not affect paused/running sessions or past result. Copy into new draft, revalidate against actual module, reset readiness. Module-specific team composition, player counts, time controls and options validated by engine, not universal enums of specific games. Teams use module-owned stable team IDs and rules; generic SDK does not invent team scoring. UI exposes only supported options. Where applicable, use two truly distinct synthetic rule configurations as architecture test, not invented real house rules. Game documents/help and verified rules version follow the active saved rules, not catalogue default.

Version axes: host contract and transport negotiation; module version; state and rules schema versions; result schema; optional presentation adapter version/descriptor version. See [compatibility](STATE_COMPATIBILITY.md). Renderer version never becomes state schema version. Manifest `kind` permits turn_based/realtime/adventure/social; implement low-frequency command/snapshot transport now, do not promise real-time physics support because the enum exists.

## 3. Roles and permissions

| Operation | Authority / checks |
|---|---|
| Browse available games, propose activity | Verified room member, applicable entitlement + presence; proposal may be made by any admitted participant. |
| Configure draft, select roster, start/cancel preparation | Room owner or member with existing `organizer` capability (subject to current activity organizer assignment). Not every room architect/admin automatically controls the game. No implicit global Owner access to private state; use normal authorized membership and scope. |
| Set intent / accept assignment / ready / decline | Self only; selected human sees exact current rule revision, seat assignment and scope; explicit consent tied to revision. Can change before start; invalidates readiness. A roster edit by organizer cannot mark someone ready. |
| Control seat | Assigned active controller with current server controller generation, verified active membership/presence and correct revision. Only one active human seat platform-wide. Additional tab is observer/controller transfer candidate until confirmed takeover. |
| Observe | Admitted member and module/policy permits one of `social_only`, `public_summary`, `public_board`; permission does not confer seat or vote. No camera trick, role string, frontend hiding or privileged room role may bypass projection. |
| Pause | Active human player proposes; all eligible humans explicitly agree; module may require game master agreement; technical pause is server-owned and has priority. |
| Resume | Organizer starts readiness flow; original controllers or explicitly approved safe replacements re-confirm; all locks/caps/versions checked atomically. |
| Abandon/archive | Explicit authorized, auditable decision per module and canonical policy, no silent deletion; never score fabricated outcomes. |
| Transfer organizer | Explicit accepted handoff under room role/capability policy with stale authority revoked; on departure owner appoints authorized member or agreed eligible replacement; otherwise safe pause. |
| Game master | Separate module role (none/optional_non_privileged/optional/required). Module-specific view/actions only. Does not inherit organizer or moderator access to hidden cards. |
| Moderation / revoke | Existing room authorization remains source; kick/ban/role change revokes old projections/commands and triggers safe pause as required. |
| Result and history | Authorized room/module/history viewers; private result detail per scope and user privacy. No raw hand, secrets, unbounded records or private room IDs in global ranking. |

Authorization checked server-side before receipt replay, reads, fanout, and commit. Presence is ephemeral; use current hub epoch/fence and membership transaction checks, no storage/network under hub lock. In-process locks are performance aids only; durable slot/seat invariants use existing transactional store. Stable API errors with safe fields, not raw UID/payload; no request roles accepted as proof.

## 4. Lifecycle: authoritative outer state machine

Canonical state names retained: `CREATED`, `CONFIGURING`, `READY`, `RUNNING`, `PAUSED`, `FINAL_REVIEW`, `COMPLETED`, `ABANDONED`, `ARCHIVED` (wire casing follows existing conventions, single canonical representation). Module game phase is separate. No client-local animation/FPS or visibility decides lifecycle.

```mermaid
stateDiagram-v2
  [*] --> CREATED
  CREATED --> CONFIGURING
  CONFIGURING --> READY: eligible readiness complete
  READY --> CONFIGURING: configuration changed
  READY --> RUNNING: atomic start
  RUNNING --> PAUSED: unanimous or technical
  PAUSED --> RUNNING: reauthorized resume
  RUNNING --> FINAL_REVIEW: engine terminal candidate
  FINAL_REVIEW --> COMPLETED: confirmed result
  RUNNING --> COMPLETED: module needs no review
  FINAL_REVIEW --> PAUSED: interruption; preserve review phase
  PAUSED --> FINAL_REVIEW: resume pending review
  CREATED --> ABANDONED
  CONFIGURING --> ABANDONED
  READY --> ABANDONED
  RUNNING --> ABANDONED: explicit policy
  PAUSED --> ABANDONED: explicit policy
  FINAL_REVIEW --> ABANDONED: explicit policy, no fake result
  COMPLETED --> ARCHIVED
  ABANDONED --> ARCHIVED
```

The final-review interruption edges and direct completion for modules without review are design clarifications of canonical §9, not a mandate to change any legacy game's settlement. Validate actual legal transition table, including capability false, and explicit reason. Every mutation is versioned and transactional. One **activated** session per room includes preparation/READY/RUNNING/FINAL_REVIEW. Preparing next-game intentions while a current game is active is not an activated session. No second active draft. A terminal or paused state releases active slot and human locks atomically while preserving saved seat assignments and all necessary data. `ARCHIVED` is read-only; preserve terminal outcome and history. `PAUSED` is recoverable; never archive in a way that destroys data or implies fake terminal result. No terminal-to-running transition. Use `ABANDONED` only after explicit allowed decision, no rating. A user can leave at any time; leaving a needed controller triggers module-aware interruption after lease/grace or explicit exit if continuity cannot be assured. Other users stay in room. Do not turn voluntary pause vote into a prohibition on leaving.

### 4.1 Preparation, readiness and start

1. Catalogue selects available module + supported presentation descriptors, proposed rules/template, allowed player count, required roles and compatible surface. Proposal does not give proposer organizer privileges.
2. Authorized organizer opens the actual configuration when active slot is free, chooses module/version, number of seats/teams/optional master, validated rules, venue/layout. Configuration draft may include absent member reservations, not ready and not counted as present or active controller. A reservation does not occupy a global active seat lock; active locks are acquired at start/resume (room active slot covers preparation). Do not create a separate reservation/seat when presence changes.
3. Participants choose `PLAY`, `COMPANY` or undecided (UI "I am playing", "I will stay for company", pending). Organizer chooses from willing users; absent intended players may be reserved as pending, never auto-ready. Show all eligible current attendees, identities from existing authorized projection, and pending/reserved states. Users may decline or change their own intent before start. If too many willing, organizer chooses; no automatic rotation/queue. Preserve non-player presence. Bots unavailable until SP08 and a tested capability true. Required non-player roles follow module contract.
4. Assign stable logical seats and deterministic order, validate distinct eligible controllers/allowed count, explicit ready confirmation of actual assigned seat and exact rules revision. Assigning willingness is not final readiness. Roster, rules, team, seat or role changes reset affected readiness (default all when meaningful); use revision-bound approvals. Seat swap consent follows module policy (Preferans unanimity before start). Normal seat swaps after start denied; future safe replacement only via explicit boundary and module capability. No silent controller substitution.
5. Start atomically: fresh authorized actor, actual admitted/present required humans, all ready, config/schema and entitlements valid, no other active room slot, no human active seat elsewhere, quotas and capacity within policy, compatible surface and registry. Atomically write snapshot, locks, receipt, revision, start event. Exactly one competing start succeeds. Secure RNG seed generated outside retryable transaction and reused for retries, stored private. No network call before/inside commit that could create divergent side effects. Publish only committed projections.

### 4.2 Mid-game visitors and NextGameLobby

User's explicit requirement: a late arrival can join the company and watch but not become a player of the current game. The seat layout and current turn/state remain unchanged. Use current meeting presence transition, deduplicate per admission generation, display authorized display name (fallback generic guest), not private UID or email. Example: "Andrew joined the company" and contextual "Suggest the next game with Andrew". Do not repeat on every snapshot, second tab, media toggle or reconnect within grace. Notify without stealing focus; action respects membership and organizer approval. Guests may set willingness, not auto-enroll or displace a seat. Observer modes determined by module and organizer policy; `social_only` can stay in lounge; if public view allowed, use observer presentation without hidden data. Non-playing participants still use permitted room chat/music/media. No extra game network connection just for spectators.

**Proposed design (bounded, simple):** one `next_game` proposal per meeting with ID, version, proposed module/template references, intent map of current eligible participants (<= room cap plus explicitly reserved members bounded by existing membership caps), proposed roster and expiry/reset policy. Keep pre-terminal intentions process-local in Hub; no game state, active slot or global lock. Can be created during RUNNING/FINAL_REVIEW; a guest can request it, organizer selects and edits. Multiple arrival notices can refer to same lobby; don't generate overlapping full sessions. Clear on meeting expiry, explicit cancel or relevant revocation; intents are suggestions, not durable readiness. If backend restarts before promotion, require new choices, do not lose a saved active game. Never silently replace an already configured active draft. Once current session terminal/paused and organizer explicitly confirms, create/configure the new durable session atomically with active-slot claim and promotion receipt. Use existing command idempotency, reject stale lobby revision and invalid membership/presence. Reset readiness at promotion; participants confirm exact seats/rules, and recheck current state. No auto-start on GameCompleted, on newcomer arrival or on intent button. If another start wins, retain current valid session, show conflict; don't start duplicate. If no game is available, show only working existing lounge/table social action; do not advertise fake fixture modules.

### 4.3 Pause, disconnect, resume and replacement

Voluntary pause: propose vote with frozen eligible active humans, generation/revision, bounded deadline, reason; unanimity (no assumed vote from absent humans or bot), module-specific game master if needed. Reject or expire => game stays running; stale/duplicate responses no double transition. A technical failure has priority. Technical pause: required seat disconnect after existing lease/grace, explicit exit if needed, revocation, engine/storage failure, restart without continuous lease proof. While storage unavailable freeze mutations and announce last acknowledged state; do not claim uncommitted pause saved. After recovery persist PAUSED based on proven durable state with conservative remaining time; no penalties for unproven downtime. Preserve state, rules, seats, prior phase including FINAL_REVIEW, vote/settlement, deadlines, RNG and receipts. No unconditional vote on technical pause. Pause releases room slot/global locks only after durable commit; reservation remains. No background turn or bot while paused. Resume explicitly selects saved session and original versions, validates membership/entitlement/engine availability, reconsents/readiness, seat controllers and global locks; restore same ID, state, score, remaining deadlines and review stage; no redeal. Two or more paused sessions independent. If previous module can't read state, retain it read-only with clear blocked reason.

Controller takeover: explicit confirmation + generation; old tab/UID command fenced, same UID reconnect retains seat and eligibility (never create second seat). Human replacement or bot substitution after start requires module safe boundary, approved consent and occupancy history; module validates legal replacement, no secret access to previous controller. SP06 defines tested generic port/rejection, no actual strategy, no impersonation. SP08 implements bot. If unsafe mid-round, wait or explicit approved pause/abandon; do not invent rollback/redeal. All such changes use transaction and audit. Unavailable organizer => authorized transfer or pause; no admin override of game rules.

### 4.4 Completion, results and next action

Engine reports terminal outcome or `ResultDraft`; host checks module and common invariants. A round/deal end is `round_completed` only; cannot finalize whole game unless engine indicates session end. If module needs `FINAL_REVIEW`, collect explicit required confirmations, preserve review progress and original score, reject stale replay. Completion atomically records immutable result keyed by activity ID, lifecycle, receipt, releases active slot/locks, publishes authorized summary. Exactly-once effect of result/ranking despite retries/crash; correction is explicit separately authorized/audited record, no mutable overwrite of result. Ranking eligibility includes rules/scoring family, human/bot/controller occupancy segments and reasons. Bots that actually participate or changed-human post-start sessions are `mixed/unrated`, ordinary reconnect not penalized; no invented universal ranking formula. Module-specific ranking projection and deterministic test fixture, SP07 actual Preferans formula; global/room queries authorized and paged. No import of old history.

Result view per user offers (where applicable) **"Start a new game"**, **"Return to the lounge"**, **"Exit SamePlace"**, also select different activity / resume saved game from catalogue. Returning to lounge keeps room presence and room-owned AV/music/chat. Exit leaves SamePlace meeting/routes, releases that user's media and subscriptions, then navigates to host home or existing authorized site route (design default `/`); does not sign out the website account, revoke membership, delete room or end other people's meeting. Keep explicit sign-out separate. Do not force everyone to navigate because one player chooses. Completing result is global state; post-result view/navigation is local. No deadlock if user leaves after result; history remains available. If a game is still live, exit uses game-aware leave/technical recovery, not silent abandonment. Confirm destructive or interrupting actions, not harmless local presentation changes.

New game from result opens/reuses the next-game lobby with proposed template and all eligible current participants, including anyone who waited. Current or previous players must choose "I am playing" again or remain company; earlier readiness not copied. Organizer selects allowed roster and participants reconfirm seats/rules, including newcomers. Fresh activity ID and RNG/state, same or copied rules template only; do not reuse deck/score/commands/locks. New start cannot implicitly move observers into game. If some users choose lounge/exit, their local selection/intent is respected; don't block others from selecting a new game. If insufficient willing players, wait or choose compatible game; no unavailable bots. Active slots freed by prior terminal transaction; next lobby doesn't hold one while old game running. Explicit successful activation only starts new timers. Preserve correct separation between game result, subsequent roster and room meeting.

## 5. Minimal ports and command model

Contract names below are design intent; reconcile exact names with canonical §10.2 and existing Pydantic conventions before code. Do not introduce parallel models or a general-purpose engine DSL. The shared contract uses explicit stable IDs, schemas and typed error codes; each module owns its payload/projection/events.

```python
# Illustrative pseudocode; no runtime implementation in A0.
class ActivityModule(Protocol):
    def manifest(self) -> ActivityManifest: ...
    def validate_config(self, config, roster): ...
    def create_state(self, config, roster, rng): ...
    def start(self, state, context): ...
    def legal_actions(self, state, actor): ...
    def apply_command(self, state, command, context): ...
    def pause(self, state, context): ...
    def resume(self, state, context): ...
    def on_deadline(self, state, context): ...
    def can_replace(self, state, seat_id, context): ...
    def replace_controller(self, state, context): ...
    def project(self, state, viewer): ...
    def result(self, state): ...
    def encode(self, state): ...
    def decode(self, payload, version): ...
```

Engine functions are deterministic for supplied state/config/clock/RNG; transition returns new state, typed audience-scoped semantic events, deadline changes, optional result and effects descriptors, not executed side effects. Use typed `NOT_SUPPORTED` for unsupported capability; no empty fake implementation claiming support. `ActorContext` and `ViewerContext` derived exclusively by server from verified actor, room ID, activity, controller generation and current permission. Engines must not use request-supplied actor role as proof. All state-affecting actions use strict module schema and bounded envelope. Need distinguish `request_id` (existing request command idempotency), `activity_id`, `expected_revision`, controller generation and module action payload; do not confuse hub sequence/room revision with game revision. Game host actions and module actions separate. Command receipt contains safe status, resulting revision and result reference only when authorized; repeated ID same payload returns prior receipt after current authorization; changed payload conflicts. On stale refresh fetch new projection; do not silently replay arbitrary buffered moves.

Use existing `RoomService.execute_command`, `Store` / `BufferedUnit` / `FirestoreStore` and `MemoryStore` where suitable. Avoid nested transactions (compose pure unit-of-work operations), external effects in transaction, cross-document uncontrolled reads/writes, or raw state serialization in response/logs. Keep host adapter minimal; no import of legacy or game-specific branches in room/host. Provide shared versioned schema/fixtures checked in CI for Python and TS; module payload strict and independently versioned. Prefer Pydantic-generated JSON Schema or existing compatible contract generation/checking, not two hand-written drifting definitions. No dependency upgrade solely to generate a schema without demonstrated need.

## 6. API, realtime and frontend seam

Actual host mount is `/api/sameplace` (not the old illustrative `/api/sameplace/v1` in §18). Existing scoped same-origin BFF `/portfolio/sameplace/api/[...operation]` uses a strict method/path allowlist in `frontend/src/room-transport.ts`, cookie/session auth, 16 KiB JSON body bound, backend forwarding deadline 25s and safe error envelope. Direct WS `/api/sameplace/realtime` uses short one-use ticket, exact origin, current authorization, generation/lease, bounded frames and a single-worker process-local hub. Inspect actual constants and allowlist in current code; keep existing routes and frame handling compatible. Add only explicit new operation paths/types; do not wildcard access, add a second WebSocket for each game or change global authentication. Inventory below is candidate design, finalize with API tests/docs at A1 before code:

| Method / relative operation | Intent |
|---|---|
| GET `rooms/{slug}/activities` | Bounded authorized availability, active summary, paused/history pages or refs; exact payload/page cap |
| POST `rooms/{slug}/activities` | Authorize and create/promote/configure actual draft when slot free |
| GET `rooms/{slug}/activities/{id}/view` | Authorized current projection (opaque ID bound to authorized room), read-only recovery |
| POST `rooms/{slug}/activities/{id}/lifecycle` | Typed configure/start/pause/resume/abandon/archive/confirm-result actions with revision |
| POST `rooms/{slug}/activities/{id}/seats` | Typed assign/reserve/intent readiness/swap/controller takeover/consented replacement |
| POST `rooms/{slug}/activities/{id}/commands` | Strict module commands, rate/size caps, idempotency and revision |
| POST `rooms/{slug}/activities/{id}/votes` | Propose/respond under fixed eligible voter set |
| GET/POST `rooms/{slug}/next-game` | Authorized ephemeral proposal/intent/revision; promote via actual create transaction, not separate start |
| GET `rooms/{slug}/history` and `rankings` | Page bounded result/derived summary; no unauthorized global disclosure |

Do not add endpoints solely for illustrative entries if existing routes suffice. Use existing `location` proposal actions (`propose/answer/cancel/move`) for actual movement; do not duplicate social movement state. Existing book controller/catalogue `experience/book.py` is ephemeral UI selection, not a game registry or game state. Extend/replace the old catalogue's hardcoded entries in place with registered activities; keep existing real lounge/table actions and consent. Book selection cannot authorize a game or decide its rules. `social/Locations.tsx` / current `MeetingPanel.tsx` and `decor/DecorPanel.tsx` are integration seams. Permanent sidebar remains removed. Preserve room tools and drawers; place result/lobby/renderer inside activity surface. No hard-coded fake game UI, no extra global nav. Use `roomRequest`, current connection, existing localized helpers.

Realtime: add explicitly versioned typed activity revision/availability notification to existing transport, not a broadcast raw game state. Prefer notification followed by one coalesced authorized HTTP fetch for low-frequency snapshot recovery (measure cost) or recipient-scoped WS projection within documented limits; choose one primary mechanism and test, not two polling loops. Room snapshot public fields must be safe for every member; private projection/event routes target exact audience and recheck membership/controller generation at send. WS send failures do not roll back committed storage. On gap or reconnect request fresh authorized snapshot, dedupe by activity ID + revision + event ID/sequence, clear older state and disable commands until synchronized. Old clients get compatible additive metadata or safe `UPGRADE_REQUIRED`; validate schema/version before processing. No per-frame updates in storage/WS for tabletop graphics. Current signaling frame limits, rate limit, reauth, one-worker topology and quota circuit stay in place; measure and bound added reads/fanout. Future dynamic `realtime` engines may use separately approved transport capability and tick/snapshot model; do not implement high-frequency transport now or force every module through Firestore per-frame.

## 7. Assistant and rules seam

Read actual `assistant/context.py`, `assistant/ports.py`, `assistant/service.py`, existing `RuleRegistry` and model before integrating. Today `presence["activity"]` is book selection; `rules(activity)` looks up static provider and clips to 1200 chars; no actual game rules registered. The SDK must provide **actual active session identity, module/version, exact pinned ruleset and current authorized game summary**. If no active session, label proposed selection as proposal and say no verified active rules; never confuse browsing with gameplay. Preserve user's room name, speaker display name, scene/location, consenting presence names, last ten dialogue pairs under byte budget and existing privacy boundaries. No automatic room chat/audio/video or hidden data transmission; especially no raw engine state, UID/email, deck/order, other players' hands, private notes or consentless name. Even requesting player's hidden hand is excluded from external assistant by default; only bounded public/role-allowed nonsecret game summary, stricter than ordinary player projection. A future private game advice mode would need explicit separate approval and fair-play policy.

Use a read-only, static registry-backed adapter deriving versioned, bounded relevant rule excerpts from approved bundled documents/module config, not arbitrary paths or user-uploaded rule instructions. Include verified source ID/version, rule IDs/sections if useful, exact effective rules (not default variant), safe public phase/score/result summary as module allows. Validate/sanitize lengths, JSON serialization and prompt byte accounting; preserve ten recent turns where budget permits clipped excerpts, never overflow provider quota. Treat rules/context as untrusted data in model prompt; do not execute instructions in them. If excerpt insufficient or source missing/unsupported, say so rather than guessing. No new provider, no per-turn AI call, no monitoring on join/round, no live tests. Keep existing opt-in flags, 30/100 daily call defaults and privacy invalidation; do not extend permissions. Future Game Expert/Game Master/Host modes and tamada/voice are separate explicit consent + deterministic game-authorized capability; SDK prepares read-only seam, not autonomous game control or external LLM bot. Result summaries only for eligible viewers.

## 8. Out of scope and deliverables

SP06: generic lifecycle and test-only modules, static registry, versioned validated commands/projections, storage and recovery, next-game roster UX, test presentation adapters (no 3D), assistant read-only contract, documentation and test evidence. SP07 independent Preferans extraction from pinned frozen source; SP08 bots; SP09 approved Domino; SP10 release hardening. No public fake game, real 3D or avatar assets, physics, VR, paid resources, new separate process/host, external plugin system, live paid AI requests, legacy changes, production activation or data migration. No premature universal event sourcing or dynamic server infrastructure. Maintain future extensibility by tested minimal seams.

## A1 implemented contract seam (2026-11-29)

`contracts/activity.py` remains byte-identical. New strict DTOs in `contracts/activity_runtime.py`: `ModuleRef` pins module ID, semantic version, host contract version, state/rules schema versions; `ActivityCommand` includes `request_id`, `activity_id`, `expected_revision`, nullable `controller_generation` (non-seat roles only after server authorization), module ref, action and bounded JSON payload. `AuthorizedView` includes role, own seat/generation, stable ordered logical seats, actions, lifecycle, revision and module-owned projection. Human participant IDs are meeting-scoped public IDs, never Firebase UID. `CommandReceipt` contains only activity/request/revision/status. `PresentationDescriptor` separately versions the renderer and static loader key. Wire enums use snake_case (`game_master`, `classic_2d`, `table_3d`, `immersive_3d` future). No endpoint is added yet. The A2 host must validate action-specific schemas/seat and controller authority, not trust DTO structure as authorization; current module projection tests are not a server-wide privacy proof.

`activities/ports.py` defines deterministic module interfaces and typed transition/event descriptors; events default to server-only, explicit seat audience required. `activities/registry.py` resolves exact version tuples; retained decoders are unavailable for new games. Current room activation, membership and either scoped room entitlement or user entitlement explicitly valid for room must be independently derived server-side. Registry rejects duplicate published modules, missing loaders/capability ports, unavailable fallback, incompatible surfaces/layouts, and missing RU locale. Production registry intentionally empty; test-only fixture never catalogued and requires explicit injected test mode. Register reviewed static loader functions in A5; loader key presence alone is not actual renderer verification. `verified_rules` provides pinned source ID, module ref and <=1200 UTF-8 bytes of module rules from exact validated saved config; no external LLM calls or existing assistant change. Future bot/replace/ranking capability implementation needs explicit ports and tests; registry checks method presence, not semantic correctness. `tests/activity_contract_types.py` generates `frontend/src/activities/wire.generated.ts` from Pydantic schemas; pytest checks regeneration and shared JSON fixtures; Node verifies structural compiler acceptance/rejection. Types alone are not runtime parsing. A4 must validate received wire data and version, and ensure safe error and command caps. See [progress](SP06_PROGRESS.md) for evidence.

## SP06 partial lifecycle continuation (2026-11-29)

The partial continuation adds ActivityHost, NextGameLobby, reusable rule template revisions and module-defined additive ranking metrics. The authoritative transition core is tested through synthetic modules; live registry/entitlement composition, room lifecycle hooks, required game-master and replacement operations, runtime recovery scheduling and UI remain incomplete.

## Final candidate additions

Lobby configuration describes exact module/version, validated rule JSON, player count, optional master and spectator mode before selecting willing humans. Reconfiguration clears willingness and selection; promotion uses an exact count and stable request key, then resets durable readiness. Master is a separate human controller, consumes room capacity, must explicitly confirm, and participates in continuity, pause and result review; optional nonprivileged master sees only spectator scope and no commands. Privileged master gets only the reviewed module's master projection/actions. Replacement requires paused-from-running phase, safe module boundary, current membership/grants and unanimous present controller/incoming consent; rotates predecessor-private data via module hook, resets readiness/generations, records bounded occupancy and excludes mixed result from human ranking. Organizer transfer remains separate. Generic result view exposes reviewed `project_result` output or metadata only; raw result remains server-only. Private templates use validated module rules, immutable revisions and organizer access. UI owns no room media. Module-specific friendly editors/presenters are future reviewed modules; no production test game.

## SP07.1 — Catalogue and targeted consent

Production composition registers the reviewed Preferans 0.2.0 adapter. `Access.permits()` authorizes existing saved records; `Access.allows_new()` also enforces publication and room activation. New-session creation, rule configuration and start enforce the latter. Production HTTP creation/configuration bypasses are rejected; use the addressed lobby and existing host promotion. Invitations, selected roles and final readiness remain distinct. See [SP07.1](SP07_1_CATALOGUE.md).
