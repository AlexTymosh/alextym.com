# HTTP contract — room core v1

### Captains course and final chart (2027-01-02)

The realtime payload remains `{heading, boost}`. `heading` in input and projected
boats is a number in `[0,16)` in exact multiples of `1/256`, clockwise from east.
Old integer commands remain valid. Older clients requiring integer projections
must refresh before joining a new game. Default speed is 82 fixed units per tick.

`POST rooms/{slug}/activity/result` may include `result.chart` for Captains
historical seats and `public_board` viewers. The chart contains `width`, `height`,
`owners` (dense `d1:` digits, owner + 2), `protected` cell indices and `poses`
in seat order (`[x,y,heading]` in fixed coordinates or null for inactive boats).
The existing 8192-byte saved result limit applies. No media, participant IDs,
input or trail history are included. Older results and summary-only projections
omit the chart. The same result access checks apply to all variants.

SP05.2 supersedes opt-in discovery below: POST `social/search` accepts `query` (empty for first page, otherwise name/nickname or exact account email) and optional `offset` 0–200; returns up to 20 cards and `has_more`. Only active granted accounts appear; no raw email or UID. POST `social/contact` saves accepted-contact private settings; POST `social/contact_rooms` returns only the caller-owned room access projection for that accepted contact. Existing versioned role/remove/invite endpoints remain authoritative. `social/me` includes optional account_name, photo_url and description. See ADR 0008 for current policy; earlier discovery details are historical.

## SP05.1 additive private routes

All existing feature flags, session verification, origin checks, request limits and no-store responses remain in force. No arbitrary query-string forwarding.

| Method/path under `/api/sameplace` | Contract |
|---|---|
| POST `/social/profile` | Optional `directory_name` (max 80) and `discoverable` (default false); updates bounded opt-in index with current verified email digest |
| POST `/social/search` | `{query}` (2–254 chars); authorized opt-in results `{users:[public_id,nickname,avatar,display_name,status]}`; max 10, exact email only; no UID/email response |
| GET `/social/catalogue` | Existing room list metadata plus `interior` and permitted `people` snapshots, no hidden presence counts |
| GET `/social/invitations` | Own unexpired valid direct invitations `{invitations:[id,room_name,sender,expires_at_ms]}` |
| POST `/rooms/{slug}/invite_friend` | `{request_id,target}` public ID; accepted eligible friend, inviter permission and consent; `{id,sent}` |
| POST `/social/invite_answer` | `{request_id,invitation_id,accept}` recipient only; accepted returns existing room projection; decline returns `{id,accepted:false}` |

Targeted bootstrap links retain their existing path. Direct invitations do not carry a bearer token; the authenticated recipient, room record, current eligibility and invitation policy are checked on acceptance. No change to Firebase browser rules.

All API operations are under `/api/sameplace`; same-origin browser adapter `/portfolio/sameplace/api/<operation>` allows only listed operations, and handles POST `session`/`signout` locally. Browser routes: root, `/rooms`, `/r/{slug}`, `/j#<token>` (preferred), `/j/{token}` compatibility. All are feature-gated. No global-site localization or root-level room links.

