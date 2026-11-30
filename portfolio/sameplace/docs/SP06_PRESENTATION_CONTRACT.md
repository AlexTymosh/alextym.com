# Presentation contract — 2D, 3D Table and Immersive 3D

**Status: DESIGN, SP06 architecture readiness only.** The Owner's 18-section 2026-11-29 brief is incorporated here and in the SDK, compatibility, resource and acceptance documents. No 3D runtime, avatar generation, storage, VR or actual 3D implementation in SP06. Keep the current functional 2D room and existing saved scenes. Read [ACTIVITY_SDK](ACTIVITY_SDK.md) for game authority and [STATE_COMPATIBILITY](STATE_COMPATIBILITY.md) for versions. Do not implement speculative general-purpose engines just to satisfy this document.

## 1. Modes and selection

| Logical mode ID (proposed) | User-facing meaning | SP06 |
|---|---|---|
| `classic_2d` | Flat cards/tiles, accessible conventional game surface | Minimal test-only adapter, baseline fallback; real game in SP07/SP09 |
| `table_3d` | 3D tabletop, objects, perspective, lighting/animation; no need for a full apartment or avatars | Contract test with synthetic lightweight presentation only |
| `immersive_3d` | Virtual room, seated personalized avatars, first-person hands and objects, third-person/spectator camera as allowed | Contract readiness only |
| future additional modes | Enhanced 2D / 2.5D, other approved renderer | Extensible registered identifiers, not an implementation requirement |

One game engine / one activity ID / same authoritative state and commands. Each participant independently chooses a compatible implemented mode and camera perspective. Two participants in different modes can play the same game and observe the same authorized events. A mode is a local presentation preference (initially browser/session-owned, no new durable user setting needed); it never changes rules, scores, private objects, roster, seat, controller generation, activity ID, room, media policy or timer. No synchronization of mode selection across users. Do not confuse future mode IDs or test fixtures with real available modes in the catalogue. If only 2D is shipped, show 2D only. 2.5D is an optional future extension, not a required fourth mode. On failure/loss of graphics context/unsupported device, show a localized message and switch to a compatible trusted 2D adapter if available; if no adapter, offer safe read-only recovery or lounge/leave, not an illegal game move. Reconnect restores current authorized snapshot, not local animation history. Renderer switching must not restart AV/music/room connection, rejoin or spawn a second game socket.

## 2. Ownership and contracts

Logical boundaries: Room Core, Activity Host/SDK, Game Engine, Presentation Adapter, Scene Renderer, Avatar Presentation, Input Adapter. These are responsibilities, not mandatory separate npm packages, services, or seven classes. Keep pure engine independent from React, Three.js, React Three Fiber, Unity, Babylon.js, WebGL/WebGPU, VR, physics, pixels, meshes, avatar assets and device characteristics. Host handles authoritative lifecycle and permissions; adapter translates authorized projection + semantic events into a view and input intent; renderer owns geometry, animation, lighting and local camera. Avatar system belongs to profile/presentation, not engine. Input translates user gestures into typed commands via host, not a second transport or direct database access. Reuse existing Room Shell and Interior Engine rather than replacing them with 3D scene graph.

Candidate descriptor: stable `module_id`, `presentation_id`, `mode_id`, `adapter_version`, `host_contract_range` or explicit supported versions, supported layout/scene surfaces and locale, local resource requirements/fallback, trusted lazy loader key. Keep descriptor separate from persisted game state, not a hard-coded enum in engine. Registry entries statically mapped to reviewed loaders, never import executable code/URLs selected by users. Host catalogue advertises only tested real capability and compatibility, server and client agree on active module version. Version presentation independently; avoid requiring saved games to migrate due to renderer change. Legacy v1 manifests remain valid; optional metadata/additive or explicit new version negotiation per A1. No external executable plugin loader. A renderer cannot grant permissions by advertising a mode.

Minimal typed host contract (illustrative, adapt canonical §10.3 and current code conventions):

