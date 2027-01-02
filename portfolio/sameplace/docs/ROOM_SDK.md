# Room SDK — implementation and extension contract

**Required for every integrated game room (2027-01-02).** Follow [NAV01](NAV01_UNIFIED_NAVIGATION.md).
`MeetingPanel` supplies exactly one `RoomHeader` through `ActivityWorkspace.renderHeader`.
Keep its identity, central game menu, shared tools, responsive behaviour and confirmed
departure actions in preparation, play, pause, recovery and review. Follow Domino and
Preferans for `GameMenu`. A module may supply its own scoreboard below that header.
Standalone test fixtures may use a fallback only when no host header was supplied.
Keep the same authorised room media, voice, chat and music owners during results.

> SP-MUSIC is a planned extension of the existing room-owned audio boundary. See [product requirements](SP_MUSIC_REQUIREMENTS.ru.md), [architecture candidate](SP_MUSIC_ARCHITECTURE.md) and [delivery plan](SP_MUSIC_PLAN.md). No wire contract or runtime change is implied by M00.

> Current product standard: [Room & Activity Lifecycle v2.0](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md). ROOM01 (#388) requires individual entry and strict media scope protocol 2; the legacy `isolate` flag no longer enables shared AV. [ROOM01B](ROOM01B_NAVIGATION_AND_MEDIA.md) describes the navigation follow-up. Historical details below that conflict with the approved standard or implementation status must not be used as new contracts.

> ROOM01C adds an independent, bounded meeting-local chat with a fresh live membership generation, separate common history and current-location-only authorization. See [ROOM01C location chat](ROOM01C_LOCATION_CHAT.md). Radio and full transition reconciliation remain outstanding.

> ROOM01D adds [location-scoped radio](ROOM01D_LOCATION_RADIO.md), sharing the live membership fence and one output node per meeting. Legacy durable decor settings remain the initial lounge/table defaults; runtime radio controls are transient.

> ROOM01E adds [transition source fencing and telemetry](ROOM01E_TRANSITION_RELIABILITY.md). Explicit UI commands use a meeting-local request receipt and membership generation; the server remains authoritative.

> ROOM01F strengthens [activity recovery](ROOM01F_RECOVERY.md) with the existing transition proof and membership-bound queued departure. Private gossip re-entry and cross-tab coordination are not certified.

> ROOM01G adds [bounded private conversation recovery](ROOM01G_GOSSIP_RECOVERY.md). Recovery grants are tied to the original live conversation and authenticated participant, not the generic gossip location.

> ROOM01H adds [multi-tab media ownership checks](ROOM01H_MULTITAB_MEDIA.md). Connection cleanup reconciles media endpoints even when another tab preserves account presence; the current one-publisher policy remains unchanged.

> ROOM01I adds a [real local transport acceptance harness](ROOM01I_RTP_ACCEPTANCE.md) using the production mesh and local ASGI server. This is verification infrastructure, not a certification.

> [LAUNCH01A](LAUNCH01A_CONSENT_FOUNDATION.md) begins the common activity preparation follow-up: unchanged configuration preserves consent, and game masters must explicitly consent. ROOM01 local RTP evidence is recorded without certifying hosted acceptance.

## 1. Scope

The Room SDK is a boundary inside the existing SamePlace application, not a new service. It is composed with Room Core, Activity SDK and the Realtime Hub. Current code locations:

| Responsibility | SP07.4 implementation |
| --- | --- |
| Parent identity, roles and membership | `rooms/service.py`, existing Room Core |
| Durable child descriptors and grant operations | `rooms/child_rooms.py` |
| Live activation and invitations | `activities/spaces.py` (compatibility name) |
| Navigation and policy coordination | `activities/space_runtime.py` |
| Live presence and scope proof | `social/hub.py`, `activities/bridge.py` |
| Session transaction and seat locks | `activities/host.py`, `activities/persistence.py` |
| Channel routing | `media/signaling.py` with existing `spaces.channel()` adapter |
| Room shell and navigation | `MeetingPanel.tsx`, `ActivitySpaces.tsx` |
| Palette and common UI foundation | `frontend/src/design-system/`, scoped root CSS |

The first release uses one live activity room cache on `Meeting.activity_space`. It is not a database of rooms. Multiple durable rooms and unfinished sessions can exist; multiple simultaneous child activations, non-game template loaders and global cross-root navigation are future extension. Do not create a second competing room framework.

## 2. Durable storage

`child_rooms_<parent_id>` in the existing server-side Store contains `schema_version: 1` and a map of descriptors keyed by opaque stable child ID. Each descriptor has `id`, `kind: activity`, `owner` (public participant reference), `grants` (public participant references), `modules.primary` (exact registry ModuleRef), `isolate` and `activity_id` (null until a session is bound). The parent ID is the storage namespace; a child cannot be resolved across a parent boundary. Module slots form the composition seam. `kind` is a template discriminator, not a Python subclass. Only `activity` is implemented for new child descriptors in SP07.4. Lounge remains the root's existing default workspace. Grant references are not auth credentials; server verifies actual actor UID and parent membership. Never expose a grant list to unauthorized clients.

Limits: at most 12 durable child descriptors per parent and 100 distinct historical/current grant references per descriptor, plus existing 10-human meeting capacity and 10 unfinished game limit. Explicit close retires empty drafts or terminal descriptors. Opening a new game also removes obsolete terminal descriptors from this directory, not from game records. Unfinished session records, results and seat-lock semantics are unchanged. An empty unbound draft can be re-entered by a granted member and closed by a parent organizer. No TTL deletes unfinished games. Bound session state has its existing storage limits. These bounds are initial engineering decisions, not pricing tiers.

The module/session binding is written in the same buffered transaction as `ActivityHost.create`, with the current live scope and grant roster checked. A committed game is never copied to a second record when re-entered. If a create receipt arrives late, the live workspace refreshes its binding from the durable descriptor.

## 3. Existing transport

Use the existing authenticated `/rooms/{slug}/activity/space` endpoint and BFF allowlist. No new REST prefix, provider, socket or Firebase client permissions. Connection ID is supplied by the existing authorized realtime session. DTO validation rejects extra fields.

| Action | Fields | Authorization and result |
| --- | --- | --- |
| invite | module, recipients, isolate; optional resume_id | Organizer, exact available module or compatible saved session, all recipients eligible; persist child and owner's grant, keep sender in the source until separate acceptance, send addressed pending notices |
| answer | space_id, accept | Valid pending notice, or compatible duplicate response. On accept recheck parent ACL, entitlement, inviter role, blocking relationship and saved phase; commit grant; enter. Decline has no grant write. |
| join | space_id | Fresh parent ACL, durable grant or proven legacy saved controller/organizer; exact module compatibility; slot constraints. No new invitation or seat. |
| leave | space_id | Current live membership; remove presence only, preserve grant and session; technical pause if a required controller departed |
| watch | space_id | Current admission and spectator policy; voluntary watch selection, no seat |
| close | space_id | Current parent organizer in room; return people to lounge; preserve unfinished session and grants; retire empty/terminal descriptor |

`activity/status` projects `room_directory` to the current actor as a list of `{id,module,activity_id,phase,occupants,can_enter}`. No internal UIDs, private state, grants or other-root data. One bounded read per explicit status, invalidated by the existing activity revision. `session_page` in production is restricted to granted sessions, legacy-authorized controllers and authorized session organizers (management metadata only) and includes the currently bound saved session even when older than the first page. The existing organizer may invite again to a saved session when the live activity room is closed. No mass update of existing room records is required.

## 4. Migration and compatibility

A legacy unfinished activity without a descriptor is projected using its activity ID as a stable child alias, with admission derived from its current organizer and active saved controllers only. This does not resurrect unknown historical spectators or unaccepted invitations. On authorized open/join, materialize the descriptor lazily in the same parent namespace. A newer descriptor already bound to the session wins; never create a second alias. Existing session ID, rules version, state revision, score, result and lock keys stay unchanged. No data rewrite of legacy Preferans or root documents.

Deployment must use matching frontend/backend revisions. Old clients may still create invitations without the new join action; they must not be used for acceptance. A backend rollback to SP07.3 ignores the new child metadata and loses the re-entry UI, but existing game records remain readable. Do not delete the new metadata to roll back. Check the active game slot and pause before rollback. No automatic deployment is performed by the installer.

## 5. Extending room templates later

A new template declares a stable ID, trusted module slots, scene shell, admission policy, optional session and media behavior. The root ACL, navigation, directory and consent mechanism remain common. Define a second actual template only when it can exercise the contract. A future parallel-room implementation replaces the single live cache with a bounded child-ID map and a user-to-current-room map; it must preserve one current location per person and the root capacity. Never use the legacy string `table` as the authority for a new module. See `MODULE_DEVELOPMENT_GUIDE.md`.