| Method/path suffix | Request fields | Result |
|---|---|---|
| GET `/status` | Existing SP01 project grant | Original foundation response unchanged |
| GET `/identity` | Verified credential | Own uid, creator capability, platform-owner flag, configured limits |
| GET `/rooms` | Verified credential | Bounded own accessible catalogue and creation capability |
| POST `/rooms` | `request_id`, `slug`, `name`, `capacity`, optional `interior` | Room projection |
| GET `/rooms/{slug}` | Verified credential + membership | Room projection; archived owner management only |
| POST `/rooms/{slug}/update` | `request_id`, `version`, `name`, `capacity`, `interior` | Updated room |
| POST `/rooms/{slug}/design` | `request_id`, `version`, `interior` | Updated room (designer/owner) |
| POST `/rooms/{slug}/archive` or `/restore` | `request_id`, `version` | Updated room |
| POST `/rooms/{slug}/roles` | `request_id`, `version`, `uid`, `roles` | Updated room |
| POST `/rooms/{slug}/block`, `/remove`, `/unblock` | `request_id`, `version`, `uid` | Updated room |
| POST `/rooms/{slug}/invite` | `request_id`, `version`, `target_kind` (`uid` or `email`), `target`, `days` (default 7) | Updated room + one-time `invitation_token` |
| POST `/rooms/{slug}/revoke_invite` | `request_id`, `version`, `invite_id` | Updated room |
| POST `/redeem` | `request_id`, `token` | Member projection; no new platform grant |
| POST `/rooms/{slug}/propose_transfer` | `request_id`, `version`, `uid` | Pending transfer visible to owner/target |
| POST `/rooms/{slug}/accept_transfer` | `request_id`, `version`, `transfer_id` | New owner projection |
| POST `/rooms/{slug}/cancel_transfer` | `request_id`, `version` | Updated room |
| POST `/admin/approval` | `request_id`, `uid`, `approved` | Creator approval state |
| POST `/admin/limits` | `request_id`, `storage_rooms`, `active_rooms`, `active_participants`, `capacity_ceiling` | Policy limits |
| POST `/admin/captains_match` | `slug` | Current running or paused Captains match: `activity_id`, `epoch` (32 lowercase hex characters each) |
| POST `/admin/captains_stop` | `slug`, `activity_id`, `epoch`, `request_id` | `{"stopped":true}` after durable interruption without a result; does not change launch policy |

Both Captains routes require the verified platform Owner to own the active room and have saved game access and a grant to the bound child room. The server rechecks authorization on confirmation and receipt replay. No room connection or playing seat is required. A stale target returns 409 `STALE_VERSION`; reusing a request ID with a changed payload returns 409 `REQUEST_CONFLICT`. Retry an uncertain stop with the identical payload while still authorized. Never substitute a new target automatically. The normal realtime scheduler confirms the terminal marker and notifies sockets; the HTTP acknowledgement does not guarantee delivery to each device.

Realtime input or pause crossing a temporary grant renewal for the exact attached activity and epoch is rejected with `RETRY_REALTIME`. Keep the subscription, wait for an authorized live snapshot and do not replay the rejected control. Missing attachment or mismatched activity/epoch still returns `STALE_FENCE`.

Requests are strict Pydantic models; unknown fields denied. `request_id` is a client-generated opaque ASCII 16–64 chars, not an authentication secret. Slug is lowercase ASCII 3–48 chars with no leading/trailing dash; reserved words denied on creation. IDs, schema/state and error codes are locale-independent. All command responses use HTTP 200; browser text resolves stable codes in Russian resources. `Cache-Control: no-store`, `Referrer-Policy: no-referrer`. No raw validation input is echoed. Errors: 401 AUTH_REQUIRED, 403 ACCESS_DENIED/CREATOR_REQUIRED, 404 ROOM_NOT_FOUND/INVITE_INVALID, 409 OWNER_LIMIT/SLUG_TAKEN/STALE_VERSION/REQUEST_CONFLICT/CAPACITY_LIMIT/STORAGE_LIMIT/etc., 413 oversized, 415 wrong content-type, 422 INVALID_REQUEST, 429 RATE_LIMIT, 503 STORAGE_UNAVAILABLE/IDENTITY_UNAVAILABLE. No cross-room error detail. 404 is also the disabled feature response. Transient failures must not lead to optimistic membership or blind automatic retries. A retry of a command preserves its request ID; new intentional action uses a new ID. The UI refreshes explicitly, no background polling.

Data projections are described in DOMAIN_MODEL.md and SECURITY_AND_PERMISSIONS.md. `room.capacity` is configured, not proof of real-time admission. `room.members` and invite metadata are only included for entitled management roles. No game/activity state or realtime endpoint in SP02.


## SP03 additive endpoints

API prefix `/api/sameplace`, browser BFF `/portfolio/sameplace/api`. All HTTP mutations use POST, strict JSON/body bound, same-origin cookie BFF, verified identity and server object policy. No arbitrary proxy or query string. Read-only history cursor uses POST `/chat/page` solely because the existing BFF denies query strings. Durable commands include `request_id` as in SP02; no version is needed for independent additive social records, while room core updates still use room version. Transaction receipts reject reused keys with different payloads. `ticket`, `chat/page`, `chat/cleanup` are bounded non-idempotency-receipt operations. Private results no-store.

