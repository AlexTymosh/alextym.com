# SamePlace — Modern Spatial Glass

Owner-approved platform visual contract, 2026-12-09. This is the current platform direction. It supersedes conflicting visual guidance in Modern Nostalgia, SP07, and Social Hub SH01–SH03; historical documents and legacy scene behavior remain valid within their own scope. Read DESIGN_FOUNDATION_CHECKPOINT.md for implementation status and acceptance blockers.

## Scope and boundaries

- Platform Shell: authorized catalogue and its pages, common header, rail, platform controls, popovers and inspector.
- Shared UI: use scoped CSS Modules and semantic `--hub-*` tokens. Reuse the existing RoomIcon and native accessible controls; do not introduce another framework or new font/network dependencies. Component-specific positioning is allowed. New platform colors belong to the canonical token declarations, not page components.
- Friends notebook: the physical notebook is an approved visual exception. Its controls should use the common platform system, without flattening the notebook.
- Scene Presentation: artwork, anchors, video geometry, lighting and effects remain scene-owned. No platform tint, palette or blur may change room artwork automatically. Legacy warm/cool/dark/neutral remain available in the existing room context and keep the old storage key.
- Protected Game Presentation: existing Domino and Preferans (including legacy standalone Preferans) must retain the current main appearance, including inherited variables, game menus, avatars, scaling, animations and layout. Do not apply catalogue theme to room routes. Visual comparisons are required; a source-code scope test alone is insufficient.
- Other projects and host application are outside scope.

## Visual grammar

Use system sans or existing host fonts. Capsule buttons, 12 px control corners where a pill is unsuitable, 18 px cards, 22 px overlays, 4/8/12/16/24/32 px spacing. Use subtle outlines, soft two-layer shadows, radial highlights, controlled glow and selective frosted glass (14 px blur with nearly opaque surface). Avoid neon, busy backgrounds, decorative blur in repeated cards/lists or expensive animation. These are initial implementation values, subject to browser acceptance. Keep visual hierarchy and semantics, not only color. Focus must be visible and non-color status cues present. Icon-only controls require accessible labels; native tooltips are a basic fallback, not a substitute for accessible names.

The private reference supplied by Owner is a warm game scene. Only its material, depth, contour and light principles are adopted for the platform. Do not commit the reference image, private faces, names or room artwork from that reference. Do not copy its wood, paper or amber palette across every platform page.

## Theme and profile

Four schemes: green, blue, turquoise, lime; three modes: light, dark, system. Green brand reference #64ae72 is distinct from contrast-safe action green #287946. Blue replaces violet. Keep base color, action foreground, selected surface, focus and brand accent separate. Verify WCAG AA at actual rendered combinations; avoid white text on light accent colors. The default is blue/system. The system mode follows OS media queries. A reduced-effects preference removes decorative blur, glow, layered shadows and new decorative transitions; respect prefers-reduced-motion independently. Do not disable functional game animation.

The existing authenticated `social/me` response carries private appearance and monotone revision. Write only through `POST social/appearance`, using the authenticated account and expected revision. No background read or cross-user broadcast. The server is authoritative; stale writes return current state without overwriting it. The browser cache is scoped by account. The legacy browser-wide catalogue setting is explicitly importable (social→blue, vor→green); it is not assigned to an account without user action. The legacy room palette is never migrated into platform settings. Other devices receive the latest setting on their next existing account read; no live cross-device push is introduced.

## Navigation and permissions

Retain original handlers for session, logout, fullscreen, zoom, invitations and guarded room leave. The shared header has left brand, central context and right account zones. Hide recent, accessible and shared-place shortcuts without removing the underlying data/functions. Platform administration lives at the rail footer for authorized platform owners; retain existing active-room header behavior. Server authorization remains authoritative. Do not show unfinished games until the lifecycle-backed feature exists in PR 3.

## Acceptance and future work

Support 320/390/768/1024/1366/1920 px, 80–140% scale, keyboard, touch, OS mode and all four schemes. Use deterministic UI fixtures; run actual authenticated UI tests separately. The owner-only component gallery uses synthetic samples. Document permission checks and error/empty/loading/retry states; migrate page consumers with PR 2/3 instead of introducing duplicate components.