```ts
interface PresentationProps<View, Event, Command> {
  activityId: string;
  moduleId: string;
  moduleVersion: string;
  revision: number;
  view: View;                 // authorized snapshot, never raw state
  events: readonly Event[];   // only authorized events after snapshot revision
  allowedCommands: readonly ActionDescriptor[];
  seats: readonly PublicLogicalSeat[];
  viewerSeatId: string | null;
  viewerRole: "player" | "spectator" | "gameMaster";
  layout: ActivityLayout;     // semantic slot/anchor descriptors, not game rules
  connected: boolean;
  locale: string;
  sendCommand(command: Command): Promise<CommandReceipt>;
  requestHostAction(action: HostAction): Promise<void>;
}
```

`View`, `Event`, `Command` are module-owned strict schemas. Host defines the minimal shared envelope and callbacks; no generic universal object physics contract. IDs/role supplied by server projection, not user input. Errors stable machine codes, translated at UI; locale through SamePlace existing dictionary. Module can supply game submenu/actions, rules/help and result summary; no global navigation, raw room store, credentials, Firebase client, unscoped chat/media access or provider secret. Host owns session/fetch/subscriptions and sends current projection to adapter; adapter need not open a socket. Render failure isolated by boundary; room chat, audio, exit and safe game status remain usable. Read-only state during disconnection or incompatible version; commands sent through server only when authorized and current.

## 3. Semantic events and animation

Use module-specific meaningful events with stable event ID/sequence, activity ID, revision, kind and authorized payload. Examples: `player_joined_seat`, `player_left_seat`, `turn_started`, `game_object_drawn`, `game_object_placed`, `game_object_moved`, `game_object_revealed`, `game_object_removed`, `score_changed`, `round_completed`, `game_completed`, `activity_paused`, `activity_resumed`. Names illustrative, follow actual conventions. Common host lifecycle events vs specific module events; do not impose every event on every game. A tile placement event includes stable public tile/target logical slot where allowed; an unrevealed drawn card has public count/event only, private identity sent only to authorized actor. 2D moves sprite, 3D Table moves model, Immersive animates hand — all consume the same accepted event. Server never waits for animation completion; renderer may skip, accelerate, coalesce or simplify animations. Server deadlines and legal actions depend on authoritative state, not FPS, animation callbacks, graphical collision, asset loading or tab visibility. Optimistic animation can be decorative but must reconcile rejection, never commit locally; prefer confirmed events for SP06.

Snapshot + revision is authoritative. Ignore duplicates/out-of-order events by activity/revision/sequence, detect gap and refresh authorized snapshot, cancel obsolete animations. Do not reconstruct hidden state from client replay or store unbounded visual events. On switch/reconnect build from latest authorized view, don't replay all past animations. Never transmit hidden objects with instruction to not draw them; not even in event descriptors, asset IDs, animation state, camera metadata, error/receipt or spectator preview. No spectator omniscience or privileged admin camera. Test against actual HTTP/WS wire payloads and serialized events. Local inputs/animation geometry never widen audience. No arbitrary command triggered by animation or model loading.

## 4. Logical seats, surfaces and spatial anchors

Existing `decor/catalog.py`, `decor/models.py` Scene v1, `SceneCanvas`, `TemplateStage`, `ParticipantLayout`, `templates.ts` and `TemplatePreview` own actual room decoration and 2D geometry. Preserve stable preset IDs, published lounge/table revisions, legacy scene defaults, local background trust boundary and permissions; SP05.9 has 14 known backgrounds / 9 creatable templates including film strip; verify baseline rather than hard-code counts into SDK. No wholesale rewrite of scene or video layout. A functional surface can be a table, mat, deck or future compatible spatial surface, not fixed pixel coordinates. Seat IDs are game logical order, not React index, avatar frame, position or camera. A late guest stays outside active seat layout; observer rail/slot, non-player role slot and compact presence. Existing scene slots may differ from game seats and capacity; renderer resolves logical seats to compatible layout, local view rotates according to own seat without changing game order. Spectator uses stable canonical order, no fake own hand. Controller change does not change seat/score; use stable seat IDs plus generation. Game master can have separate non-player anchor.

