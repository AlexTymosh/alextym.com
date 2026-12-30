# Presentation contract — engine, semantic events, scenes and animations

## 1. Authority

The engine owns legal rules, deterministic state transitions and scoring. The ActivityHost owns transactions, expected revisions, receipts, exact module version, controller generation, permissions and persisted results. `Transition` and `SemanticEvent` already exist in `activities/ports.py`; do not introduce a second engine event bus. The presentation is a recipient-scoped read model. Its only path to mutate the game is a typed, authorized command through the host. An animation callback may update local display, never commit a move, decide a winner, reveal a hand or start the next deal.

The new SP07.4 `contracts/presentation_events.py` defines version 1 of the committed presentation event envelope. Host public journal rows gain a revision-local ordinal. The journal remains bounded at 32 public events and is committed with the authoritative transition. Older rows without ordinal are snapshot-only, not replayed. Existing event kinds are not renamed in SP07.4. The adapter can produce typed envelopes from newly committed public rows, but no new event endpoint or private event delivery is enabled yet. SP07.5 must integrate delivery with the authorized view and validate the audience; the raw journal is server-only. Do not expose `committed_events` directly without permission checks.

| Field | Meaning |
| --- | --- |
| contract_version | Envelope format, currently 1 |
| activity_id | Exact session identity, never merely a module ID |
| revision | Committed authoritative revision |
| ordinal | Stable ordering within revision, zero-based |
| kind | Bounded module semantic event identifier |
| payload | Bounded JSON, no raw engine snapshot or hidden hand |

The tuple `(activity_id, revision, ordinal)` is the deduplication key. Events are not guaranteed to arrive exactly once, nor is the bounded journal a complete replay log. Initial mount, reconnect, revision gap and unsupported kind must render from a fresh snapshot and skip unsafe historical animation. No attempt to infer unseen private data from a public event. Future seat/game-master events require independent audience validation; never label private cards public. A public-summary spectator is not necessarily permitted the public-board animation payload.

## 2. Event vocabulary and mapping

Common semantic lifecycle names may include `game.started`, `turn.changed`, `round.completed`, `game.paused`, `game.completed`. Game-specific namespaces may include `card.dealt`, `card.played`, `trick.completed`, `tile.drawn`, `tile.placed`. These are design examples, not a change to current engine event names. In SP07.5 map existing Preferans transition events and authorized state deltas into the versioned envelope with explicitly reviewed payload schemas. Use generic primitives only where two modules have a real common need. Preserve the original animation timings and action semantics as tested, not an arbitrary CSS recreation.

## 3. Scene and layout contract (SP07.5 target)

The Room Shell hosts a renderer in its main workspace, not inside an activity drawer. Layout owns named, scoped scene anchors. Examples: `seat.self`, `seat.left`, `seat.right`, `table.center`, `deck`, `score.sheet`, `tile.rack`, `tile.board`. Logical seat IDs from the host map to presentation-relative seats; coordinates are computed by the scene using element bounds and transforms. The engine never imports DOM, pixels, viewport, theme or card artwork. Resolve anchors inside the mounted workspace; do not query global document/body or move nodes to an unrelated room.

A module registers scenes and animation handlers through the trusted loader/presentation descriptor seam. Existing `PresentationController` already provides accept/suspend/resume/dispose and stale revision handling. Extend that seam for the runtime; do not create a second independent controller for the same projection. The room provides media slots and lifecycle, not game-specific controls. The shared runtime may provide bounded animation queue, cancellation, anchor resolution, clone cleanup, pointer/keyboard interactions, optional sound and reduced-motion fallback. Its API is based on authorized semantic data and visual anchors, not on Preferans-specific cards.

## 4. Preserve the original Preferans experience

Reference frozen source commit `1e76eaa4c0ba58ceed0e5b5615917a6ee229f777`. Preserve original `GameTable`, `Notebook`, `BidPanel`, scene art, `table-motion`, pointer drag, `interaction-model.animationBetween`, hidden-discard and sheet-tear behavior, menu, table themes and player controls. Current SP07.3 adaptation includes those components, but does not establish full integration parity. Audit each legacy feature against the authoritative SDK projection. Do not invent values for missing private fields, raw scores, history or timers. Extend the engine projection only when authorized and necessary. Until migration is complete the existing state-delta animation adapter remains a valid fallback.

The original game transport is never imported as an independent socket or API. Media slots use stable participant IDs (`mediaForSeat`), not seat array order; local microphone/camera controls belong under own avatar. Before gameplay, the rules and start controls are reachable at laptop size without scrolling beneath the table. In SP07.5 restore top menu, move scale into that menu, keep game table artwork separate from platform palette and simplify setup. Confirm actual screenshots and a complete real multiplayer game, including reconnect, observer and score history.

## 5. Runtime guarantees and reusable primitives

- Queue visual effects per presentation instance. On new session, leave, revocation or dispose, cancel all pending work and detach animation artifacts, timers and observers. Suspend must not preserve authority to send a command.
- If another event arrives during a visual effect, reconcile from authoritative state; bounded queues and reduced-motion support prevent interaction deadlocks. Never delay a server command indefinitely until CSS completes. The authoritative state is rendered immediately on catch-up.
- The generic runtime offers drag/drop and anchor-to-anchor movement. The module decides what is legally draggable and what command/payload a valid drop requests. Keyboard alternatives remain available.
- Domino may reuse a rack/board anchor, tile draw/move effects and media slots. It must not import Preferans bids, score tables, card validation, or copied game-state logic. Quest props may reuse open/close and focus primitives without any game session.
- Tests: event envelope validation, ordering, duplicates, gap fallback, unsupported event, cancel on leave, no private payload for observer, reduced motion, no mutation from animation, full original visual parity. SP07.4 only provides the new envelope and public journal identity; these runtime and integration gates belong to SP07.5.

## SP07.5 integration candidate

See [SP07.5 presentation](SP07_5_PRESENTATION.md) for the live projection transport, atomic setup, event queue, scene anchors, compatibility and remaining parity checks. Presentation events are decorative and never the source of game authority. Snapshot differences remain the source of existing original table animations until their parity is verified.

## SP07.5.1 room dialog and completion contract

Shared RoomDialog is presentation-only. It owns focus, overlay layout and accessible title; it must never decide membership, command legality, scores or results. Modules supply semantic controls from the authorized view. Room setup is a validated, meeting-local draft; a new party does not create a new permanent room. Completion, rematch and sheet animation use server-confirmed transitions; never synthesize a result from an animation or broadcast another player's private projection. See [SP07.5.1 finalization](SP07_5_1_FINALIZATION.md) for acceptance and compatibility constraints.

## Platform design boundary (2026-12-09)

The [Modern Spatial Glass contract](MODERN_SPATIAL_GLASS.md) governs platform controls and supersedes conflicting historical platform style instructions. It does not recolor scene artwork, replace the Room/Activity SDK contracts, or alter the protected Domino and Preferans presentation. Verify scope and baseline screenshots before acceptance.