PR 2: admin, calendar, catalogue, realistic room previews and Room Studio. Games catalogue uses Isometric Diorama, white presentation surface or transparent asset, consistent perspective/light, Domino tiles, Preferans cards, and an architectural miniature recognizable as the Zaporizhzhia DniproHES dam. No game scene changes. PR 3: social/profile, invitations, unfinished games and ordinary room avatar presentation. PR 4: hide retired templates first; dependency dry-run and separately approved cleanup. Never delete production data automatically.

Guard: no new global selectors, no new platform theme in protected renderers, no raw palette literals in new shared primitives. Explicit exceptions for historical CSS and scene materials must be reviewed. Expand the guard during each migration; it is not a proof of visual isolation. New/changed visual screenshots require approval; never accept a changed protected-game baseline solely to make tests green.

## Candidate 2 — shared controls and visual isolation

The platform library now supplies native input/select/textarea and checkbox wrappers, a labelled field, status and avatar primitives, page layout/header, a scrollable semantic table, keyboard-operable tabs, and a platform-only modal/drawer adapter over the existing RoomDialog. The icon button uses its accessible name and native tooltip. Platform primitives are used in the owner gallery; migrating existing consumers is still part of PR 2/3. Native browser form and dialog semantics remain authoritative. The gallery holds independent interaction state for each of the twelve samples.

The CSS ownership inventory is `tests/design-css-inventory.json`; legacy mixed files are not globally recolored. New shared/platform files must be classified; module-owned activity/template CSS is independently allowed. The inventory is a path-level map, not a claim that every selector or inline style is fully migrated. Preserve game chrome and both game presentations; changes to the common palette menu apply only with its explicit platform marker.

Run `node portfolio/sameplace/tests/design-browser-check.mjs` after installing host Playwright Chromium. It exercises open platform palette geometry, primitive precedence over historical CSS, reduced motion/effects, and protected shell scope using synthetic DOM and production CSS. For this design PR also set `SAMEPLACE_DESIGN_BASE` to the current reviewed main Git SHA before running: it compares protected synthetic shell screenshots with that baseline using identical game CSS. This is not a real game renderer screenshot, authenticated browser test or full gameplay acceptance. Keep the independent actual Domino surface test and manually compare controlled real Domino and Preferans screenshots before merge. Never update a protected visual baseline merely to make a test pass.

## Phase 2 — Platform Experience candidate 1

The authenticated platform library now uses a single native entry link per room card, stretched over the image, name and body. Separate favourite/menu/inspector controls retain their existing authorization and request semantics. The default catalogue heading and duplicate motto are removed; non-default filters retain meaningful headings. Do not turn the card into an imperative click-only div or enable route prefetch.

The admin page separates creator access, limits, activity policy and licensing. The catalogue table is searchable and filterable; the policy editor is a native drawer. Keep the existing revision-fenced server operation and the existing administrative capability boundary. The platform-only admin component does not replace room activity settings. The old export remains for compatibility pending consumer audit.

Calendar presentation adds month, week and 30-day agenda views, local civil-day intervals, named events and event detail/creation drawers. Continue using the same authorized account/calendar snapshots, room visibility checks and RSVP/cancellation endpoints. A day interval is half-open and may be 23 or 25 hours; do not hardcode 24 hours across DST.

Room Studio has four guided steps and a quick mode using the same mounted form values. Keep creation validation, access policy, invitation defaults and backend payload unchanged; the invitation-default change belongs to PR 3. Existing room management is not migrated to the new wizard. Only the selected workshop template is rendered live; its room list uses lazy static covers.

Three original local SVG game catalogue miniatures share a projection, white presentation surface and material family. Oligarch's stylized dam references the historic DniproHES architecture (visual inspiration: https://uhe.gov.ua/media_tsentr/zmi_pro_nas/slovo-dniproges-na-porozi-novogo-zhittya); it is an original illustration, not an engineering model or a copied photograph. No chess card on this page; the underlying registry, room options and activity protocols remain unchanged. Owner approval of the artwork and owner-configurable game descriptions remain open. Never commit personal descriptions or names directly into code.

The offline cover generator (`tools/generate-platform-covers.mjs`) reads explicit committed static layer assets at a reviewed Git ref. It generates two 640x360 WebP template covers, never opens a live room or uses private media, local backdrops, user-supplied photo layers, or network calls. The ordinary catalogue continues using one static image per room and the existing summary response. Other template covers and individual, permission-aware room preview publishing remain open; do not simulate a personalized preview using a room's name or another person's photo. No production data migration or deletion is introduced.

