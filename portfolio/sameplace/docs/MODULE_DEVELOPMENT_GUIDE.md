# Module development guide — Room-first and presentation-independent

> All modules must follow the [Firestore efficiency standard](FIRESTORE_EFFICIENCY_STANDARD.md): pure independent projections, immutable state revisions and no provider I/O in presentation code.

For registration and publication follow [ADR 0016](adr/0016-unified-activity-registration.md). Add one trusted backend declaration in `activities/module_catalog.py` and a static frontend adapter in `activities/client-adapters.tsx`; the catalogue and metric labels derive from the declaration. New modules default to coming soon. The cross-layer CI gate verifies manifest, adapter, localization and metrics. No per-game environment flag.

## 1. Design a module, not a separate room system

Start with a stable module ID, supported exact contract/state/rules versions, manifest and capabilities. Define room requirements (capacity, media behavior, spectator mode, optional game master, primary/auxiliary slot), then use the shared Room SDK for admission. Do not duplicate authentication, invitation, navigation, media signalling, session store or player identity. A non-game module may use a room without a game session; its template and authorization still use the same model. Only the activity template is currently executable; other templates require implementation and acceptance.

## 2. Example: Domino

1. Implement rules as pure domain functions and validated config (number of players, target points, doubles, draw/pass rules and chosen variant). Define deterministic initial state and transitions, tests for legal and illegal placements, scoring and completion. Keep game-specific code in its module; no React/CSS or media dependency in the engine.
2. Register a reviewed `ActivityModule` using the existing SDK ports. Implement manifest, validate_config, create_state, start, legal_actions, apply_command, project, encode/decode and rule_excerpt; implement only declared pause/resume/deadline/result capabilities. Exact versioned state and rule snapshots stay durable. Existing seat locks and receipts govern concurrency. No direct database writes from engine.
3. Design player/spectator projections. Hidden tiles, draw pile order, private hints and server-only events never enter public output. Validate commands on the server regardless of UI. A user who entered a room is not a seated player until the activity host allocates a seat.
4. Create a presentation adapter with a room scene and logical anchors: own rack, opponent racks, table board, stock, score sheet and video seats. Use trusted presentation descriptor and loader; no arbitrary remote scripts. Reuse the common renderer lifecycle and presentation runtime once SP07.5 lands. Design module-specific art and sounds; do not copy Preferans rules or DOM assumptions.
5. Map committed events to visual effects (`tile.drawn`, `tile.placed`, round completion). Only include permitted tile data. An animation failure must not change the game outcome. Use shared anchor movement, drag/drop and expansion primitives, local reduced-motion and cleanup. Ensure re-entry displays current authorized state rather than animating all history.
6. Integrate module catalogue availability, room entitlement and publication separately from code registration. A future room template config may combine game, TV and music slots; no implicit licensing bypass. Ship disabled/coming-soon until explicit authorized pilot and all gates pass.

## 3. Other activity templates

TV: primary media/content module with permission/licensing checks and synchronized playback state; room presence and video remain shared. Quest: a scene and puzzle engine, permission-checked clues and shared objects, reusable object interactions. Music/assistant: auxiliary capability where enabled; consent and private assistant histories remain intact. Do not implement a paid external provider or assume rights to copyrighted content without review.

## 4. Testing checklist for every module

- Engine: legal/illegal actions, deterministic replay of state, boundary cases, version migration, stable final result, idempotent receipts.
- Room: organizer and participant permissions, direct uninvited entry, revoked parent member, publication/licence changes, leave/rejoin, restart, multiple tabs and capacity. No extra socket or DB polling.
- Presentation: exact projection role, spectator hidden-data tests, duplicate/gap/reconnect handling, cancel/dispose, keyboard/reduced motion, visual and functional parity where adapting an existing game.
- Media: track mapped to participant ID, correct room channel, no cross-room audio/video when isolated, no leaked tracks on repeated moves.
- UI: all personal palettes, laptop and mobile sizes, local language keys, disabled reasons, real modal, focus and accessible interaction.
- Resource: measure bounded reads/writes, memory, bandwidth and existing provider free quotas. No new paid service or automatic publication.
- Documentation: manifest/version, module responsibilities, contracts, privacy, runtime behavior, fixtures, CI and private acceptance evidence. Update SESSION_NOTES.md and roadmap. Green unit tests alone are insufficient.

## 5. Prohibited shortcuts

No game engine controls the Room or parent ACL. No animation controls server rules. No independent WebRTC mesh or WebSocket for a presentation. No global DOM ownership, direct Firebase browser access, raw secret state projections, fake player readiness, hidden unsupported buttons, or silent mass migrations. No changes to the frozen legacy Preferans project. Reuse behavior through explicit adapters and tests, not copy/paste of a whole standalone app's infrastructure.

## Platform design boundary (2026-12-09)

The [Modern Spatial Glass contract](MODERN_SPATIAL_GLASS.md) governs platform controls and supersedes conflicting historical platform style instructions. It does not recolor scene artwork, replace the Room/Activity SDK contracts, or alter the protected Domino and Preferans presentation. Verify scope and baseline screenshots before acceptance.