Semantic anchor descriptors (candidate extensible IDs; implement only required minimal surface/seat/private/public mapping and observer slot in SP06, others future): `play_surface`, `seat_anchor`, `player_anchor`, `camera_anchor`, `private_hand_zone`, `shared_board_zone`, `object_spawn_zone`, `discard_zone`, `draw_zone`, `spectator_zone`. Scene/presentation resolver maps these to 2D normalized anchors or future 3D transforms, independently versioned descriptor. No coordinate data in authoritative rules or stored state. Stable logical object/zone references from module; spatial mapping belongs to presentation. Do not tie a saved game to one file format or geometry revision. Need deterministic mapping for each allowed player count, compatible surface, local viewport (portrait/landscape, zoom) and viewer seat, with accessibility/safe areas, minimum touch targets, fallback when anchors unavailable. For future 3D use a separately versioned scene descriptor or compatible additive extension; do not make 2D saved scenes invalid. Delay incompatible scene edits until safe game boundary/pause if required; do not prevent unrelated safe decor/lighting changes.

Views: first-person (own seat, own hand where authorized), third-person, tabletop overview, spectator; future free camera optional. Camera may move/rotate locally, cannot change role or reveal hidden hand/deck. Movement of actual 3D avatar or camera is not proof of legal action. Future VR not scope. Keep visual avatars and live video fallback independent of seat/controller/presence.

## 5. Avatar and input independence

A future reusable personal avatar is a profile/presentation asset, potentially used across rooms/games, not part of activity snapshot. Separate Firebase identity, profile/public name, room membership, game seat, seat controller, avatar asset/revision, avatar instance and local animation state. Never use real user face/voice without specific consent, authorization and license. No uploading/storing face photos, biometric models, voice prints or user 3D assets at SP06; no pretending bot is human. Fallback: ordinary avatar/photo/video tile or standard model, subject to current permissions. Future skeletal/facial/idle animation, lip sync, gaze tracking, inverse kinematics, natural seated gestures/hands and interactions are optional client-side presentation features. Local procedural idle animation needs no per-frame server request. Any shared motion/voice-derived signals are a separate consented capability with rate/privacy/budget review; not automatically analyzed by assistant.

Mouse, touch, keyboard, drag/drop, raycast/3D object selection and future VR controller all produce the same validated semantic command (e.g. module-specific tile placement with stable ID and legal logical target). Input adapter does not interpret graphic physics as authoritative. Host derives current actor, seat and generation; module validates command against state and legal actions. Unknown IDs, stale revisions, duplicate commands and unauthorized input rejected without state change. Provide accessible keyboard/touch alternative to drag or 3D gestures. Reduced motion and local preferences preserve gameplay. Do not attach game-specific interaction logic to Room Core.

## 6. Rendering and transport budget

Strict GBP 0 additional mandatory infrastructure. Render/FastAPI/Firestore do not process 3D graphics, textures, skeletal animation, camera streams, per-frame object positions, head/hand motion or local physics. Tabletop multiplayer uses existing authenticated room transport for semantic commands and bounded projection/events, not continuous transform replication. Future high-frequency games (territory/casual action etc.) need an independently authorized transport capability with tick/prediction/reconciliation, separate budget and network decision; no dedicated game server or second WS solely for 3D tabletop. Do not add extra persistent DB polling or heartbeat writes. Measure added operations against existing shared quota. No automatic paid CDN/storage, 3D asset pipeline or extra infrastructure.

Lazy static loaders; don't eagerly import 3D engine/chunks/models/textures/assets for ordinary lounge or classic 2D. No prefetch of all games. Current room-owned `useMedia`, `RemoteAudio`/audio sinks, music and chat must remain mounted outside game renderer; no key on presentation ID/activity ID for their ancestors. Preserve meeting/transport and assistant session while switching renderer; real leave/revoke tears down room-owned resources. On failure isolate renderer only. Lifecycle contract: mount once per chosen adapter, update with authorized projection, suspend render loop on hidden tab (not pause game), resume on current snapshot, unmount/dispose owned resources. Cancel in-flight loaders/requests, listeners, observers, intervals/RAF, worker tasks, animations, object URLs, GPU textures/materials/geometries/render targets/context references, renderer-local audio/subscriptions; do not dispose shared room media. Ref-count/caching only if justified. JS chunks may remain browser cache; no guarantee of immediate memory return. After 20 switches measure resources and peer connections; use local counters and browser evidence. Graceful degradation for low capability, context loss and loading error; no FPS dependence in engine, no new GPU dependency in SP06. Respect existing eco/reduced-motion behavior and resource monitor.