See PLATFORM_EXPERIENCE_CHECKPOINT.md for acceptance and remaining scope.

## PR 2 — catalogue text and room cover cache

The platform Owner may edit a registered activity's catalogue description through the existing revisioned policy command. The registry's localized default remains authoritative when no override exists; override is plain text, not HTML, and is visible to authorized catalogue viewers. Do not commit personal names or private notes to the repository. Editing catalogue copy does not change execution policy, room selection or game rules.

A successful lounge publication atomically caches a trusted built-in artwork reference (asset ID and scene revision) in the room record. Use it only in authorized catalogue cards, inspector and workshop. The template default is the fallback for unpublished or pre-upgrade records. No private photos, videos, arbitrary URLs, full scene payloads or renderers are introduced to catalogue reads. This is a static representative cover, not a complete custom room screenshot. Exact individualized thumbnails require a separately reviewed publication-safe rendering path. See the current platform experience checkpoint for rollout and acceptance limits.

### Platform Experience: static individual cover snapshot

Catalogue thumbnails for procedural scenes are assembled as inert SVG images from an offline atlas of the existing reviewed drawing functions and bounded published geometry. Reuse the existing layered WebP images for the two photographic-style templates. Do not load a live room, participant, microphone, camera, network subscription or private local backdrop for a catalogue card. The safe snapshot is cached with the published lounge and projected only through existing membership-checked responses. No recurring Firestore reads, no user image uploads, no production backfill. Do not mistake procedural artwork or a neutral layered cover for an exact photograph of an occupied room. Additional realistic template art requires review of its actual source. Keep scene/game code isolated from catalogue presentation.

Capacity-aware layered covers use current authorized room capacity to select one of fourteen statically generated 640x360 WebP images. Generation reuses the existing layered geometry, excludes user photographs and live media, and does not change room/game renderers or storage. The fallback remains available for invalid/unknown capacity. See PLATFORM_EXPERIENCE_ACCEPTANCE.md for final authenticated and performance gates. Source art not present in Git is not manufactured or represented as an accurate room screenshot.

## PR 3 — social profile and directory

Retain the physical notebook exception. Open the existing authorized participant directory by default, retain the contacts-only view and notebook tabs. Remove the redundant availability sentence from unrelated users' cards. Add an optional Pan/Pani/Unset form of address and explicit roster visibility to the existing SamePlace profile; use native selection and checkbox controls, preserve legacy discovery and privacy settings. The account-selected form of address is not a gender classification. See SOCIAL_ROOM_MANAGEMENT_CHECKPOINT.md for current implementation limits and acceptance.

Room Studio defaults to all accepted contacts and shows an editable checkbox selection and final selected-candidate count. Shared authorized account data is reused; the user can retry or explicitly choose no invitations if unavailable. Group invitations respect current server-side consent and may skip ineligible or full-inbox contacts. Do not convert group selection into implicit direct grants. Ordinary static avatar fallback uses a softly blurred fill and contained stationary portrait, with initials on image failure. Do not apply these rules to layered scene-specific presentations, protected game avatars or live video.

The unfinished-game page uses the platform layout and grouped room panels with a native room link. It is visible in the rail only when the authorized catalogue indicates at least one active organizer-capable room. Page navigation explicitly fetches bounded metadata; do not add badge polling or a global historical scan. The in-room location picker groups unfinished games in a collapsed native details section, using existing scoped admission. Do not extend the platform design into protected game surfaces. All destructive lifecycle actions remain within the existing authenticated game/room controls; no direct offline discard or batch execution is implied by this directory.

Candidate 4 supersedes the directory-only entry rule above: each game has a fragment-bound link and an explicit, freshly authorized lounge admission. Unbound drafts can be retired individually or as an explicit bounded batch only in an active empty-of-activity root meeting, through the same Room SDK mutation gate and transactional ownership/binding checks. Never batch discard started games from the account page. See the checkpoint for the exact acceptance boundary.

## Retired built-in templates

Use the [Phase 4 retirement and inventory contract](LEGACY_CLEANUP_CHECKPOINT.md). The six retired IDs and their layout aliases remain readable for existing records but cannot be newly selected. Do not remove compatibility renderers, assets, histories or stored data before the separate dependency and cleanup approval. `memory_wall_v11` is active.
