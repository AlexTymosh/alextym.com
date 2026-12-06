# Room-first architecture (normative, SP07.4)

> See [Firestore efficiency standard](FIRESTORE_EFFICIENCY_STANDARD.md). The storage optimization must retain the existing durable authorization, generation and revision fences.

Status: approved architectural direction; SP07.4 integration candidate. The implementation and acceptance status are recorded separately in `SP07_4_ACCEPTANCE.md` and `SESSION_NOTES.md`. This document supersedes older descriptions that treated a game, the `table` marker or an activity drawer as the room itself.

## 1. Product model

SamePlace is a place for people to meet. A room is the primary product entity. A game is an optional module running in a room, not the owner of identity, invitations, media or navigation. A user may join a room to talk, remain a spectator, or participate in a game. These are independent decisions. The lounge is a room configuration, not an exception to the model.

| Concept | Owns | Does not own |
| --- | --- | --- |
| Parent Room | Membership, owner/roles, entitlement policy, capacity, shared settings and parent admission | A particular game or renderer |
| Child Room | Stable ID, parent, template, module slots, grants, optional session binding | User identity, connection, seat or game state |
| Meeting | Process-local live parent meeting and revision stream | Durable admission, unfinished games |
| Presence | Current location and live connections for each person | Permanent grants or seat allocation |
| Invitation | Addressed, expiring offer to enter a room | Acceptance of game rules, seat or new account |
| ActivitySession | Rules, roster, authoritative state, lifecycle, scoring, receipts and version pins | Media, coordinates, room shell, animations |
| Presentation | Authorized projection, scene layout, controls and visual effects | Authority to mutate game state |

A root Room is the existing durable parent ACL and capacity boundary. Its lounge and child rooms share one meeting transport and identity. A child room is not a second independent root account or ACL collection. The user-facing name remains room for both. The historical backend class `ActivitySpace` represents the live activation of a child room, not its persistent identity.

## 2. Composition, not inheritance

Do not subclass Room into an expanding hierarchy of PreferansRoom, DominoRoom, TVRoom and so on. Templates select capabilities and modules. The descriptor reserves named module slots (the current candidate uses `primary` only). A future living room may include a television and music; a game room may include media and the AI assistant. Template/module metadata is versioned and trusted by code. Remote configuration may select registered modules, never import arbitrary code or a URL. A gallery or TV template is not implemented merely because its label is shown.

The first implementation supports an existing parent lounge and the activity child template. Parallel activation of multiple child rooms and additional module slots are explicit future expansion, not silently supported by this candidate. Keep the shape extensible without adding a speculative plugin framework.

## 3. Dependency boundaries

```text
Room Core / Room SDK (identity, hierarchy, grant, navigation)
     |                   |
Realtime Hub          Module Registry / Activity SDK
     |                   |
Media adapter         Game engine -> committed semantic events
     |                   |
Room shell / scene anchors <- authorized presentation adapter
                         |
                  Local animation and input runtime
```

- Backend room persistence must not import a specific engine, React or media provider. Activity integration consumes the room SDK, not the reverse. The root ACL change fence can call the durable admission prune port through the existing composition boundary.
- A module registers its rules, commands, exact version, capabilities and presentations through the existing Activity SDK. The room coordinator does not contain game-specific rules, scoring, card ranks, domino values or visual timing.
- Presentation consumes an authorized projection and submits typed commands through the host. It never writes Firestore, opens a second game socket or treats animation as game authority.
- The same person identity follows a room transition. Video and microphone permissions are preserved; media tracks are remapped using authorized participant IDs, not visual seat order.
- A scene owns its artwork and anchors. Common controls, dialogs, lists, themes and accessible focus handling belong to the Design System.

## 4. Security invariants

1. Parent membership and entitlement checks are fresh, server-side and necessary for entry. A child grant adds a narrower authorization boundary. A grant is not a bearer token; knowing an ID does not permit entry. Removing parent membership prunes grants. Parent archive or entitlement removal still denies the relevant operation.
2. Current room presence is server-derived, never supplied as a trusted request parameter. Joining a child does not give a seat. A seat is explicitly allocated by the game host. A spectator receives only the authorized spectator projection. Room access does not imply access to another module or an unrelated saved session.
3. A root has one active game slot in the initial release. A person may have several paused games but only one active seat lock globally. Root capacity remains aggregate across child rooms, not multiplied by them.
4. Every gameplay command requires matching live space, session, controller generation and expected revision; receipt replay remains idempotent. The authoritative game state, hands, deck order and server-only events are never broadcast to a whole meeting.
5. Do not hold the Hub lock across Firestore operations, external calls or a provider callback. Capture presence, validate policy/commit durable data, then revalidate the live epoch and revision. On uncertain outcomes fail closed; recover using durable identity and receipts. Real race and disconnect acceptance is mandatory.

## 5. Resource and release constraints

No new billed service, database, public permission, feature flag or production setting. Keep one parent meeting socket per admitted browser connection and use existing WebRTC. Durable child metadata is bounded, read on explicit status/navigation, and written on creation, grant, binding, revocation or retirement, never each heartbeat. The existing Firestore server-only collection and buffered UoW are used. No browser Firestore permissions are added. Monitor quotas before broadening the pilot.

The frozen original Preferans project is a reference implementation. Its source, assets and public behavior must not be modified by SamePlace changes. Reuse or adapt its components inside SamePlace with audited provenance. Do not substitute a newly invented simplified game surface for a parity requirement. SP07.5 completes visual/interaction parity and common presentation runtime; SP08/SP09 cannot begin until the private three-player plus observer acceptance gate is met.

## 6. Decisions and documentation discipline

Each change documents the responsible layer, its contract, permission checks, durability, failure behavior, compatibility, tests and remaining limits. Distinguish implemented code, target architecture and observed deployment behavior. Do not equate CI success with real media or multiplayer acceptance. Keep `SESSION_NOTES.md`, canonical Russian specification and development plan synchronized. Review changes against `ROOM_SDK.md`, `ROOM_LIFECYCLE.md`, `PRESENTATION_CONTRACT.md`, `DESIGN_SYSTEM.md` and `MODULE_DEVELOPMENT_GUIDE.md`.