Future assets: trusted static versioned IDs, revision/hash, source/license/attribution, compatible renderer/scene, format, dimensions/size, fallback, LOD, compression and validated limits. Models (e.g. glTF/GLB as later design option), interiors, furniture, textures/materials, lighting, skeletons, animations and game objects independent of state snapshots. Do not define own 3D format now, add libraries or publish untrusted assets. Preserve existing `TEMPLATE_AUTHORING.md`, asset registry, Blob security fixes. Future storage requires separately verified free tier, billing/egress/quota, ACL, upload validation, lifecycle/deletion; don't commit personal data or heavy user models in repo to avoid this gate.

## 7. Observability and validation

Separate bounded metrics for Room Core, Activity Host, registered module, presentation mode, renderer errors/loading and client performance. Reuse existing telemetry conventions; labels only finite known values (e.g. component, registered module_id, mode_id, outcome/error_category), no user/room/activity/avatar IDs, raw names/rules/commands or full URL as Prometheus label. No per-frame network telemetry. Local FPS/resource monitoring and sampled bounded aggregated reports when real renderer exists; full 3D telemetry deferred. No new Grafana plan/cost. Measure baseline and post-change operations, payload, CPU/memory, WS peer count; log redacted counts/codes; no production personal data in test logs. See acceptance P01–P13. Two deterministic test-only adapters with genuinely different local presentations (e.g. flat list and semantic seat/board mock) use one engine and exact same command API. Test simultaneous distinct clients, switching, stale/gaps, cleanup, failure and no AV remount. They do not prove actual 3D support. Future actual renderer requires separate decision comparing Three.js/R3F, Babylon, Unity or other approach, browser device/load and AV coexistence tests, asset/license consent, free-tier measurements. No binding to any vendor at SP06.

## 8. Coverage of the supplied 18-section brief

| Brief section | Incorporated in |
|---|---|
| 1 Context & objective | §§1–2, SDK §1, canonical SP06 addendum |
| 2 Separation | §2, SDK §1 |
| 3 Modes | §1 |
| 4 Adapter contract | §2, compatibility versions |
| 5 Semantic events | §3 |
| 6 Animation independence | §§3, 6 |
| 7 Scene and anchors | §4 |
| 8 Seats and perspectives | §4 |
| 9 Avatar presentation | §5 |
| 10 Input | §5 |
| 11 Multiplayer | §6, SDK §6 |
| 12 Assets | §6, existing template authoring |
| 13 Performance/budget | §6, resource budget, acceptance B01–B05 |
| 14 Observability | §7 |
| 15 Extensibility / technology independence | §§1–2, 7, compatibility |
| 16 Acceptance criteria (all 13) | acceptance P01–P13 |
| 17 Documentation | implementation plan, start/resume protocol |
| 18 Scope limitations | §§1, 5–7; plan and ADR |

No actual 3D acceptance is implied by contract tests. Record DESIGN / IMPLEMENTED / VERIFIED / FUTURE separately.

## SP06 partial lifecycle continuation (2026-11-29)

The local PresentationController implements trusted lazy descriptors, stale-load fencing, fallback and disposal; six synthetic Node scenarios exercise switching and post-game action ports. No React game view, existing room resource remount test, real 3D/immersive renderer or actual device/network evidence yet.

## Final candidate: room mounting

`ActivitySurface.tsx` obtains scoped view plus trusted descriptors; `PresentationController` owns only the renderer, discards late loads, disposes on authority change, invalidates stale callbacks and falls back to classic 2D on load/update error. A stale room/status/view revision hides and suspends the surface. `renderers.ts` currently exposes only `generic_2d`, an explicit text-only diagnostic/general adapter for reviewed modules with empty-payload actions; no dynamic URL loading, raw HTML, real card UI, actual 3D or immersive mode. Missing loaders are not advertised. Existing room media/socket/chat are not renderer-owned. Actual browser resource counters, simultaneous presentations and real AV remain acceptance gates.
