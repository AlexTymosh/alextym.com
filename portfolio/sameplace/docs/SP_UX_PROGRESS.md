# SP-UX — Room Experience & Domino Realism

## 0A. Resume ledger (UX01-A-R01)

- Updated 2026-12-15. Draft [PR #425](https://github.com/AlexTymosh/alextym.com/pull/425), branch `fix/sameplace-music-handoff`; last verified remote HEAD `1f8e5284fa07b12f4bc34d4ee1be4051ea197a82`, base main `180b6862d5747e9ce9fd750bb8e4e196a1bfb6d1`. PR open, draft, mergeable; only this document changed. UX00 installed/committed/pushed by Owner. PR CI [49453671577](https://github.com/AlexTymosh/alextym.com/actions/runs/49453671577) in progress at observation, not a pass.
- UX01-A candidate adds `backend/src/sameplace/decor/music_handoff.py` and `tests/test_music_handoff_policy.py` (paths relative to `portfolio/sameplace/`). A pure decision matrix covers approved cases; no production caller, no runtime behavior change, no new DB/schema/API/transport/storage, no remote writes. Unresolved cases have no runtime decision. This checkpoint does not implement audible handoff yet.
- Local isolated test: `PYTHONPATH=portfolio/sameplace/backend/src python -m pytest -q portfolio/sameplace/tests/test_music_handoff_policy.py` — 24 passed; `python -m compileall -q` on both new Python files passed. Ruff unavailable in build container; Owner must run locked Ruff and actual repository pytest. `backend/pyproject.toml` pytest testpaths already includes `../portfolio/sameplace/tests`; Taskfile backend pytest runs discovery, no CI change needed for this file. Candidate CI/real Hub/WebRTC/hosted gates pending.
- Current issues: explicit owner loss currently advances the shared queue before reserve radio; destination initialization vs explicit stop must not be inferred from revision alone; player remounts on membership change; capture of a personal source must precede revocation but publishing must use fresh target authorization. No changes yet to any of these runtime paths.
- Next checkpoint: UX01-B1, server radio inheritance on authorized same-meeting public transitions. Then UX01-B2 personal handoff, UX01-C client continuity, UX01-D integration. Re-read current main, Draft PR, CI and exact source paths before integration. Do not merge #425 while these gates are open. Pause and empty-location retention decisions remain Owner questions (see below).

### UX01-A implementation audit

At audited HEAD:

| Path (relative to SamePlace) | Finding and integration constraint |
|---|---|
| `backend/src/sameplace/social/hub.py:107–130` | `sync_local_chat` computes current location from authorized roster, rotates membership, syncs radio, then invokes music lifecycle; `_touch` notifies and updates media observer. Capture pre-move facts before invalidation, use verified committed transitions; generic sync can also be called during cleanup/snapshot and is not by itself proof of a voluntary move. |
| `backend/src/sameplace/social/transition.py` and `activities/space_runtime.py:864–868` | Transition proof/receipt guard prevents stale/replayed moves. Activity `_touch` precedes `commit_transition`; audit ordering before inserting hooks. Do not trust client-provided source or destination claims. |
| `backend/src/sameplace/social/local_chat.py` | `gossip` and legacy `table` channels removed when empty; lounge and stable child channels retained subject to existing max-eight bound. `LocationRadio.sync` drops channels absent from local chat. Do not create an independent indefinite store. |
| `backend/src/sameplace/decor/location_radio.py` | `initial_live_seed` can start preferred default; `current` forces new non-lounge/table channels to stopped. Mere `revision` is not proof of explicit user choice. |
| `backend/src/sameplace/decor/music_radio_bridge.py` | `bind` lazily creates/binds a legacy channel, resets transient playback and receipts, increments revision. It cannot be bypassed by handoff. Preserve one playback authority and distinguish seed/explicit stop, including a bind before handoff. |
| `backend/src/sameplace/decor/music_lifecycle.py:229–365` | Revokes exact old consent/catalogue and selected source; `sync` also sweeps stale endpoints. Existing controller cap: 32 per meeting, 256 total; retain limits, no DB under lock. |
| `backend/src/sameplace/decor/music_playback.py:176–204,773–829` | `_fallback` may call `_queue_advance`; approved voluntary departure must use reserve radio specifically, not change unrelated failure/end/reconnect behavior. `restore` only handles recovering source under its original location controller, cannot be reused as cross-location grant. Existing prepare and recovery windows are both 30 s. |
| `frontend/src/decor/RoomRadio.ru.tsx:25–99` | `SharedPlayback` keyed by `shared.key` (location/membership); old scope suppressed; M14 auto-joins music-only on new membership. Account-keyed library remains mounted. |
| `frontend/src/music/publication-runtime.ts:18–121` | Target changes clear known publication state; reads fresh local consent and publishes new catalogue. Destination handoff must wait for new generation/validated track, never reuse predecessor scope or transfer old publication proof. |

Integration approach: under existing authorized transition boundary capture only bounded source selection/position before revocation. Apply seed only once for a proven first entrant into a public, empty, unconfigured destination; existing destination choice wins, including Stop. Old publisher route is invalidated before fresh destination publication/attach. Personal preparation intent must be tied to target membership/revision and canceled by a newer command, revoke, leave or deadline. It is not a continuation authorization. No global broadcast; no cross-meeting or gossip inheritance. Actual legacy/shared controller binding, feature flags, concurrent entry and old-client behavior still require integrated tests. Avoid creating a new persistent or wire contract unless required and explicitly reviewed.

Open Owner decisions (no runtime implementation here): (1) paused source: do not auto-start it in a new room, or carry paused selection? (2) empty configured destination: preserve only as long as existing bounded local channel remains, or add new retention policy? Proposed: no new retention layer; existing lifecycle wins. Existing 30 s prepare window can be reused for personal handoff only if no contrary requirement; exact timeout/fallback to validate in B2. Recorded test fixtures and ambiguous multi-move ordering excluded from this candidate; do not infer new behavior.

## 0. Resume ledger (UX00-R01)

- Owner approval: 2026-12-15, SP-UX discussion and questionnaire. Only the scope in this document is authorized.
- Target branch: `fix/sameplace-music-handoff` (UX00 and UX01, first Draft PR). No SP-UX branch or PR was found on GitHub at audit time.
- Audited main: `180b6862d5747e9ce9fd750bb8e4e196a1bfb6d1`; push CI [49429284281](https://github.com/AlexTymosh/alextym.com/actions/runs/49429284281): success. This is BASELINE evidence only.
- Local installation base (HEAD before applying UX00): `180b6862d5747e9ce9fd750bb8e4e196a1bfb6d1`.
- UX00 candidate: requirements and delivery ledger only; no runtime modifications, schema changes, generated assets, Taskfile changes or remote writes.
- Package validation: installer smoke tests in temporary Git repositories (fresh installation, idempotence, advanced base, conflict preservation, wrong branch). Owner checkout validation and candidate CI pending; no runtime tests claimed for UX00.
- Current problems/open gates: music handoff across location boundaries; actual header edge gap needs browser measurement; M14 documentation still lists browser/real queue/hosted re-entry gates open; verify current music branch/CI before editing shared paths. Do not infer production success from baseline CI.
- Next checkpoint: UX01-A, audit transition commit and music lifecycle on latest main; then implement and test the approved handoff. No new product decisions without Owner approval.
- At every checkpoint append/update: actual branch and HEAD/push SHA; base; Draft PR number/status; changed paths and architectural decisions; exact local and CI commands/results/run IDs; issues and remaining gates; next checkpoint. Do not overwrite verified historical evidence. Unknown/pending remains explicit. A commit cannot contain its own SHA; record the preceding verified commit and link the current push in the next ledger update.

Resume instruction: «Продолжи SP-UX. Прочитай portfolio/sameplace/docs/SP_UX_PROGRESS.md, проверь текущую ветку, Draft PR и результаты CI. Продолжай с первого незавершённого checkpoint.»

## 1. Scope and compatibility

This is the Owner-approved SP-UX target, not a claim that the runtime already implements it. Preserve existing Room SDK, Activity SDK, MediaProvider, authorization, membership generations, game persistence, local music library, established radio allowlist and BFF boundaries. No new paid service, polling, durable music storage, cross-meeting media, photo capture, unrelated refactor or rule changes. Any unresolved behavior affecting game rules, privacy or access is a stop-for-approval decision, not an opportunity to guess. Keep old modes and rollback path. Prefer minimal changes and reusable SDK seams. Do not overwrite concurrent work.

Relevant existing contracts: [Room SDK](ROOM_SDK.md), [Activity SDK](ACTIVITY_SDK.md), [Room & Activity Lifecycle](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md), [NAV01](NAV01_UNIFIED_NAVIGATION.md), [music requirements](SP_MUSIC_REQUIREMENTS.ru.md), [music progress](SP_MUSIC_PROGRESS.md), [Domino Amber Glass](activities/domino/DOMINO_GLASS_AMBER.md), [UX acceptance](UX_ACCEPTANCE.md). Update the affected existing normative documents in their implementation checkpoints; explicitly supersede only the conflicting clauses (B10/R12 transition behavior, NAV01 material/zone choices) while retaining strict isolation and consent. UX00 does not rewrite those standards prematurely.

## 2. UX01 — music handoff (P0)

Approved target: one independent shared magnetophone per location; carry a source into an eligible previously unconfigured empty public location inside the SAME meeting. A destination with an established choice (including explicit Stop) wins over the source; subsequent entrants never overwrite it. Do not confuse default/uninitialized state with explicit user commands. Preserve current location choice while it remains authoritative; do not introduce indefinite durable history.

| Source / event | Required result |
|---|---|
| Playing radio; first entrant into eligible unconfigured location | Same station starts, subject to allowlist and browser readiness. Preserve audio node where safe. |
| Playing personal track; first entrant is its current owner | Continue track from captured position only with fresh destination publication consent, verified source/track and authorized new scope. |
| Playing personal track; first entrant is not owner | Destination starts configured reserve radio; old owner/track stay in source. |
| Owner arrives later | Do not automatically interrupt destination radio or other source. |
| Owner voluntarily leaves source while playing own track | Source falls back immediately to reserve radio for remaining participants; if unavailable, stop per existing M07. |
| Destination already has music or explicit silence | Destination wins. No automatic source override. |
| Private Gossip, different parent/meeting, logout or permission revoked | No cross-scope music transfer. Preserve existing fail-closed behavior. |
| Transient socket loss | Existing 30-second recovery/fallback policy remains; explicit leave is not reconnect. |

Implementation A: trace committed transition receipt, location membership, `music_lifecycle.py`, `music_playback.py`, `music_radio_bridge.py`, `RoomRadio` and publication runtime; inspect actual M14 integration and existing tests. B: server-authoritative seed under existing Hub lock, exactly once by transition receipt/revisions, no DB IO in lock. Capture candidate BEFORE old state is revoked; release old authorization before attaching new. No transfer of old membership/publisher token or client-derived authority. Destination source selection and publisher readiness must be fenced by current target membership, revision and generation. Do not overwrite a newer user command or replay stale async completion. New personal publisher requires current endpoint, consent, fresh catalogue/track and readiness; no persistent raw paths or file contents. C: client retain decoder/position only where secure; authorized media graph rotation may produce brief silence, never simultaneous leakage to old location. No claim of gapless WebRTC. Autoplay/mute local, no mic/camera capture. No new polling or Firestore writes.

Unsettled edge cases for UX01-A: exact policy for paused-but-not-stopped source; retention horizon of empty previously configured location under existing lifecycle; personal prepare timeout and reserve source if existing contract does not determine them. Inspect first; ask Owner before changing behavior not specified above.

Acceptance: radio A→B→A, owner-first and guest-first MP3, existing destination source and explicit silence, simultaneous arrivals, denied/late/duplicate/rejected transition, private and other meeting isolation, revoked consent, multiple tabs, fallback and no automatic takeover, reconnect, rematch, stale commands, local mute and no-device join, actual local WebRTC no old-scope leakage. Targeted pytest lifecycle/hub/playback and JS navigation/publication/runtime tests plus focused real multi-client evidence; verify Taskfile CI coverage.

## 3. UX02 — RoomTheme and upper navigation (P1)

Interior palette overrides site palette in themed locations. Unthemed locations retain site palette; user's accessibility/reduced motion/transparency preferences win. RoomTheme is a shared validated presentation contract from trusted scene/module identity, not ad hoc game CSS or arbitrary injected style. Proposed semantic tokens surface/glass/accent/ink/border/glow/danger/blur. Preserve standalone fixtures and platform navigation. Domino Spain-2023 amber glass; others use their approved interior styles; do not invent unrelated interior redesigns. Physical retro magnetophone skins retain materials; surrounding modern panel follows room palette. Ensure readable contrast and solid reduced-transparency fallback.

Audit evidence: `MeetingPanel.tsx` passes `navigationTheme` to shared RoomHeader; `navigation-chrome.module.css` uses `minmax(0,1fr) auto auto` for game header, which shifts context right. DOMINO_GLASS_AMBER explicitly requires centered menu. Fix true center with symmetric slots and responsive compact disclosures before collision; left identity, center game-specific actions (including lounge), right common actions (location/activity/chat/AI/photo placeholder/music/preferences/EXIT). Maintain existing action callbacks, authorization and departure confirmation. Header full room width without horizontal overflow: measure parent padding/scale/fullscreen before fix, not indiscriminate 100vw. Slightly more transparent matte glass than existing 88%; tune visually and preserve readable controls. EXIT modestly lower, door AFTER text, maintain accessible click target. No duplicate toolbar. Acceptance: 360/768/1024/1440/1920 widths, scaled/fullscreen and waiting/recovery paths, contrast, reduced effects, actual center tolerance and no overflow.

## 4. UX03 — panel SDK (P1)

Existing `RoomSidePanel.ru.tsx`, `useRoomPanelGeometry`, `MusicDrawer.ru.tsx` and `navigation-chrome.module.css` are extension seams. Narrow 360 → 396 CSS px (+10%); wide 640 unchanged. Clamp to available width on small screens. Full height from header bottom to visible stage/viewport bottom; flush right; no 8px outer margins or 16px corner rounding. Preserve safe areas and internal scroll. One common panel shell and geometry policy; music settings/content remain independent. PIN beside settings/width/close: one active panel, overlay game without resizing, outside click does not dismiss when pinned, explicit close works, another panel replaces it; critical dialogs remain above. Local preference only if safely account/profile scoped, no new server state; no leak of chat or music across scopes. Test all panel kinds, Escape/close, outside click, switching, resize, fullscreen and no music restart. If persistence semantics beyond current approval are unclear, use session-local pin until agreed.

## 5. UX04 — player polish (P1)

Remove visible «Прямой эфир · перемотка недоступна» and «Воспроизведение» labels; retain accessible disabled seek for live radio. Stable player/timeline dimensions and mounted elements when switching radio ↔ songs; no flicker, no restart due to cosmetic state. Tabs: Радио, star icon only (accessible Избранное), list icon + «Общий», user playlists/owners in established order. No changes to playlist semantics, favorites storage, selection or permissions. Replace music-note icon with recognizable treble clef 𝄞 via shared SVG, including toolbar; remove separate green dot; whole glyph gently pulses/neon when authoritative room music is playing, not dependent on local mute. No rapid flashes; reduced-motion static highlight. Check `WinampPlayer.ru.tsx`, `WinampPlaylist.ru.tsx`, `MusicToolbar.ru.tsx`, `RoomIcon.tsx`, relevant CSS and all skins. Stable bounding rect, radio disabled seek, keyboard/accessibility and tests in CI.

## 6. UX05A — Domino common UX (P1)

- Selected hand tile artwork lift 25% → 12.5%; keep button hit target stable (double-click and drag).
- Remove green playable dot; dim only non-playable tiles when legal placement is known on own turn; not when waiting, stale or dealing. No legality changes.
- Board 100% base = previous 80% size via boardMetrics, preserve zoom/fit/drag geometry. Zoom label width by content (100% and other allowed values). Tiny visual gap between tiles; do not alter logical anchors, branch connections or snap targets. Old artwork material unchanged except agreed common UX.
- Hide hand counts on videoavatars only; keep scores and first-move marker. Neon pulse current turn including opening; separate active counter hourglass flip animation from turn indication. Inspect actual first-move counter path; no rule change without confirmation. Reduced motion static. Do not remount streams.
- Notebook: move Full History/paging controls to top; remove count on miniature and header; center miniature table. Retain score_adjust reason and exact reversal mechanism (`reverses`), hide global reason field, per-entry undo icon opens reason + confirm. No «Компенсировать №…» visible label. Prevent repeated reversal, preserve audit/ACL/archived records; reason is required.
- Rename game settings to «Визуализация» with palette icon, «Фокус» → «Компактные аватары», «Звук» → «Звуки игры», retain animation. «Дубли первые» as accessible switch. Remove «Выбор хода с клавиатуры» toggle only; preserve equivalent accessible keyboard action path. «Восстановить исходные настройки» restores presentation defaults and automatic sorting, not game rules/room state/AV. Review exact reset scope incl. zoom and local preferences before implementation.
- Tests: unchanged domain rules, selection and pointer targets, accessible keyboard, 2/3/4/6 player layout, first turn/counter, notebook compensation/history, reset, no AV regression.

## 7. UX05B — optional new Domino appearance (P1)

Owner explicitly requires ADDITIONAL mode. Keep existing 2D and 2.5D (default remains current 2.5D); propose third label «2,5D Realistic» / «2,5D реалистичный» (provisional UI name). Use same authorized projection, scene layout, hit targets, board metrics, drag and game engine. New artwork variant only: richer bevel, thickness, recessed pips, consistent lighting, subtle patina/contact and cast shadows. No replacement of old mode render path or forced migration. Toggle instantly during game without restarting media, clearing hand/draft, changing board state or requests. Shared UX05A changes apply to all modes. Make reusable renderer/material seam, no new heavy 3D engine. Browser screenshot comparisons old modes vs baseline, new mode performance, no overlap and reduced effects. If new visual regresses, user can select old mode.

## 8. UX06 — GamePrompt and interaction (P1)

Reuse/extend Activity SDK overlay; one presentation contract for actionable prompts, confirmation, hint, notification, announcement. Anchored overlay above hand, not layout-changing scroll rail; do not indiscriminately make prompts blocking modals. Critical dialogs remain accessible; overlay respects safe areas, small viewports, focus, escape semantics and membership/revision. Inventory existing double selection/closure, redeal, draw hints, undo and other contextual messages; retain controls and server-authorized actions. «Добавить ещё дубль» first, remain able to add while valid legal moves exist, moving/reordering tile must not destroy draft; keep limits/validation/confirm. Center «Перетащи сюда костяшки…» on lit target. Acceptance: small screen no unnecessary scrollbars or board resize, correct focus/pointer behavior, stale authority invalidates prompt, multi-double drag, cancellation/recovery.

## 9. UX07 — Tamada (P1)

Rename «ИИ помощник» → «ИИ Тамада», heading «Цифровой Тамада». Approved greeting (orthography corrected, release only when claims verified):

> Привет, я Цифровой Тамада.
>
> Я могу видеть, кто в комнате, кого не хватает, видеть счёт игры, знаю доступные вам занятия и ваш опыт. Если, конечно, вы дали разрешение и заполнили свои анкеты.
>
> Лёха ещё не разъяснил, когда мне вмешиваться, шутить и что делать, и не включил мой голос и визуализацию.
>
> Поэтому, пока Лёха работает над моим обучением на этом портале, можете поболтать со мной просто так.

Move privacy explanation to accessible hover/focus/click of heading. Four separate user settings consents: presence, name, profile, game experience. Do not conflate current meeting-local name consent with durable global permission; no automatic opt-in. Define semantics for anonymous presence, requester vs others, current location and absent roster, profile fields and authorized game statistics before expanding backend; only use permitted minimum context. Revocation immediately prevents future sharing and invalidates affected context/history using existing fences. Never disclose private hands, private gossip, inaccessible activities, or infer missing participants across unauthorized rooms. Existing `assistant/context.py`, `service.py`, activity context adapter and privacy tests are starting points. If not yet supported, do not claim missing capabilities in greeting; agree an interim wording with Owner. No voice or proactive behavior in scope. Acceptance: all consent combinations, revoked/stale consent, no cross-location disclosure, correct game score from authorized projection, bounded context, localization and no additional unnecessary Firestore reads.

## 10. UX08 — goat animation and reusable animation SDK (P2)

Approved: expressive comic cartoon goat, hoof stamping, dust, smooth run along rounded table perimeter in actual player turn order, barrier at returning player's avatar, impact, fall on rump, extended hoof and head lowered («ходи»), annoyed bleat. Text «От топота копыт пыль по полю летит». Total 5–6 seconds; hoof/impact/bleat controlled by game sound preference. No external asset dependency; original sprites/approved assets, size budget. Event based on confirmed server-authorized sequence where all other active players passed without draw/stock and same mover gets next turn; verify actual `pass`/advance/end semantics. Not inferred from private hands. No animation on terminal fish, undo, stale/reconnect replay. Dedupe per activity/round/event, cancel on scope/reset, no game commands or per-frame network traffic. Render non-interactive overlay above board, avoid controls, no layout shift or clock delay, reduced motion fallback and animation-off behavior. Geometry from table and seats, adapt row seating. SDK generic animation event/lifecycle, goat scene module-specific. Tests for all-pass vs partial pass, no stock, next actor, disconnect/re-entry, rapid next move, reduced motion and sound controls. If a new event contract is needed, preserve existing schema compatibility and ask before adding persisted domain data.

## 11. UX09 — final integration and release gates

Actual browser checks (desktop/mobile/fullscreen), six-user targeted audio/game transitions, two independent locations, access/revoke, M14 compatibility, old/new rendering modes, keyboard, overlays and resource deltas. Run relevant focused local tests at each checkpoint; full task ci via GitHub, no claim of hosted success until actual evidence. Ensure new tests are included in existing `Taskfile.yml` CI groups and not silently omitted. Preserve existing unrelated tests and freeze guard. Existing test families include `test_music_lifecycle.py`, `test_music_lifecycle_hub.py`, `test_music_playback.py`, `music-publication-runtime.test.mjs`, `location-navigation.test.mjs`, `navigation-chrome.test.mjs`, `navigation-chrome-browser-check.ru.mjs`, `music-winamp-ui.ru.mjs`, `domino-*`, `test_domino_*`, `test_sp072_assistant_privacy.py`. Browser/real RTP evidence only when relevant; do not run lengthy soak routinely. Record actual CI run URLs and results.

## 12. Delivery checkpoints and branch plan

| Checkpoint | Branch | Status |
|---|---|---|
| UX00 | fix/sameplace-music-handoff | Installed and pushed in #425; CI in progress at UX01-A observation |
| UX01-A | fix/sameplace-music-handoff | Audit and pure policy candidate; 24 isolated tests passed; Owner checks/push pending |
| UX01-B1/B2/C/D | fix/sameplace-music-handoff | Not started; next B1 server radio handoff |
| UX02 | feat/sameplace-room-ux | Not started |
| UX03 | feat/sameplace-room-ux | Not started |
| UX04 | feat/sameplace-room-ux | Not started |
| UX05A | feat/sameplace-domino-realism | Not started |
| UX05B | feat/sameplace-domino-realism | Not started |
| UX06 | feat/sameplace-domino-realism | Not started |
| UX07 | feat/sameplace-tamada | Not started |
| UX08 | feat/sameplace-game-animations | Not started |
| UX09 | final integration on latest merged main; dedicated fix branch if needed | Not started |

First Draft PR contains UX00 + UX01; do not merge docs-only checkpoint as finished music handoff. Later PRs depend on relevant merged main, not on stale copies. Each checkpoint: fetch origin, select own worktree/branch, merge current main and existing remote branch as applicable; apply minimal patch with conflict detection, never reset or overwrite unrelated changes. Main advance alone is not a blocker. Archive includes only approved payload; installer stays in Downloads. Ruff only for changed Python, targeted tests only, then owner commits/pushes after green. Final PR and squash text with emoji conventional heading. Update this ledger before each push; actual verified evidence in subsequent updates. If CI fails, diagnose before continuing. No remote changes by assistant during UX00.