| Method / path | Request / result | Authority |
|---|---|---|
| GET `/social/me` | Public own profile, privacy, friend projections, favourites/recent IDs, inbox | Scoped identity / existing profile |
| POST `/social/profile` | request_id, nickname, avatar enum, 8 booleans privacy -> own safe profile | Scoped identity |
| POST `/social/friend` | request_id, target public ID, request/accept/decline/cancel/remove/block/unblock -> status | Bilateral state and target binding |
| POST `/social/read_notice` | request_id, notice_id -> ok | Own inbox |
| POST `/rooms/{slug}/favourite` | request_id, enabled -> enabled | Active membership |
| GET `/rooms/{slug}/chat` | latest <=50 visible messages + before cursor | Active membership |
| POST `/rooms/{slug}/chat/page` | before (opaque message ID) -> previous visible page | Active membership |
| POST `/rooms/{slug}/chat/send` | request_id, text (1–1000) -> opaque message ID | Admitted current member |
| POST `/rooms/{slug}/chat/hide` | request_id, message_id, reason -> ok | Author or moderator with reason |
| POST `/rooms/{slug}/chat/cleanup` | empty object -> removed count | Moderator/room owner |
| GET `/rooms/{slug}/recipients` | Current members other than self, public profiles, consent-allowed channels | Active membership, no contact disclosure |
| POST `/rooms/{slug}/ping` | request_id, 1–10 public recipient IDs, internal/email/sms, text -> queued/disabled | Admitted sender, all targets current members, friendship/block/opt-in, durable rate limit |
| POST `/rooms/{slug}/ticket` | origin -> ticket, protocol_version (BFF adds ws_url) | Active member and explicit single-worker/origin policy |
| POST `/rooms/{slug}/location/propose` | request_id, lounge/table, visit/watch/play, 1–9 recipient public IDs -> proposal id | Admitted organizer/owner |
| POST `/rooms/{slug}/location/answer` | request_id, proposal_id, accept -> status | Admitted exact recipient |
| POST `/rooms/{slug}/location/cancel` | request_id, proposal_id -> ok | Admitted issuer |
| POST `/rooms/{slug}/location/move` | request_id, lounge/table -> ok | Admitted member, no active game yet |
| WS `/realtime` | auth ticket then ping only; viewer-specific snapshot / pong / machine error | Exact origin, fresh verified identity, room admission, periodic reauth |

Additional machine errors: WAIT_CAPACITY, OTHER_MEETING, TAB_LIMIT, REALTIME_BUSY, REALTIME_DISABLED, RETRY_REALTIME, TICKET_INVALID, REALTIME_REVOKED, JOIN_MEETING_REQUIRED, PROFILE_NOT_FOUND, FRIEND_STATE, FRIEND_LIMIT, NOTIFICATION_CONSENT, INBOX_LIMIT, CHAT_LIMIT, CURSOR_EXPIRED, MESSAGE_NOT_FOUND, PROPOSAL_INVALID/PROPOSAL_LIMIT. No raw request, credential, private UID or provider exception returned. See REALTIME_AND_MEDIA for full envelope and recovery. No production activation.

## SP04 decor endpoints (under `/api/sameplace`)

| Method / path | Body / result | Permission |
|---|---|---|
| GET `/rooms/{slug}/decor` | private scene/music projection, catalogue and caller's own template library | Active member |
| POST `/rooms/{slug}/decor/publish` | request_id, location, revision, room_version, scene -> fresh projection | Owner/designer |
| POST `/rooms/{slug}/decor/save_template` | request_id, name, scene, optional template_id, revision -> fresh projection | Owner/designer |
| POST `/rooms/{slug}/decor/delete_template` | request_id, template_id, revision -> fresh projection | Owner/designer and own library |
| POST `/rooms/{slug}/decor/music` | request_id, scope, revision, action, optional source_id / position_ms -> fresh projection | Owner/DJ |

All operations follow existing private response, request size, identity, rate and quota rules. Room revision notification fences successful scene/music commands. Command receipts are reused; duplicate command cannot repeat a durable mutation. Errors SCENE_CONFLICT, MUSIC_CONFLICT, SOURCE_UNAVAILABLE, INVALID_SEEK, TEMPLATE_LIMIT. No raw arbitrary URL permitted. Scene registry IDs and machine errors are language independent.

## SP05 media extension (existing WebSocket)

No new HTTP operations, BFF allowlist or browser credentials. Existing `/api/sameplace/realtime` auth remains mandatory. Media state and addressed signaling are feature-gated, with strict payload bounds. `media.join`, `media.leave`, `media.tracks`, `media.signal`, `media.mode`, `media.mute` commands; `media.state`, `media.signal`, `media.error`, `media.disabled` server frames. Current room/channel/pair and active connection checked on each signal. Owner/organizer/moderator mode and Owner/moderator mute use fresh verified room permissions; no remote unmute. Stable MEDIA_* codes, never echo SDP/ICE/credentials in error. See REALTIME_AND_MEDIA for detailed protocol. No persistence or video proxy.

## SP05.5 scene presentation extension

Existing `Scene` v1 accepts `layout` (`table`, `windows`, `polaroid`), `ambience` (`original`, `cafe`, `train`, `terrace`), integer `opacity` 0–100 and `background_color` matching six-digit hex. Default table/original/25/#353d40; legacy stored scenes may omit fields. Existing owner/designer publish/template authorization, room version checks and media pairing are unchanged. Personal opacity/color and the FPS overlay are browser-local; no telemetry or new HTTP endpoints. Presence versus absent-member roster retains SP05.4 disclosure rules.

## SP05.4 presentation

GET `/rooms/{slug}/people_profiles` returns authorized room-scoped display names, public IDs and approved account photo URLs. Active members see themselves and currently present active members; owner/moderator additionally see membership records with UID for management only. No email or non-room users. The endpoint is authenticated, rate limited and rechecks room membership after bounded targeted grant and account reads. `/social/catalogue` adds `architects`, derived from active designer roles or the owner when no designer is assigned. Existing presence policy is unchanged.

## SP05.3 invitation recovery

`GET /social/invitations` adds the room `slug` only to a valid recipient-bound pending invitation. The receiver may accept from the catalogue or a denied room route via the unchanged `POST /social/invite_answer`; no room access is granted by discovery or by reading the inbox. `POST /social/contact_rooms` reports `pending` for a valid outstanding direct invitation, distinct from active membership. `POST /rooms/{slug}/invite_friend` returns `sent: false` for an already active member (new request only); a repeated original command retains its receipt semantics. No new endpoint, membership bypass or public room enumeration.

## SP05.6 compatible extensions

Existing room create/update/design commands accept five new `interior` IDs: `window_house`, `memory_wall`, `art_gallery`, `bar_counter`, `matrix`. Existing scene publish/template commands accept `gallery`, `bar`, `matrix` layouts and optional strict boolean `show_surface`, `show_stereo` (default true for legacy scenes). No new endpoints or permissions.

## SP05.7 calendar and skills

- GET `/calendar/events`: caller's eligible event projections only. POST `/calendar/create`: request_id, title, description, starts_at_ms, ends_at_ms, optional room_slug, recipient public IDs. POST `/calendar/answer`: request_id, event_id, accepted/maybe/declined. POST `/calendar/cancel`: request_id, event_id (organizer only). Event attendance never authorizes room access.
- GET/POST `/social/skills`: own skill map (POST includes request_id); accepted game IDs preferans/domino/chess/checkers/backgammon/poker, levels learn/amateur/professional. Mutual accepted friend cards expose skills; others do not.
- New room and layout IDs: cars, umbrellas, gaming_club. Existing IDs remain accepted; creation catalogue excludes card_club and older templates. Owner exempt from personal three-room quota only; global limits unchanged.
- Background processing does not change WebRTC protocol or server APIs.

## SP06 planned activity operations

The existing `/api/sameplace` mount and scoped BFF remain authoritative; canonical older `/v1` examples were illustrative. See [SDK §6](ACTIVITY_SDK.md#6-api-realtime-and-frontend-seam) for candidate explicit operations, current BFF body bound, auth, typed errors, idempotency, revision and generation. Use the existing room WS transport with compatible typed revision/authorized projections; no separate socket per game, no raw-state broadcast. A1 must finalize exact DTO/paths, negotiate versions and add tests before code; old endpoints and exact allowlist remain intact. Next-game intent, seat readiness, result and post-game actions are separate from membership/location; no API added by the documentation commit. [State compatibility](STATE_COMPATIBILITY.md) and [acceptance](SP06_ACCEPTANCE_MATRIX.md) govern recovery and privacy.

## SP06 A1 wire types

Strict DTOs are implemented in `contracts/activity_runtime.py` with generated TS structural types; see [SDK](ACTIVITY_SDK.md), A1 seam. No HTTP/WS routes added. Continue with existing `/api/sameplace` mount and scoped BFF exact allowlist. A2/A3 finalize service operations and error mapping; A4 add only explicit authorized route/method pairs and bounded response parsing. Keep `RoomError` conventions and auth-first activity receipts, not raw engine state. Registry error codes are internal until mapped to stable safe route errors. Existing endpoints unchanged.

## SP06 partial lifecycle continuation (2026-11-29)

`activities/api.py` defines a not-yet-mounted injected adapter with exact POST operations `rooms/{slug}/activity/{create,intent,command,view,list}`. Strict request bodies and synthetic current-presence verification; safe receipts/projections rechecked after commit. No changes to existing BFF allowlist, routes or WS. Do not advertise these operations as available until composition and authorization are verified.

## Final candidate: conditional activity transport additions

In the existing gated `/rooms/{slug}/activity/` POST namespace, `result` and `presentations` accept `connection_id, activity_id`. `template_list` accepts `connection_id`; `template_create` and `template_revise` accept `connection_id, command` with strict validated rule draft, request id and expected revision on edit; `template_read` accepts `connection_id, template_id, revision`. Templates belong to the requesting organizer, not a public room catalogue. `lobby/configure` is the `lobby` POST action with `configuration` (module, config, player_count, spectator_mode, game_master), with legacy roster input retained. `intent` adds replacement proposal/accept/decline with target and seat on proposal, and optional separate master on roster. Summary includes role-specific vote/review/transfer flags and bounded config. All use existing BFF allowlist, authenticated actor, verified live connection and server grants. No new socket. Status/result/history/projection use fresh checks; errors remain bounded generic codes. Production registration is still disabled by empty registry.

### Realtime match snapshots and reconnects

For a viewer joined to an active realtime match, `room.snapshot.activity_runtime.live_views`
is `false`: the existing room socket carries `activity.realtime.snapshot` instead of
`activity.update`. Missing turn-based projections must not trigger a room reconnect.
Other spaces and the lounge retain their normal behaviour. The flag returns to
`true` when the scheduler releases the match.

After losing the last socket, a returning player who still belongs to the pinned
match receives `people[].location = "table"` in the first room snapshot. Chat
and media keep using the joined space ID. Reattaching the controller still requires
fresh authorisation. An explicit departure is never undone on reconnect.

## SP07.1 — Catalogue endpoints

Authenticated `GET /sameplace/activities/catalogue`; platform Owner-only `POST /sameplace/admin/activity_catalogue` (request ID, catalogue revision, activity ID, three policy fields) and `POST /sameplace/admin/activity_licence` (request ID, exactly one room slug or owner UID, activity ID, granted boolean). Room create/update accept optional `activities` with `inherit_global`, `included`, `excluded`; missing field preserves legacy behavior. Existing `/rooms/{slug}/activity/lobby` adds `invite` (configuration, recipients, isolate), `cancel`, `watch_active`, and intent `watch`. Current meeting and expected lobby revision required. `status` includes room catalogue, scoped lobby and eligible skill summaries. Existing socket exposes only a recipient-specific pending invitation ID; never skill or configuration broadcast. Production direct session create and roster reconfiguration routes are rejected to preserve targeted consent. Exact BFF allowlist updated; no direct browser Firestore writes.

For all installed games, room `status` derives `enabled` from explicit inclusion
or `global` with `inherit_global` (default true), subject to explicit exclusion.
`room_opt_in` requires explicit inclusion. `entitled` is true for `free`, or
for `paid` with a room licence or a licence held by the current room owner.
New starts require `published`, an implemented game, selection and entitlement.
The platform catalogue alone has no room context (`enabled: null`).
Stored policies take effect without rewriting rooms or granting licences.

## SH02 — personal groups

`GET social/catalogue` includes optional `room_groups: {revision,groups:[{id,name,room_ids}]}` and authorized `place_name`. `POST social/room_groups` accepts `request_id`, `revision`, `action` and exact action arguments: create(name), rename(group_id,name), delete(group_id), add/remove(group_id,room_id), move(group_id,direction). Returns current projected group snapshot. Scope is the authenticated actor, no caller UID. 409 stale revision or name/limit conflict; 404 unavailable group/room. Exact replays use existing durable receipt, returning current authorized projection. No GET per group. See SOCIAL_HUB_SH02.

## Private platform appearance (Modern Spatial Glass)

`GET /social/me` includes `appearance: {scheme, mode, reduced_effects, revision}`. Missing stored data defaults to blue/system/false/revision 0. The field is not included in public directory or room presence projections.

`POST /social/appearance` accepts strict JSON `{account_uid, scheme, mode, reduced_effects, revision}`. `scheme`: green/blue/turquoise/lime; `mode`: system/light/dark; boolean reduced_effects; nonnegative integer expected revision. It uses the existing authenticated social permission scope. `account_uid` must match the authenticated actor (a consistency fence, not an authorization credential). Response `{appearance, conflict}`. A stale revision returns the current record with conflict true and no write. Identical confirmed choices are no-ops. No new polling or hub broadcast. Standard authorization, validation, quota and same-origin proxy rules still apply.

## Platform Experience — additive catalogue presentation fields

`POST /admin/activity_catalogue` accepts optional `description_text` (strict string, trimmed, 1–500 characters, or null) in addition to the existing `request_id`, `revision`, `activity` and `policy`. Only the platform Owner may change it; stale catalogue revisions return the existing 409. Omitting the field preserves stored copy and historical policy-only receipt fingerprints. Explicit null removes the override. `GET /activities/catalogue` and existing catalogue item projections return optional `description_text`; clients fall back to `description_key` when absent/null. The text is rendered as text, not HTML, and is visible to authorized catalogue readers. The existing catalogue document contains the bounded descriptions map; no extra read or collection. Older backend policy writes can drop this map; rollback must preserve it or suspend those writes.

`POST /rooms/{slug}/decor/publish` retains its existing request/response, permissions and conflict checks. Successful lounge publication additionally stores a compact `catalogue_cover: {asset, revision}` reference in the already-authorized room document, atomically with the scene. `GET /rooms/{slug}` and `GET /social/catalogue` optionally return it for active members of active rooms. `asset` is a registered built-in interior ID; `revision` is a positive safe integer referring to the published lounge scene. The projection rejects unregistered/corrupt references and strips unknown keys. It does not contain user media or full scene state. No new endpoint, client cache or additional document read. One additional room document write per successful lounge publish; existing records are not automatically backfilled. Other publication locations and command replay do not modify the reference. Room version and activity lifecycle are unchanged. Use a static fallback when absent.

### Catalogue cover snapshot (PR #400, Candidate 3)

The existing optional `catalogue_cover` reference can additionally include `preview` with `schema_version: 1`, registered `lighting`, `surface`, `skin`, `ambience`, boolean `themed`, `show_surface`, `show_stereo`, bounded `opacity` and six-digit `background_color`, and at most 16 ordered objects with registered `asset_id`, bounded integer `x`, `y`, `scale`, `rotation`, `z`. No object IDs, text, URL, media or private local-backdrop data. This is a catalogue-only geometry projection, not a change to the scene write DTO or gameplay. It is stored atomically on normal lounge publication in the existing room document and projected only to an active member of an active room. Legacy references remain valid; malformed optional snapshots are omitted, and absent references use template fallback. Layered room presenters keep their precomposed static artwork references. No new endpoint, storage collection, additional recurring read, or additional write beyond Candidate 2. No migration on deploy. If rolled back, old readers omit the optional preview and a subsequent old-version lounge publication can replace it with a v1 reference; republish after recovery.

## PR 3 — additive social profile preferences

`POST /social/profile` optionally accepts `salutation` (`unset`, `pan`, `pani`) and `directory_visibility` (`listed`, `hidden`). Absent/null preserves prior values; `unset` explicitly clears the address form. Existing request fingerprints remain valid, including legacy receipts without questionnaire. `GET /social/me` returns the effective values privately. Authorized directory cards carry `salutation` only if explicitly set; never infer gender or age from other fields. Directory visibility is distinct from the legacy opt-in index, and is not projected on other users' cards. Hidden profiles are absent from stranger search and new friendship requests fail with `PROFILE_NOT_FOUND`; existing accepted contacts and pending bilateral requests retain their normal rights. No new routes, reads, recurring requests or room ACL changes.

## PR 3 — room-create invitation exclusions

`POST /rooms` accepts optional `invite_excluded_targets` (max 40 public IDs in the same format as `invite_targets`, default empty). Explicit selected and excluded IDs cannot overlap. Exclusions subtract from resolved groups before consent and inbox checks; stale excluded IDs are harmless. Omitted/empty exclusions keep the previous fingerprint, including legacy create receipts. API defaults are unchanged. The UI opts into `invite_groups:["all"]` for new rooms, allows circle and individual changes, and sends exclusions only when needed. The group expansion uses current reciprocal accepted contacts, project eligibility, blocks and invitation consent. Full inboxes skip implicit group recipients; an explicitly selected recipient retains the existing error. No membership is granted until the existing recipient-bound acceptance. No new endpoint or recurring read. Nonempty exclusions require the new backend; rollback the frontend or avoid exclusions until compatibility is restored.

## PR 3 — organizer unfinished-game directory

`POST /activity/unfinished` accepts `{offset: 0..100}` (default zero). The existing authenticated Activity router, spaces feature gate, no-store and body bounds remain in force. This is an account-scoped **read**, not an activity command: no `connection_id`, slug, actor ID or arbitrary query is accepted. Each response contains `{groups: [{room_id, slug, name, games: [{space_id, activity_id, module_id, phase}]}], next_offset}`. `activity_id: null` means a durable unbound preparation, not a guarantee that it is empty. Only the current organizer's admitted and entitled nonterminal games are returned, grouped by active room. Max four root room entries per page, max 10 indexed unfinished sessions and 12 child rooms per root. Empty pages can have a next offset. Refresh after membership changes. No engine state, private roster, historical results or mutations. The `social/catalogue` room projection adds optional `can_organize` for the navigation affordance; this is not authority for any mutation. Live entry, resume, early discard and close continue through the existing revisioned, scoped room Activity endpoints. No bulk deletion endpoint or storage migration.

### Organizer-targeted entry and bounded draft retirement (PR #401 Candidate 4)

Existing `POST /rooms/{slug}/activity/space`: `join` optionally accepts `target_binding` (exact opaque activity ID or `unbound`), only with `existing_only: true` and current lounge `transition`. The server validates the current organizer/owner, expected binding, eligible phase and ordinary admission. Lost ephemeral preparations cannot be reconstructed by this flow. A fragment link only selects a target; explicit user confirmation and current socket membership are required.

`retire_drafts` accepts `connection_id`, `transition` (current lounge membership) and `draft_ids` (1–12 distinct opaque IDs). No other action fields. Requires an authorized organizer, no live activity locations, and the existing runtime epoch and mutation reservation. Every selected descriptor must remain unbound, owned and authorized. Transaction is all-or-nothing and modifies only the child descriptor map; saved games and game results are never deleted. Successful response `{retired: [ids...]}`; same-request replay returns `{transition_replayed: true}`. A lost acknowledgement requires a fresh directory read. `activity/status` may include `can_retire_draft: true` on eligible directory rows; it is a UI hint only. No new endpoint, offline action, background job or public access.

## Phase 4 — built-in room template retirement

The existing room create/update/design and decor publish/save-template commands reject a newly selected retired interior or layout with HTTP 409 `TEMPLATE_RETIRED`. Existing unchanged retired selections, historical read models, previous command receipts, archived room restoration and authorized existing library edits/deletion remain supported. Read-only registry and all stored DTO types remain unchanged. No new endpoint or automatic cleanup. See [LEGACY_CLEANUP_CHECKPOINT.md](LEGACY_CLEANUP_CHECKPOINT.md).
