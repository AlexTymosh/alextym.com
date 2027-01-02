# SamePlace — Session notes and implementation roadmap

## Captains gameplay and presentation (2027-01-02)

- Owner merged #447 at `e02b1b1`. Branch `feat/sameplace-captains-gameplay` starts there. Approved Three.js and original art; procedural assets used after the image service returned a quota error.
- Implemented polygon masks, coast-aware capture, 4096 courses, 82-unit default speed, compact final charts with summary redaction, shared room navigation, 3D scene and result overlay. Updated SDK and contract docs.
- Reproduced a video remount during the status refresh gap. Retain a media-only shell for the same room identity; clear chart and disable input. Party policy tests: 17 passed. Added a separate foreground-only browser mode after six simultaneous software-rendered boards timed out on screenshots.
- Headed Chromium all-client run `19-38-00-952Z`: 30 stages passed (2/6/8 peers; 1366x768 and 1920x1080; 3/5/6 maps including tick 900; menu, result controls without scrolling, summary privacy and AV continuity). Local virtual cameras and loopback signalling, synthetic status, no full MeetingPanel.
- Hardware profile `19-40-20-709Z` (GTX 1650, headed, one active board, real loopback AV): idle ~60 FPS; stable-territory feed ~29.6-29.8 FPS at every roster size; 2/6 players with video tiles ~27-30 FPS, without tiles 52-60 FPS; 8 players with tiles 13.8-15.2 FPS (p95 150-200 ms) and 21.2 FPS without tiles under the synthetic 10 Hz full-map churn. Virtual fake cameras run at 30 FPS, so the ~30 FPS plateau with tiles partly tracks the camera rate; the 8-client drop is real local decode load, not representative of one real user. Stable-territory ~30 FPS matches the CPU-side overlay and Three.js frame cost; further optimisation deferred until real-room testing.
- `task backend:check`: 5395 passed, 34 skipped, one warning. Earlier unrelated storage dispatch failure did not recur. 146 focused client tests, Canvas/Pixi 52/68 assertions, typecheck, build, adapter contract, lint and repo checks passed with existing lint warnings. Reports in `.tmp/sameplace-captains-acceptance/`. No publication authorised. Multi-hour and deployed tests remain open.

## Captains room recovery (2027-01-02)

- Owner merged #446 at `e2dd87a` and confirmed room availability. Follow-up branch: `fix/sameplace-captains-recovery` from that revision. The Owner reported a status wait soon after start, followed by a split lounge and board.
- Reproduced two inconsistent room snapshots in the ASGI tests: `live_views=true` while the socket suppresses `activity.update`, and a returning joined player in `lounge` while chat and media point to the game. `activities/runtime.py` now advertises the correct stream for the joined pinned match. `social/hub.py` and `activities/spaces.py` restore existing player presence before publishing the first snapshot. Explicit leave and controller authorisation remain separate. Updated `docs/API_CONTRACT.md` and the realtime ASGI, catalogue launch and multiplayer acceptance tests.
- `task backend:check`: 5379 passed, 34 skipped, one warning. 58 targeted client tests, `task repo:check` and `task portfolio:check` passed. A synthetic solo game ran past 400 ticks and reattached to the same match. Temporary Chromium replay of the room components with a stub board and local ASGI frames reproduced both symptoms with the old flags. With the fix, one socket at 14.5 s and only the game visible after forced reconnect. Removed the temporary harness.
- Owner authorised a commit, normal push and PR against `main`. Check CI on the published revision; the Owner handles the squash merge. After deployment, verify a solo game, a reconnect and an explicit exit. The observed roughly two-second delay has not been independently reproduced; the room recovery timer runs for at least 12 seconds from a missing projection. No production changes.

## Game availability controlled by the platform (2027-01-02)

- Owner merged PR #370 at `4de7023`; post-merge CI and CodeQL passed. The public health endpoints responded, but the exact deployed backend revision and live room settings were not verified.
- Follow-up `fix/sameplace-platform-game-access` based on that main commit. Reproduced the missing Oligarch and Captains entries with all four games published, global and free. Removed the forced per-game room selection/licence override. Existing global inheritance, exclusions, paid licence scope, saved access and membership checks apply. No data changes, migration or production actions.
- The new regression initially returned only Domino and Preferans. After the change, the room catalogue and registry offer all four games to a member and none to a nonmember. Room checkbox tests passed. Local Firestore Emulator: Captains 5/5, Oligarch 5/5 including the library. Oligarch multiplayer (2 players, 12 moves) passed 9 stages; two optional idle checks were off.
- Backend lint, format, imports, compilation and tests passed (5379 passed, 34 skipped, one warning). Frontend contracts, lint (7 warnings), typecheck, build, Playwright (805 passed, 63 skipped), Pixi/Canvas and portfolio checks passed. Owner authorized commit, normal push and a new PR against `main`. Verify checks on the published revision; the Owner handles the squash merge.
- Before deploying, review persisted policies. Published global free games will be inherited immediately. Free opt-in allows any room owner to select the game. Disable publication to block all new starts, or deselect the game for one room. After deployment, verify the existing room menu and actual starts. Real-device acceptance and performance checks remain open.

## Battle of Captains — PR #370 verification (2027-01-01)

- Pushed `feat/sameplace-battle-of-captains` through `486c901` on 2026-12-30, including merge `f825fe2` from `main` (`37166d8`). Two subsequent remote merges brought in `main` through `b63e988` without changing `portfolio/sameplace`. Authorized fast-forward to `0400953` on 2027-01-01 preserved all 27 local files byte for byte.
- Conflicts resolved while preserving Captains realtime integration and the new main launch flow: `host.py`, `space_runtime.py`, `storage_metrics.py`, `ActivityPanel.tsx`, `ActivitySpaces.tsx`, `client-adapters.tsx`, `MeetingPanel.tsx`, `LocationNavigator.ru.tsx`.
- Captains now participates in `defaultConfig`, `preloadActivitySurface`, module-aware `ResultCard` (early-rated notice and eligibility), solo launch `players.allowed.includes(1)`, and realtime-aware departure confirmations.
- Local verification: targeted pytest 408 passed, 2 skipped (Captains, realtime, launch, host/spaces, storage and music metrics); `npm run typecheck`; `npm run lint` (only pre-existing Fleet warnings); `npm run build`; SamePlace frontend contract tests; `task repo:cyrillic-check`.
- Local regression recorded in `486c901`: `task backend:check` 5149 passed, 31 skipped (Ruff, format, imports, compile included); `task repo:check`, design architecture, `config:check`, `wizard:check`, `deployment:check`; `task rag:check` and `task rag:eval:free` 27/27; frontend lint/typecheck/build/SamePlace contract; `captains-board-browser-check` 51 Canvas and 67 cumulative assertions including Pixi; Playwright `task frontend:e2e:built` passed; SamePlace browser/design/media/Domino checks; `npm audit --omit=dev` 0 vulnerabilities. Local Docker build was blocked by the unavailable daemon.
- Updated and verified [PR #370](https://github.com/AlexTymosh/alextym.com/pull/370) description on `04009538ea94a167718bb4868650cd0f88193103`: OPEN, MERGEABLE, CLEAN. [CI](https://github.com/AlexTymosh/alextym.com/actions/runs/53078189252) passed all five jobs including Docker; [CodeQL](https://github.com/AlexTymosh/alextym.com/actions/runs/53078188457) and Vercel Preview passed. Full PR `git diff --check` flagged only five trailing spaces in the verbatim archived v0.1 draft (lines 3-7). No merge or production activation.
- Local follow-up (2027-01-01, initially on `486c901`): reproduced `STALE_FENCE` on last exit with the composed room routes. `social_locations.py` now retains a pinned empty space until `realtime/socket_driver.py` finalizes the matching activity. No new API or tick I/O for coordinated exits.
- [Coordinated stop procedure](docs/activities/battle_of_captains/BOC07_LOCAL_SOAK.md#stopping-a-private-session-free-room-pilot): `test_captains_catalogue_launch.py` covers admin denial, continued saved access, running/paused exits with a bot, no-winner completion without bots, room and media signalling after cleanup. `test_realtime_departure_boundary.py` covers scope isolation.
- Follow-up verification: `task backend:check` passed (5154 passed, 31 skipped, one Starlette deprecation warning; Ruff, format, imports, compile passed). Frontend typecheck, eight Node contract files, Captains board and virtual-device media browser checks, `task portfolio:check`, `task repo:cyrillic-check` and `git diff --check` passed. The browser checks were separate from the ASGI exits. No hosted, emulator or physical-device run.
- Administrative stop (2027-01-01): [procedure](docs/activities/battle_of_captains/BOC07_LOCAL_SOAK.md#administrative-interruption). The platform Owner must own the active room and have child and saved game access. `admin/captains_match` finds the target; `admin/captains_stop` checks the exact epoch under worker serialization and commits interruption, receipt and audit together. No admission, billing or production changes. React panel checks with simulated HTTP passed (cancel, change room, identical retry, stale target).
- [Firestore Emulator](docs/activities/battle_of_captains/BOC07_FIRESTORE_EMULATOR.md#local-checkpoint-1-january-2027): initial six-human multitab failure reproduced during grant renewal. Rejected racing controls now return `RETRY_REALTIME` for the exact attached epoch; stale epochs remain fenced. All five opt-in cases passed after the fix, then both roster cases passed again on a cold start. Includes direct anonymous REST denial and active/paused administrative stops. Root debug log preserved. The emulator is stopped.
- [ASGI profile](docs/activities/battle_of_captains/BOC06_LOCAL_PROFILE.md#local-checkpoint-1-january-2027): fixed the fixture's forced-finish race after the first eight-player measurement. Two complete runs passed on isolated index tree `cd63fc2` (local `486c901` plus candidate changes). Five dropped ticks in one six-player window, none in three others; 18/22 logical reads and zero writes per 30-second game window. Repeat on matched hardware.
- Before synchronization, one backend run failed `test_concurrent_explicit_deletions_preserve_one_tombstone` outside SamePlace; isolated retry and two subsequent full runs passed, cause unknown. Realtime channel 23 passed. Existing music/Fleet lint warnings and Starlette deprecation warning remain.
- Synchronized local tree `56572d00b8aec05adf44c24415c6853040f577e4` on `0400953` before this notes update: `task ci` passed all eight groups, including backend (5183 passed, 34 skipped), frontend (Playwright 805 passed, 63 skipped), free RAG and Docker. Design guard 6 passed. Separately, all five emulator cases and both 30-second ASGI profiles passed again. Both game windows recorded 900 ticks, zero dropped ticks, zero scheduler failures and no writes. The eight-player window had seven fenced sends; slowest player ack p95 was 203 ms. Tests shared the machine with CI.
- Owner authorized commit and normal push to PR #370 after local checks. Verify remote checks on the resulting head. PR #370 stays open; the Owner handles the eventual squash merge.
- BOC07 release gates remain open (matched complete room and owner stop, signed-in and deployed rules, real users/AV/WAN, art acceptance, 60 FPS with visible AV, 4-5 hour six-player session and separate 8-player/spectator session, hosted quotas, final diff and CI, explicit Owner approval).

## SP-UX2-D - Domino gameplay

Candidate on `feat/sameplace-sp-ux2-d`, based on PR #431 (`fbca4242`). The five-second review and one 180-second hold run through the existing host deadline. Controls, in-hand prompts and table results follow the authoritative projection. See [SP-UX2 progress](docs/SP_UX2_PROGRESS.md) for all eleven requirements, verification and remaining production acceptance.

## M14 — personal playlist synchronization

Candidate after PR 423: automatic scoped music-only media join; durable queue selection removal and ten-second undo; private library retained. Pending rows are not add buttons. Full local and hosted re-entry validation remain required.

> M13 candidate: owner reported M12 re-entry loss and duplicate imports. [Durable library and reconciliation](docs/SP_MUSIC_M13.md). Main `3d523ef` includes #421. Full local and hosted acceptance pending.

> M12 candidate (2026-12-14): PR #414 merged; classic player, remembered account queue and library undo/clear-all. See [M12](docs/SP_MUSIC_M12.md). Full checkout/browser/hosted and visual acceptance pending. No remote writes.

> M11 candidate (2026-12-14): same PR #414 at `14782b0`. Owner authorized import deduplication/metadata, corrected seek, room favorites, current-track navigation and ten-second queue undo. [Implementation and acceptance](docs/SP_MUSIC_M11.md). Local full gates and visual/operational acceptance pending.

> SP-MUSIC M10B candidate (2026-12-14): M10A merged #413 (`e8f7c04`), final CI PASS. [New frontal artwork, calibration and acceptance](docs/SP_MUSIC_M10B.md). No backend changes or remote writes. Local full tests, owner visual review, rights and production/operational acceptance pending.

> M10B R01: re-pin to main `73c45bc` after PR #412; zero overlapping paths. Repeat full acceptance including the new launch02 contract.

> M10B R02: remove extra CSS EOF blank line; exact staged repair and visible Git whitespace diagnostics. Full local gates still pending.

> M10B R03: Owner Python suite 2131 passed, 10 skipped; language guard rejected English checkpoint documentation. Transliterate the model names; exact R02 staged repair and repeat all gates.

> M10A2B candidate (2026-12-13): [radio metadata](docs/SP_MUSIC_M10A2B.md), M10A2A Owner local PASS and exact remote commit verified; full local/CI and external radio acceptance pending. M10B skin redesign separate.

> M10A2B R01: artwork enabled by default, strict URL validation retained; original local PASS reported, revised gates pending.

> M10A2A (2026-12-13): PR #413, M10A1 local acceptance confirmed; [candidate and gates](docs/SP_MUSIC_M10A2A.md). New shared live default, optional stop attribution, separate library rules and reference views. Full local/CI acceptance pending; M10A2B metadata and M10B skins remain. No remote writes.

> SP-MUSIC M10A1 candidate (2026-12-13): [checkpoint](docs/SP_MUSIC_M10A1.md), [ledger](docs/SP_MUSIC_PROGRESS.md). M09 merged #411; local owner validation pending for M10A1; M10A2 and M10B remain. No production changes.

> M10A1 R01: remove unsupported Unicode regex flag; resume validation on the exact staged candidate without changing the host target.

## M07 implementation candidate — shared queue and radio directory

The shared queue, room-local import opt-in, Winamp-style list and platform-owner radio directory are implemented as a review candidate. Base #407. Require full CI, owner-approved UI and actual multi-publisher RTP acceptance before merging. See `docs/SP_MUSIC_M07_QUEUE_DRAFT.md`. Parallel M06 remains untouched.

> SP-MUSIC visual D05B-R02 candidate (2026-12-12): [ledger](docs/SP_MUSIC_VISUAL_PROGRESS.md). R01 traced graph replacement to the snapshot/media.state revision handoff; bounded existing-grant retention, no new grants during gap. Strict integration gate pending; M06 separate.

> SP-MUSIC visual D05B candidate (2026-12-12): [ledger](docs/SP_MUSIC_VISUAL_PROGRESS.md), [acceptance gates](docs/SP_MUSIC_VISUAL_ACCEPTANCE.md). D05A pushed at `5524210`; Project guard passed. Bounded real ASGI/RTP continuity scenario added; full local results, exact CI, actual room/OS drag and radio acceptance pending. No deploy or M06 change.


> SP-MUSIC visual D05A candidate (2026-12-12): [ledger](docs/SP_MUSIC_VISUAL_PROGRESS.md). D04B2B pushed at `3105d23`; CI project failed on react-dom import. Compose settings/import as React children without a portal; compact local library and grouped settings. Local/CI, real two-client continuity and visual acceptance pending. M06 separate.

> SP-MUSIC visual D04B2B candidate (2026-12-12): [ledger](docs/SP_MUSIC_VISUAL_PROGRESS.md). Drawer import and ready-epoch continuity candidate; real two-client RTP acceptance, local tests and CI pending. No deployment; M06 separate.

> SP-MUSIC visual D04B2A candidate (2026-12-12): [ledger](docs/SP_MUSIC_VISUAL_PROGRESS.md). Draft #407 D04B1 pushed. Opt-in additive catalogue adoption preserves server playback epoch and clock; browser/import activation and real RTP continuity still pending in D04B2B. No media or production change.

> SP-MUSIC visual D04B1 candidate (2026-12-12): [ledger](docs/SP_MUSIC_VISUAL_PROGRESS.md). Draft #407 D04A pushed; opt-in authoritative upcoming and active metadata, no playback transport change. D04B2 drop/append continuity remains open. Local and CI gates pending.

> SP-MUSIC visual D04A candidate (2026-12-12): [ledger](docs/SP_MUSIC_VISUAL_PROGRESS.md). Draft #407 D03 pushed; compact catalogue list and bounded honest upcoming preview. D04B must resolve active publication generation replacement before main-drawer drop; no media/backend changes in D04A. Local and exact CI gates pending.

> SP-MUSIC visual D03 (2026-12-12): [ledger](docs/SP_MUSIC_VISUAL_PROGRESS.md). Draft #407 D02 pushed at `64dad69`; D01 architecture guard now passes. D03 candidate modern glass transport, timeline, local mute and appearance popup; no backend/media or library runtime change. Exact CI and browser gate pending. Keep M06 worktree separate.

> SP-MUSIC visual D02 (2026-12-12): [ledger](docs/SP_MUSIC_VISUAL_PROGRESS.md). Draft #407; D01 project CI rejected global CSS selector, corrected in D02 candidate. Two-width drawer, settings and control-permission popups, grouped sources; playback and library runtime unchanged. Local browser and exact CI pending. Preserve parallel M06 worktree.


> SP-MUSIC visual D01 (2026-12-12): [visual refinement plan and recovery ledger](docs/SP_MUSIC_VISUAL_PROGRESS.md). Separate UI worktree; preserve active M06 tests. Candidate fixes local contrast and explains unavailable live radio; no provider or media changes. D01 acceptance and PR pending.

> M06C2-R03 (2026-12-11): R02 confirmed `InputOverload` / 4400 within 78 ms of reconnect. Bounded input queue increased from 32 to 128 with 256 KiB serialized budget; existing fail-closed and heartbeat behavior retained. 11 isolated pump tests passed (8 new, 3 original). Real short gates, CI, hosted and long acceptance pending. No rollout changes.

> SP-MUSIC M06C2 R01: M06C2 local candidate at audited merge `2fc6cb31108311abc043b87c93084e97423fc068`: 524 Node (144/306/74), 25 host, 8 mixed ASGI, 4 legacy AV and lint/typecheck/Ruff passed. Six-client baseline, stereo/AV and temporary reconnect passed (2803 ms scenario). Expiry fallback/rejoin failed after 75703 ms; all nine link observations showed owner socket CLOSED, zero owner error frames, remaining five clients connected with four peers each. No close code captured; server close telemetry had been suppressed by warning log level. InputOverload/transport failure are hypotheses only. R01 captures bounded close codes, safe errors and existing sanitized backend close reason/stage in local harness, fails immediately on closed socket during link gate; no runtime change, retry or weakened assertions. Full local rerun and game/smoke required; stop on failure. No production activation.

> SP-MUSIC M06C2 candidate (2026-12-11): R01 exact push `918dd7d`, CI 48773958654 green; 521 Node, 25 host, 16 browser/ASGI cases and 90s smoke passed, post-smoke recovery 2906 ms, deadline fallback once at 30483 ms. Main after PR #406 `35502b9`, CI 48774022102 green, no path overlap. [C2 game cycle](docs/SP_MUSIC_M06C2_GAME.md) and [ledger](docs/SP_MUSIC_PROGRESS.md). Short combined gate pending; long soak separately after merge/limited manual rollout per Owner, no paid or unverified radio change.

> SP-MUSIC M06C1 R01 (2026-12-11): M06C1 first local run: 521 Node, 25 host, eight mixed ASGI and four legacy AV scenarios passed. Six-client baseline and real five-listener stereo/AV passed (482.05 kbps outbound, 0% observed loss, zero stable requests/reads/writes); temporary reconnect timed out at the existing 45-second all-links gate. WinError 10054 followed the failure; root cause unconfirmed. No commit/push. R01 uses MeshProvider automatic resume rather than explicit join (which clears resumePlan), records bounded per-link state on timeout and requires restored actual AV and music. No runtime changes, no relaxed timeout or retry-to-pass. Owner permits merge and controlled hosted activation before long soak only after short gates, review and CI; combined game/rematch and final release review remain.

> SP-MUSIC M06C1 candidate (2026-12-11): Owner M06B2 archive: 133/306/74 Node (513 total), 25 actual host/adapter/metrics cases, 8 mixed ASGI, 4 legacy AV and 4 six-client scenarios, lint/typecheck/Ruff/hygiene passed. Push `2fde23c2b33a00e11376362644c2187b3bcffa90` matches PR #403. CI 48768059673 all five green; current CI 48769614800 four green, frontend pending at observation. Six-client rerun: five outbound streams 482.48 kbps, each listener 96.5 kbps, loss 0%, jitter 2 ms, 12s idle and active windows zero music HTTP and synthetic reads/writes. Temporary recovery 2753 ms / 110 reads / 0 writes; fallback 30425 ms / 93 reads / 0 writes after rejoin. WinError 10054 warning noted. M06C1 adds opt-in media soak (90s smoke and 18000s separate), bounded fixture history, incremental diagnostics, actual media and no writes/recapture/replacement checks. Eight isolated tests passed; full checkout and smoke pending. Game/rematch combination M06C2 remains; do not spend five hours before C2 if a combined run is desired. Hosted identity, radio, actual provider quotas/Grafana, visuals/rights and final rollout approval remain. No runtime or hosted changes. See [soak](docs/SP_MUSIC_M06C1_SOAK.md) and [ledger](docs/SP_MUSIC_PROGRESS.md).

> SP-MUSIC M06B2 candidate (2026-12-11): Owner M06B1 archive: 127/306/74 Node (507 total), eight mixed ASGI/WebRTC, four legacy AV browser and four six-client cases; locked Ruff lint/format, ESLint/typecheck, hygiene passed. Push `0029c9dda0842bbbba6d34a1c7dc8d29a30bd3ee` matches PR #403. Previous CI 48766763463 all five green; CI 48768059673 four jobs green, frontend pending at observation. Six clients/15 pairs, five outbound streams about 482 kbps, five inbound about 96.4 kbps, decoded stereo+AV, 0% observed loss, both 12-second windows zero music HTTP and synthetic reads/writes. Temporary recovery 2885 ms full scenario, 110 reads/0 writes; deadline fallback 30687 ms once, 93 reads/0 writes through rejoin and no stale restart. Windows socket close warning 10054 noted. See [B2](docs/SP_MUSIC_M06B2_HOST.md). New BFF handler tests use real production route/helper sources and loopback HTTP; six passed in reconstructed checkout with a Next shim, real installed Next and host tests pending. No runtime, production, billing or flag changes. Hosted identity, radio, Grafana and provider evidence, five-hour game/AV soak and final approval remain.

> SP-MUSIC M06B1 candidate (2026-12-11): Owner M06A2-R01 archive: three complete local contract groups 123/306/74 (503 total), 8 real ASGI/WebRTC scenarios, 4 legacy AV browser scenarios, ESLint/typecheck, locked Ruff lint/format and hygiene passed. JSON base `0fb9506`, dirty candidate; push `523839f862db345230f8563c9968643c0b18f136` matches PR #403. CI 48766763463: project, backend, Docker and RAG green, frontend pending at package preparation; stop on any observed red CI. Main `f77d3f1f636a9dbcf19ee97d606bb65bf1dde7f4`. M06B1 adds test-only six-client resource and recovery mode; no runtime change. Four isolated evidence tests passed, real six-client test not yet executed. M06B2 hosted-path and resource verification, M06C five-hour soak, M06D final review and visual/rights remain open. See [integration](docs/SP_MUSIC_M06B1_INTEGRATION.md) and [ledger](docs/SP_MUSIC_PROGRESS.md).

> SP-MUSIC M06A2 R01 (2026-12-11): PR #403 `0fb9506`, Owner 129 Node and 8 ASGI/WebRTC scenarios, lint/typecheck/Ruff/hygiene passed. CI 48765604723 frontend failed on the older R06 data URL loader. Repair test dependency mapping and browser allowlist only; full contracts, browser and CI gates required before M06B. See [quality and R01](docs/SP_MUSIC_M06A2_QUALITY.md) and [ledger](docs/SP_MUSIC_PROGRESS.md). No hosted activation.

> SP-MUSIC M06A2 candidate (2026-12-11): [local quality diagnostics](docs/SP_MUSIC_M06A2_QUALITY.md), [ledger](docs/SP_MUSIC_PROGRESS.md). M06A1 R01 82 focused / 3610 backend / 18 skipped, Ruff and hygiene pass, PR #403 `673392d`; CI 48764033227 all five jobs green. Eight isolated stats tests pass; full Node, provider, host and real ASGI/Chromium checks required. No client upload, automatic sampling, rollout or billing. B/C/D remain.

> SP-MUSIC M06A1 candidate (2026-12-11): [server telemetry and Grafana](docs/SP_MUSIC_M06A1_OBSERVABILITY.md), [ledger](docs/SP_MUSIC_PROGRESS.md). M05 R02 exact head `df2eea1`, CI 48760984558 green; all local gates pass, art/rights pending. Six isolated metrics tests pass; Owner integration/Ruff/CI pending. A2 client quality and subsequent acceptance remain. No hosted flags or billing changes.

> SP-MUSIC M05 candidate (2026-12-10): [three skins, signal meter and acceptance](docs/SP_MUSIC_M05_SKINS.md), [ledger](docs/SP_MUSIC_PROGRESS.md). M04 `ee54fa6`, CI 48654459085 green, Owner supplied 3602 backend, 6 library and 7 ASGI/RTP PASS lines; explicitly waived remaining M04 reports this time only. Universal, Vesna and two-component Vega share existing controller, per-account/template local preference and read-only stereo tap. 27 isolated Node and actual Chromium signal check passed. Full host UI/browser, design, backend reports and art/rights approval required before M06. No flags, billing or protected renderer changes.

> SP-MUSIC M04C2/C3/D combined candidate (2026-12-10): [delivery and acceptance](docs/SP_MUSIC_M04CD_ACCEPTANCE.md). C1b Owner 92 Node, 3602 backend, 18 skipped, six actual React/IndexedDB cases; PR #403 `96d9df2`, CI 48642031925 four jobs green, frontend pending at observation. Owner explicitly permits continuation without waiting on pending CI. C2 local graph and scoped SDK/controller, C3 existing drawer controls, D actual ASGI/OPFS/RTP harness. 17 isolated new Node cases plus actual local WAV stereo decode passed. Owner full local and browser reports required before M05. No hosted activation.

> SP-MUSIC M04C1b candidate (2026-12-10): [runtime and privacy withdrawal](docs/SP_MUSIC_M04C1B_RUNTIME.md), [ledger](docs/SP_MUSIC_PROGRESS.md). C1a Owner 76 Node, 3601 backend, 18 skipped; PR #403 `8f2a3b0`, CI 48632021108 green. Owner permits continuation while CI pending when required local reports pass; still stop on observed red CI. C1b real editor/file-lifetime integration, scoped publication, bounded withdrawal lane; 33 isolated Node cases and isolated FastAPI route check. Required browser and complete checkout evidence before C2. No hosted activation.

> SP-MUSIC M04C1a candidate (2026-12-10): [publication plan/transaction](docs/SP_MUSIC_M04C1A_PUBLICATION.md), [ledger](docs/SP_MUSIC_PROGRESS.md). B2b Owner 157 focused, 3601 full backend, 59 Node; PR #403 `88513bd`, CI 48627077741 green. Main `f77d3f1` includes #405. C1a 17 isolated tests; no active caller. C1b account lifecycle and actual publication, C2 audio, C3 UI, D acceptance pending. Keep separate worktree and flags off.

> SP-MUSIC M04B2b candidate (2026-12-10): [authorized API](docs/SP_MUSIC_M04B2B_API.md), [ledger](docs/SP_MUSIC_PROGRESS.md). R01 Owner 135/135 and full 3568 passed, 18 skipped; PR #403 `89ca178`, CI 48604293783 all five green. B2b strict fresh ACL HTTP/BFF adapter, single authority and legacy mirror; 118 isolated Python and two Node cases passed. Actual host test, full backend, frontend gates and CI required before C. Keep #405 separate; no rollout.

> SP-MUSIC M04B2a-R01 candidate (2026-12-10): [ledger](docs/SP_MUSIC_PROGRESS.md). Owner 103/103 focused and 67/67 regressions passed; PR #403 `4ddd212`, CI 48598489459 backend failed 13 Room SDK/cross-activity tests because lightweight Hub ports omit the optional music bridge. R01 fixes only optional hook lookup, adds three regression cases, requires full backend suite and green CI before B2b. Keep PR #405 separate. No rollout.

> SP-MUSIC M04B2a candidate (2026-12-10): [lifecycle bridge](docs/SP_MUSIC_M04B2A_LIFECYCLE.md), [ledger](docs/SP_MUSIC_PROGRESS.md). B1 Owner 68/68 and PR #403 `fcb7f60` CI 48590294031 green. Internal exact endpoint/consent lifecycle and classified loss; 97 isolated tests passed, six real Hub tests pending. B2b fresh ACL/API/BFF and single radio authority required. PR #405 parallel; use separate music worktree only. No rollout.

> SP-MUSIC M04B1 candidate (2026-12-10): [playback domain](docs/SP_MUSIC_M04B1_PLAYBACK.md), [ledger](docs/SP_MUSIC_PROGRESS.md). Owner M04A report 29/29 and PR #403 `829eb5b` CI 48586830212 green. B1 authoritative candidate state, epochs, recovery, fallback, moderation; 39 new domain tests plus 29 catalogue regressions passed. Actual Hub/API/BFF adapter B2 and browser C/D still required; no production caller or activation. Review required B1 report and CI before B2.

> SP-MUSIC M04A candidate (2026-12-10): [bounded catalogue](docs/SP_MUSIC_M04A_CATALOGUE.md), [ledger](docs/SP_MUSIC_PROGRESS.md). M03B 8/8 and C 4/4 browser outputs reviewed; PR #403 `e81bd40`, CI 48584304163 all five jobs green; M03 verified. 29 isolated catalogue tests passed; no runtime caller/route, authorization or music output. Required M04A pytest log and CI before M04B; no rollout or billing.

> SP-MUSIC M03C candidate (2026-12-10): [local editor](docs/SP_MUSIC_M03C_UI.md), [ledger](docs/SP_MUSIC_PROGRESS.md). M03A verified, B/C delivered together but distinct commits/gates. 20 Node contracts passed; actual B 8-scenario and C 4-scenario browser evidence plus CI required before M04. No player, server publication, scene changes or rollout.

> SP-MUSIC M03B candidate (2026-12-10): [file access and recovery](docs/SP_MUSIC_M03B_FILES.md), [ledger](docs/SP_MUSIC_PROGRESS.md). M03A Owner browser 6/6, CI 48571449867 green. B 17 model/file tests passed; native and fallback handles, read-only inspection, explicit missing confirmation, undo; real 8-scenario browser gate pending. B/C combined package, distinct commits, no rollout.

> SP-MUSIC M03A candidate (2026-12-10): [local library foundation](docs/SP_MUSIC_M03A_LIBRARY.md), [ledger](docs/SP_MUSIC_PROGRESS.md). M02C verified: PR #403 `6805f06`, CI 48568715680 green and both reports reviewed (7/7 legacy, 9/9 music). R01 repairs Taskfile patch context; no runtime changes from original candidate. Required evidence files must be received and reviewed before advancing; 11 model tests passed, real IndexedDB browser gate pending. No caller, file bytes, publication, rollout or billing. M03B file access next.

> SP-MUSIC M02C candidate (2026-12-10): [real RTP acceptance](docs/SP_MUSIC_M02C_ACCEPTANCE.md), [ledger](docs/SP_MUSIC_PROGRESS.md). B1 R02 CI green; B2 Owner reports completed, PR #403 `cd188db`, CI 48565903451 frontend pending. Existing ASGI RTP harness adds opt-in mixed-layout stereo mode and flag-off baseline; 31 isolated regressions and Chromium local source calibration passed. Both actual RTP modes and CI required before M03. No production changes.

> SP-MUSIC M02B2 candidate (2026-12-10): [scoped transport](docs/SP_MUSIC_M02B2_TRANSPORT.md), [ledger](docs/SP_MUSIC_PROGRESS.md). Owner B1 R02 local gate reported passed, PR #403 `ea14b79`; CI 48564524523 frontend pending at preparation. B2 must wait for green. Local grants, separate sender/output and stereo SDP; 31 focused tests plus extracted legacy SP05 passed. No active caller, hosted rollout or billing; M02C real RTP next.

> SP-MUSIC M02B1 R02 (2026-12-10): [ledger](docs/SP_MUSIC_PROGRESS.md). Owner local R01 passed, PR #403 `b513fa3`; CI 48563110315 frontend failed at legacy SP05 FakePeer. Reproduced and corrected fixture SDP/MIDs and receiver teardown; extracted SP05 plus 24 focused regressions passed. Full CI pending; M02B2 deferred until green. No runtime changes.

> SP-MUSIC M02B1 candidate (2026-12-10): [client layout routing](docs/SP_MUSIC_M02B1_ROUTING.md), [ledger](docs/SP_MUSIC_PROGRESS.md). M02A Owner local gate reported passed; PR #403 `1de1c00`, CI 48558371901 green. PR #402 merged into branch; preserve its template cleanup. Eleven isolated frontend regressions passed; new sender and authorized playout remain M02B2, real ASGI RTP remains M02C. Flag remains off; no deployment or billing changes.

> SP-MUSIC M02A candidate (2026-12-10): [server layout negotiation](docs/SP_MUSIC_M02A_NEGOTIATION.md), [ledger](docs/SP_MUSIC_PROGRESS.md). PR #403 M01 `b1a6395`: Owner local gate passed, remote CI green. M02A isolated signaling tests 32 passed; full checkout, locked Ruff and CI pending. Flag off by default; no new client transport, rollout or billing. Next M02B after verified A.

> SP-MUSIC M01 candidate (2026-12-10): [contract and stereo spike](docs/SP_MUSIC_M01_CONTRACT.md), [ADR 0019](docs/adr/0019-music-track-layout.md), [resume ledger](docs/SP_MUSIC_PROGRESS.md). PR #403 draft; M00 CI green. Owner R01: 11/11 tests, both RTP counters grow but decoded tones null. R02 attaches audio elements and adds local calibration and diagnostics; 13/13 isolated tests and local Chromium source calibration passed. Remote stereo gate pending. No production changes.

> SP-MUSIC M00 (2026-12-10): [requirements](docs/SP_MUSIC_REQUIREMENTS.ru.md), [plan](docs/SP_MUSIC_PLAN.md) and [resume ledger](docs/SP_MUSIC_PROGRESS.md). Documentation candidate only; Owner application, checks, draft PR and CI pending. Next M01 after verified M00. No runtime, deployment or billing changes.

> PR #401 Candidate 4: [targeted admission and fenced empty-draft retirement](docs/SOCIAL_ROOM_MANAGEMENT_CHECKPOINT.md). Candidate 3 remote checks 10/10 successful at `cebab0e`. Existing game-only discard remains authoritative; no cross-room offline cleanup. Candidate 4 full integration and authenticated acceptance pending.

> PR #401 Candidate 3: [account unfinished-game directory](docs/SOCIAL_ROOM_MANAGEMENT_CHECKPOINT.md). Existing live lifecycle remains the only mutation authority; no offline or bulk discard. Automated and authenticated acceptance pending.

> PR #401 Candidate 2: [room-create invitations and ordinary portraits](docs/SOCIAL_ROOM_MANAGEMENT_CHECKPOINT.md). Pinned against merged lifecycle; automated and authenticated acceptance pending. Unfinished session management remains next.

> Oligarch OLI04.1A (2026-12-07): [CI repair and production-host lifecycle gates](docs/activities/oligarch/OLI04_CHECKPOINT_1A.md). OLI03.7 CI backend/frontend failed; CodeQL green. Correct module-specific catalogue assertions and ES5 iteration; 38 isolated Node and 182 domain Python checks passed. Three new production-host cases require full checkout. Publication remains off.

> Oligarch OLI03.7 (2026-12-07): [rules and ADR 0016 registration candidate](docs/activities/oligarch/OLI03_CHECKPOINT_7.md). OLI03.6 CI/CodeQL green. Static module, exact rule form, active-seat UI adapter, default coming_soon/room_opt_in/free. 38 isolated Node and 182 domain Python checks passed; full production composition tests and browser acceptance pending. Do not publish.

> Oligarch OLI03.6 (2026-12-07): [localization and personal presentation preferences](docs/activities/oligarch/OLI03_CHECKPOINT_6.md). Three module-owned languages; bounded identity-scoped local settings; 33 isolated Node checks passed. OLI03.5 remote CodeQL startup_failure, full CI not confirmed. Full host lint/typecheck, browser and registry gates remain open. No production registration/publication.

> Oligarch OLI03.5 (2026-12-07): [local camera and schematic diorama](docs/activities/oligarch/OLI03_CHECKPOINT_5.md). Owner reports OLI03.4 local checks passed; remote CodeQL startup_failure (no jobs), full CI not confirmed. One authoritative board, two local cameras, local zoom, development indicators; 26 isolated Node checks and static Chromium hit-testing passed. Final art, localization, real AV and publication gates remain open.

> Oligarch OLI03.4 (2026-12-07): [AV seating and committed-event motion](docs/activities/oligarch/OLI03_CHECKPOINT_4.md). OLI03.3 CI and CodeQL green. Existing workspace media and revision/ordinal effects, 21 isolated Node tests passed; full React and real AV acceptance pending. No production registration/publication.

> Oligarch OLI03.3 (2026-12-07): [finance controls and notebook](docs/activities/oligarch/OLI03_CHECKPOINT_3.md). Private bilateral trade composer, mortgage terms, local asset control hints and explicit revision-fenced ledger pages. 307 isolated Python and 13 Node checks passed. OLI03.2 backend/frontend/Docker/RAG and CodeQL green; project raw-Cyrillic gate failed, guarded content-preserving fix included. Full CI and browser acceptance pending; no publication.

> Oligarch OLI03.2 (2026-12-07): [Zaporizhzhia draft edition](docs/activities/oligarch/OLI03_CHECKPOINT_2.md). Versioned 40-cell/32-card content, exact local label resolver, 306 isolated Python and six Node tests passed; ten economic simulation samples, no errors. OLI03.1 CI and CodeQL green. Content review, complete interaction, artwork and publication gates remain open.

> Oligarch OLI03.1 (2026-12-07): [2D board contract and presentation candidate](docs/activities/oligarch/OLI03_CHECKPOINT_1.md). OLI02.4B CI green; Owner reports four local emulator tests passed. Public compact topology, local board geometry, isolated first command surface. No installed module or publication; city edition, complete UX and hosted gates pending.

> Oligarch OLI02.4B (2026-12-07): [bounded projections and emulator acceptance](docs/activities/oligarch/OLI02_CHECKPOINT_4B.md). Lossless compact private offers; 293 isolated tests passed. Four opt-in real-provider cases await local emulator execution. No production registration/publication.

> Oligarch OLI02.4A (2026-12-07): [financial archive and wire-budget acceptance candidate](docs/activities/oligarch/OLI02_CHECKPOINT_4A.md). Cumulative with 3B; 290 isolated tests passed. Full ActivityHost, emulator and hosted gates pending. No production publication.

> Oligarch OLI02.3B (2026-12-07): [shared handoff adoption](docs/activities/oligarch/OLI02_CHECKPOINT_3B.md). ADR 0018 merged in #375; adapter preserves clock mode and economic state, clears predecessor-private offers. 285 isolated checks passed; full checkout, emulator and browser gates remain pending. No production registration/publication.

> Oligarch OLI02.3A (2026-12-07): [retirement, history ACL and ADR 0016 adoption](docs/activities/oligarch/OLI02_CHECKPOINT_3A.md). Read-only retired-seat notebook hook; safe handoff preparation only. Actual host tests, locked Ruff and new CI pending; no installed module, publication or shared realtime changes.

> Shared active-seat lifecycle candidate (2026-12-07): [ADR 0018](docs/adr/0018-active-seat-lifecycle.md). Independent shared SDK PR: monotone retirement and consented active-seat handoff, scoped admission and optional absent-controller policy. Direct policy checks passed; full checkout, emulator and browser acceptance pending. No game publication or production change.

> Reliable command delivery candidate (2026-12-06): [design and acceptance](docs/RELIABLE_GAME_COMMANDS.md). Extend PR #358 rather than create a duplicate harness. Bounded exact-ID retry in the two production command paths; real browser dispatcher and automatic reentry checks in the existing synthetic protocol harness. Grafana dashboard is importable, not yet installed in Cloud. Full checkout CI and six-client run remain required.

> Multiplayer Test Harness R01 (2026-12-06): [local developer tool and acceptance gates](docs/MULTIPLAYER_TEST_HARNESS.md). Six isolated Chromium protocol clients against the real SamePlace ASGI composition, synthetic transactional storage and real media signaling. Opt-in scenario suite; quick policy and fixture tests in CI. Full integration, locked Ruff, actual Next.js/AV and hosted acceptance remain pending. No production changes.

> Preferans scene continuity R02 (2026-12-06): [ADR 0017](docs/adr/0017-preferans-scene-continuity.md). Incremental candidate over ADR 0016; correct R01 Cyrillic/format findings, retain safe table appearance in rematch and reconnect, gate initial/resumed entry, prevent resurrection of missing ephemeral preparation. Full repository CI, locked Ruff and actual multi-client acceptance pending.

> Direct Preferans entry candidate (2026-12-06): [ADR 0016](docs/adr/0016-preferans-direct-entry.md). New addressed invitations prepare in the lounge; server switches presence/media only after the existing atomic start. Client waits for a fresh authorized presentation. Static source review and focused isolated checks only; full checkout CI and real multi-user AV acceptance are pending. No deployment or production change.

> Firestore efficiency candidate (2026-12-05), pinned base `94dea5df146272e71edf432f97e99ae7d185fa9a`: see [implementation and acceptance gates](docs/FIRESTORE_EFFICIENCY_STANDARD.md). No production changes. Full CI, emulator and hosted acceptance pending.

> **Current handoff (2026-11-30): SP06 and SP07 merged; SP07.1 candidate.** Verified main `8479b689f64700fa03b7eed40c157b003d9f28b1` (PR #333). Read [SP07.1](docs/SP07_1_CATALOGUE.md) for current policy, implementation, tests and first private three-player/observer acceptance. Historical revision/status/roadmap counts below are retained as history. SP08 remains next only after the SP07.1 gate.

**Revision:** 5.8 (continuation candidate) | **Date:** 2026-11-29 | **Scope:** SamePlace only

**Status:** SP01–SP05.7 MERGED; partial SP05.8 UI candidate. Hosted regression and filter acceptance pending.

Canonical path: `portfolio/sameplace/SESSION_NOTES.md`.

Requirements: [SAMEPLACE_FULL_TECHNICAL_SPECIFICATION.ru.md](docs/SAMEPLACE_FULL_TECHNICAL_SPECIFICATION.ru.md) (SP-TRS-001, 1.0-draft, 2026-11-27). The document is already committed in SP01. The Owner's latest explicit decisions override earlier proposals; record any approved requirements change in the specification and an ADR, not only in this log.

## SP05.8 — PR #327 security review correction

- Pinned PR head `0801a1203c7915a6b55e8e58564ad763fa0daa7b`. CodeQL alert 14 (`js/xss-through-dom`) reports the local backdrop video probe. Published rule tracks file inputs through object URLs; the reviewed native media path has no demonstrated HTML execution. Full private alert trace unavailable.
- Extract one local backdrop trust boundary: exact MIME, byte and signature checks, normalized Blob, stored-record validation, canonical same-origin object URLs with URI-context encoding, inert media-only sinks, bounded storage reads and URL cleanup. No raw CSS URL interpolation; prevent stale account/room asset display. No suppression, shared upload, paid provider, new dependency or legacy edits.
- Eight new Node security cases and five existing quality cases passed in the isolated compiled module; strict ES5 module typecheck and TSX syntax pass. Real Chromium smoke blocked by environment policy. Full host CI, real-browser smoke and fresh CodeQL scan remain gates for this same PR; see SP05_8_CONTINUATION.md for limits. No remote writes or production changes.

## SP05.8 — continuation candidate

- Based on branch `3342a3efc6746db352b0c8bbe24e658b6e940958`; continue existing `feat/sameplace-calendar-notebook-ui`, one final PR. Existing calendar and notebook work preserved.
- Latest Owner decision: keep chat retention and quotas; no permanent chat. AI requires explicit paid-usage activation and no automatic transcript transfer. Resource saving uses hysteresis; never expose original camera automatically.
- Candidate adds bounded creator mail/assistant ports, circle invitation selection, off-room editing and capacity admission fence, shared activity catalogue, stage objects, local backgrounds and quality monitor. No live provider or production acceptance. See SP05_8_CONTINUATION.md for limitations and tests.
- PlaceNode V1 and scoped feed implemented as a candidate. Still open: shared media storage if approved; photorealistic assets and visual acceptance; two-account asymmetric media regression. Do not merge as a completed SP05.8 without resolving these requirements. SP06 remains next numbered stage.

## SP05.8 — historical partial UI candidate

- Verified main `15ffb7f4eec90ccc4018dc8598bb0a977a729d20` (SP05.7 merged). Candidate branch `feat/sameplace-calendar-notebook-ui`.
- Calendar three-month view, selected-date creation, contact notebook pagination, profile scope notice, platform administration navigation, scene-relative EXIT, compact room controls. No server changes. Manual chat cleanup UI removed; 30-day server retention remains and must not be represented as permanent history.
- Remaining requested work and architecture gates: [SP05_8_NEXT_SCOPE.md](docs/SP05_8_NEXT_SCOPE.md). Do not mark SP05.8 complete or merge as final without Owner review. Full CI and hosted UAT pending.

## SP05.7 — historical handoff

- Verified main: `7b8b2fa33cd85494aba794488a68dee7d47de15a` (SP05.6 merged). Candidate branch `feat/sameplace-social-experience`.
- Approved: eight themed creation templates, scoped client background effects, Calendar V1, friend scrapbook, profile skills, Owner quota exemption, archive controls. See ADR 0013 and CALENDAR_PLAN.md. Model/vendor preparation and full CI required before commit; real browser inference and two-account UAT before merge/release. No new paid infrastructure or production settings.
- Prior successful two-account media is not evidence for this candidate. Keep the unresolved asymmetric connection case as a regression gate. SP06 is the next numbered stage.

## SP05.6 — historical handoff

- Verified main: `10fbf16b2d801f064e7d0a07c198dcd3bf86e08a` (SP05.5 merged). Candidate branch `feat/sameplace-room-templates`, archive `sameplace-sp05-6-room-templates-r01.zip`.
- See ADR 0012 and the SP05.6 acceptance section. Two-user media worked previously but the newly created room has an unresolved asymmetric connection failure; investigate the visible error after deployment.
- Full local CI, CodeQL and private hosted acceptance are required before SP06. No paid services, production flag changes or new dependencies.

## SP05.5 — historical handoff

- Verified main: `50dc56172d7c4fd1e7402211a692d99087ffcfb1` (SP05.4 merged). Candidate branch `feat/sameplace-modern-nostalgia`, archive `sameplace-sp05-5-modern-nostalgia-r01.zip`.
- Approved Modern Nostalgia, postcard dialogs, envelope messages and Polaroid presentation; context-specific project navigation; room access with existing roster disclosure boundary; scene-relative EXIT; muted shared appearance and personal browser override; window/Polaroid presentations; local UI and WebRTC FPS.
- New scene fields are optional on stored version-one scenes; existing permissions, media signalling and capacity unchanged. No new infrastructure or production flags. Photo greeting template is reserved for future special events; no events generated. Future World Map is a separate planned design, not shipped.
- Run full CI and repeat real two-user audio/video. Inspect VALIDATION.md for actual isolated tests. SP06 remains next numbered stage.

## SP05.4 — historical handoff

- Verified main: `83000bd17dedd7d324ea4e7e800404d55557514d` (SP05.3 merged). Owner reports successful two-account admission, bilateral friendship and actual two-way voice/video, including track toggles. No higher capacity or cross-network claims.
- Candidate: `sameplace-sp05-4-living-memories-r02.zip`, branch `feat/sameplace-living-memories`. Living Memories / Vintage Postcards, fixed navigation, room-scoped names and portraits, landscape cards, media entry switches and fixed aspect-ratio video tiles. No deployment or paid configuration changes.
- Run full CI, CodeQL and repeat the two-device acceptance. Check `VALIDATION.md` in the candidate for exact local evidence and limitations. SP06 remains the next numbered stage after SP05.4 acceptance. This adds a stabilization PR, not a new game engine.

## 1. Resume here (historical SP05.3)

- **Last inspected main:** `e4e307f472da57d9ec698de5cca9f308382efa07` (SP05.2 merge verified by GitHub). Legacy freeze source remains `1e76eaa4c0ba58ceed0e5b5615917a6ee229f777`; do not regenerate.
- **Last merged SamePlace PR:** SP05.2 at `e4e307f472da57d9ec698de5cca9f308382efa07`. Friendship established and local camera visible in the hosted pilot; actual room access failure on second account has not been reproduced.
- **Current candidate:** SP05.3 r01 `sameplace-sp05-3-room-entry-media-ux-r01.zip`, branch `fix/sameplace-room-entry-media-ux`. Exact clean main; full CI, invitation recovery and two-device media acceptance before SP06.
- **Current evidence:** see candidate VALIDATION.md and UX_ACCEPTANCE. Existing friendship and single-device camera were reported by Owner. Full host CI, actual visual acceptance, Firebase invitation acceptance on the second account and two-way media remain open.
- **Plan:** 10 numbered stages plus SP05.1–SP05.3 stabilization (13 PRs, 60 planned logical commits: 4+5+5+5+4+5+5+4+5+6+4+4+4). Planning estimate, not an enforced count. Documentation is included in each PR; no separate documentation-only scaffold PR. One implementation branch and ZIP candidate at a time.
- **Production:** no public release before SP10. The Owner manually enabled the private hosted pilot after SP05; preserve scoped admission, do not alter production flags or billing in this candidate. Do not disable or modify legacy Preferans, existing site features, or cloud billing to make SamePlace work.

## 2. Non-negotiable constraints

1. Room-first modular monolith inside the existing portfolio host. All user-facing SamePlace links stay under `/portfolio/sameplace`; `/api/sameplace` is its independent API namespace. Stable IDs and room links survive renaming, locale changes, and activity changes.
2. Legacy `portfolio/preferans/` is frozen. Copy/extract a new independent, versioned engine and adapter from the approved snapshot, preserve attribution and rules, never import legacy internals at runtime or modify old data. Preserve legacy route, API, tests, grants and behavior. Original history stays in legacy. New engine development is independent.
3. Reuse verified Firebase identity, not unconditional global access. Creator approval is Owner-controlled; room membership can be obtained via a valid room-scoped invitation without a global project grant. No privileges in other rooms or portfolio apps. Server authorization for HTTP, direct Render requests and WebSocket; private game projections only. Firestore browser access remains deny-all.
4. Maximum three owned rooms per approved creator; configurable capacity up to ten, reduced to verified free media capacity. Owner controls global admission. Private rooms only initially. Permanent room, optional meeting, multiple paused activities, one active activity per room initially; one active playing seat per human across rooms. All humans vote on voluntary pause; technical pause and recovery do not require the disconnected actor. Never discard paused games to save resources.
5. Role separation: Owner, room owner/chief architect, architect, moderator, DJ, activity organizer, module-defined game master, player and spectator. No automatic hidden-information access for administrators. Safe bot replacement at a module-defined boundary; score stays with seat; mixed sessions excluded from primary human rankings. Local and global rankings. No legacy history import.
6. Russian-only initial application UI; future localization scoped to SamePlace and each activity. No global locale changes. Localized source/resource filenames use `.ru.` (e.g. `messages.ru.json`); stable codes/IDs in English. See section 4 for documentation language policy.
7. Five initial scenes: old apartment, by the garage, Zhdanovsky beach in Zaporizhzhia (mat), Soviet 1990s kindergarten decorative metal boat near group pavilion, card club. No dacha or cafe. Data-driven scene/editor, reusable templates, 2–4 genuine variants where applicable. Music controller survives game/skin switches. Vega MP-122S + 50U-122S: two blocks only; Radiotehnika S-50 speakers. Spring/Vesna-212S-4 and other approved skins. Source/license verification before distribution. Background ambience is optional, not a release blocker unless explicitly approved.
8. Friends and invitations, favourites, room-only audience, presence privacy (online, location/activity, last-seen visibility); chat retention 30 days; bounded physical cleanup without billed TTL. Call friends from room with recipient selection, permanent link and a waiting message. SMS/email adapters are disabled or mock-only initially, never claim delivery; no real dispatch or cost. Internal notification/share copy when implemented.
9. Strict additional infrastructure cost GBP 0. No billing upgrade, paid credentials/services, automatic overage or hidden recurring jobs. Use existing Firestore/Render/Vercel where verified, isolate dev/preview, keep RAG stable. WebSocket event delivery and ephemeral presence avoid continuous DB polling. Owner reports PR22 incident resolved; actual current usage remains to be measured. P2P-first replaceable media provider; no mandatory camera, no remote unmute, no paid TURN/SFU without explicit change to budget. Reduce effective capacity if free video capacity cannot be validated.
10. Public rooms, commerce, external code uploads, simultaneous active activities per room and 3D worlds are future capabilities, not immediate implementation. Room/account entitlements and module version/capability contracts must allow future extension. Domino rules require separate Owner-approved module requirements before actual gameplay; no invented rules or fake playable module.

## 3. Verified host integration inventory

Source links below use the inspected immutable commit; repeat inspection at the start of each PR against the actual new base.

| Area | Evidence / implementation consequence |
|---|---|
| Portfolio registry | `portfolio/catalog/registry.json`; `scripts/check-portfolio-registry.mjs` rejects any unregistered direct project directory and requires project.json, README files for project/frontend/backend/tests and a host demo page. Merely saving this file or the specification under an unregistered directory can fail repo checks. Commit both in SP01 together with registration and scaffold; do not weaken the guard. |
| Frontend | `frontend/tsconfig.json` defines public aliases; `frontend/scripts/link-portfolio-deps.mjs` creates per-project node_modules links from one host npm install (Windows junction supported). `scripts/check-registered-project-boundaries.mjs` checks registered frontend source, relative imports confined to frontend/src, CSS Modules only, no global CSS escape. Add SamePlace through public entrypoint; test aliases and additional dependency edges rather than bypassing existing checks. |
| Backend | `backend/pyproject.toml` uses editable local uv packages, explicit pytest paths; `backend/uv.lock` and `backend/Dockerfile` must include SamePlace and any independently packaged engine before frozen uv sync. `backend/app/main.py` mounts project routers with host-owned auth adapters. No application imports from RAG or legacy internal modules. |
| Access | `backend/app/security/firebase_identity.py` verifies tokens and Lab admission; `backend/app/security/project_grants.py` has uncached project grants; `frontend/lib/portfolio-lab/project-access-server.ts` uses Lab session/project access. A generic existing guard cannot simply be applied to room-only guests without testing bootstrap. Build explicit SamePlace-specific access/redeem boundary with fail-closed checks; do not relax shared admission policies. |
| Firestore | `infra/firebase/firestore.rules` denies all direct client reads/writes; server Admin SDK needs object-level checks. Keep namespace distinct from `preferans_*` and Lab control plane. Test Emulator with synthetic identities; never use production data to prove correctness. |
| Realtime | Legacy has a single-process seat-based hub, bounded presence leases, versioned authorized projections and fallback. Reuse design lessons, not imports. New connection belongs to a room member, not a seat. One active socket per client context, no DB writes for ping/mouse/AV signalling; durable transactions for authoritative actions. |
| CI | `.github/workflows/ci.yml` has project/backend/frontend/rag/docker jobs. `task ci` uses `scripts/run-ci.mjs`: repo, config, wizard, deployment, backend, frontend, RAG, Docker. Taskfile contains explicit Ruff/compile paths; pytest paths in pyproject. Include new code/test paths, Docker, lock files, Playwright, new architecture/security gates. Preserve existing checks. |
| Cyrillic policy | `scripts/check-no-raw-cyrillic.mjs` scans tracked and new non-ignored files; accepts filenames containing `.ru.` or ending `.ru`. Use English `SESSION_NOTES.md` and technical docs; `.ru.md` for Russian requirements and `.ru.json` for localized dictionaries. No broad exception or repository-wide locale changes. |
| Legacy integration | `frontend/app/portfolio/preferans/page.tsx`, host `backend/app/security/preferans_access.py`, `portfolio/preferans/`, legacy E2E and media/realtime/config surface need freeze inventory or compatibility coverage. Distinguish immutable files from shared host interfaces which may receive additive changes. |

## 4. Mandatory documentation policy (English)

**All ongoing engineering documentation must be written in English**, including this session log, README files, architecture documentation, ADRs, API/event contracts, module developer guide, data model, operations and test evidence, PR descriptions, commit messages, technical comments/docstrings, identifiers and changelogs. Use concise, accurate English, GitHub Markdown (UTF-8, LF), ASCII filenames, relative links and stable requirement/test IDs. Use diagrams (Mermaid where useful), concrete examples and reproducible commands. Keep documentation with the implementation in the same PR; stale or missing documentation is a review defect.

The original Russian product/technical requirements file `docs/SAMEPLACE_FULL_TECHNICAL_SPECIFICATION.ru.md` remains the canonical Owner-facing requirements baseline. Russian initial UI strings, game rules/user help in Russian and translations are allowed/required in explicitly localized `.ru.*` files. Do not translate or replace the canonical requirements without Owner approval. The latest English documentation requirement overrides the illustrative `.ru.md` names for engineering documents in specification section 23.2. This language policy applies to SamePlace only, not the website or legacy modules. No personal names in project documentation; use Owner and synthetic actor IDs.

Maintain the following set incrementally, not as empty files created for their own sake:

| File (relative to SamePlace) | Initial PR | Maintenance responsibility |
|---|---|---|
| `README.md`, `frontend/README.md`, `backend/README.md`, `tests/README.md` | SP01 | Build/run/test commands and module boundaries |
| `docs/ARCHITECTURE.md`, `docs/DEVELOPMENT_PLAN.md`, `docs/TEST_STRATEGY.md` | SP01 | System context, dependencies, plan, test matrix and gates |
| `docs/LOCALIZATION.md`, `docs/adr/0001-*.md` onward | SP01 | Locale scope, decision context, alternatives, consequences, status |
| `docs/DOMAIN_MODEL.md`, `docs/SECURITY_AND_PERMISSIONS.md`, `docs/API_CONTRACT.md` | SP02 | Entities, ownership, state invariants, error codes, role and object permission matrix |
| `docs/REALTIME_AND_MEDIA.md`, `docs/RESOURCE_BUDGET.md` | SP03 | Protocol, lifecycle, quotas, degradation, measurements, no paid fallback |
| `docs/INTERIOR_ENGINE.md`, `docs/ASSET_LICENSES.md` | SP04 | Scene schema, anchors, variants, editor, provenance and audio permissions |
| `docs/ACTIVITY_SDK.md`, `docs/STATE_COMPATIBILITY.md` | SP06 | Module manifest, commands, projections, capability/version contract, lifecycle, migrations |
| `docs/PREFERANS_MIGRATION.md` | SP07 | Frozen source provenance, copied code inventory, differential test evidence, rules deviations (none without approval) |
| `docs/MEDIA_OPERATIONS.md` | SP05 | Consent, NAT tests, device capacity, moderation and provider limitations |
| `docs/BOT_POLICY.md` | SP08 | Legal inputs, safe substitution, scheduling and ranking eligibility |
| `docs/activities/domino/` | SP09 | Module architecture, Owner-approved rules reference, tests and limitations |
| `docs/RELEASE_RUNBOOK.md`, `docs/ACCEPTANCE_EVIDENCE.md`, `CHANGELOG.md` | SP10 (evidence and changelog earlier as applicable) | Release, rollback, verification, open gaps |
| `SESSION_NOTES.md` | SP01 | Update in every candidate ZIP, including corrections and merge verification |

ADR format: decision ID, date, status, context, alternatives, decision, consequences, validation, supersedes/superseded-by. Link existing decisions rather than duplicate them. API/event schema is the authoritative machine-readable contract; docs explain behavior, errors and versioning. Tests and docs reference SP-UC/T-IDs from the Russian specification. Keep a coverage matrix with `PASS`, `FAIL`, `NOT RUN`, `BLOCKED`, `NOT APPLICABLE` and concrete evidence. Do not claim full coverage just because a test file exists.

## 5. Sequential PR roadmap and logical commits

PR IDs are internal (`SP01`–`SP10`), not GitHub PR numbers. Plan is a dependency-ordered sequence, not a promise that every PR fits a particular token count. A logical commit includes its relevant tests and docs. Candidate final integration must be green; ideally every commit builds independently. Commit subjects below are proposed and must reflect actual changes; use emoji + conventional commit format when delivering the real ZIP. Never add an empty commit solely to meet the count.

### SP01 — Foundation, freeze, and host integration (4 commits)

Branch: `feat/sameplace-foundation`. Depends on approved legacy SHA and Owner authorization. No user-facing activation.

1. `feat(sameplace): register isolated application foundation` — registry/manifest, buildable private entrypoints, existing Lab guard, independent editable package, lock/Docker, alias, scoped RU shell and required README scaffold.
2. `feat(sameplace): define versioned activity and locale contracts` — validated manifest metadata, future locale tags, synthetic examples and translation/authorization tests; no playable module.
3. `test(sameplace): enforce legacy freeze and CI integration` — pinned inventory, negative Git tests, boundary and host integration checks, project ESLint, Taskfile/CI and disabled-page Playwright smoke.
4. `docs(sameplace): record requirements and SP01 handoff` — original Russian specification, English session ledger, architecture/localization/test plan/ADRs and evidence.

Exit: flag off by default, registry/hygiene/CI green, old route/API/results intact, negative freeze and boundary tests, no accidental global CSS/locale or secret changes. T-001, 062–063, 069, 077–078, 085 (as applicable to scope). Freeze must compare additions/deletions/renames as well as contents, and cover legacy-specific host adapters/tests/assets. Shared host files get compatibility tests, not a blanket hash lock. Do not freeze or format the legacy directory indiscriminately. Candidate becomes next base only after verified merge.

### SP02 — Identity, room access, ownership (5 commits)

Branch: `feat/sameplace-room-core`. Depends on SP01.

1. `feat(sameplace): define durable room and membership domain` — typed entities, stable slug mappings, versioned records and transaction ports; creator approval, capacity and ownership counters.
2. `feat(sameplace): implement scoped identity and invitation redemption` — host identity adapter, invite binding/expiry/replay, authenticated bootstrap, no privilege expansion or global bypass.
3. `feat(sameplace): implement room ownership and admission policies` — create/list/join, roles, transfer, archive/restore, concurrency and durable membership, global cap contracts.
4. `feat(sameplace): expose authorized room routes and management UI` — permanent links, invite links, management menus, private discovery; protected HTTP/BFF and direct backend.
5. `test(sameplace): verify authorization and transactional room invariants` — Emulator and negative tests, audit, revocation contract, API/domain docs.

Exit: room-only new guest cannot see any other project/room, fourth room denied even in races, owner absent entry works, archive/restore preserves data, single owner transfer. T-002–014, 069–072, 082. Full active presence/capacity race verification continues in SP03. Do not use production invitation delivery.

### SP03 — Realtime room shell and social features (5 commits)

Branch: `feat/sameplace-social-realtime`. Depends on SP02.

1. `feat(sameplace): establish room-scoped realtime transport` — verified member tickets, connection lease, reauth/revoke, ordered event versions, bounded fallback, recovery and quota guard; one socket independent of game seats.
2. `feat(sameplace): implement meetings and presence privacy` — durable room vs ephemeral meeting/connection, global concurrent admission, one identity counted once, idle cleanup, friend requests and favourites, privacy-filtered projections.
3. `feat(sameplace): implement chat and room notifications` — 30-day expiry and bounded cleanup, safe text, cursor paging, internal notice, recipient selector, SMS/email stubs and share copy, no delivery side effects.
4. `feat(sameplace): build persistent room shell and location invitations` — common menus, participant layout 2/3/4/5–10, spectators separately, accept/decline, mobile-ready shell, placeholders explicitly labelled.
5. `test(sameplace): verify realtime recovery and social privacy` — WS security, race/restart, fallback budget, multi-tab, privacy leak tests, local/Emulator and protocol evidence.

Exit: friends meet without Owner, no poll storm when empty/healthy, privacy checked on every audience projection, invitations do not auto-seat. T-013–025, 051, 062–063, 070–076, 081–082. Real provider usage still measured later; no paid metrics.

### SP04 — Data-driven interiors and persistent music (5 commits)

Branch: `feat/sameplace-interiors-music`. Depends on SP03.

1. `feat(sameplace): define scene and layout registries` — separate scene geometry, semantic anchors, surface, layout presets, modular assets and versioned templates.
2. `feat(sameplace): add initial room scenes and licensed asset variants` — five specified scenes, 2–4 real variants where applicable, source/rights registry, beach mat and boat deck, no unlicensed asset distribution; unresolved assets explicitly blocked, never claim completed visuals.
3. `feat(sameplace): implement shared room decoration editor` — move/scale/rotate/replace, draft/publish, reusable templates, revision conflict, local preferences.
4. `feat(sameplace): implement shared music and replaceable player skins` — DJ, room/local audio policy, radio/recorded source distinction, autoplay, individual volume; two-block Vega plus S-50, Spring/Vesna and approved variants; no server audio rebroadcast.
5. `test(sameplace): verify scene persistence and media independence` — scene conflicts, asset rights, touch controls, state synchronization and audio continuity; English technical docs.

Exit: scene can be changed without changing game rules; music controller independent of skin. T-047–056, 061, 080, 084–085 (game-switch cases verified in SP07). Actual stream availability/rights are a gate, not an assumed fact.

### SP05 — Room-wide voice and video (4 commits)

Branch: `feat/sameplace-room-media`. Depends on SP03/SP04; independent of SDK and games. Activity continuity verified in SP06/SP07.

1. `feat(sameplace): implement replaceable room media provider` — interface and P2P signalling, room/location channels, bounded peer lifecycle, no paid fallback.
2. `feat(sameplace): implement media consent and moderation controls` — camera/mic user gesture, explicit mute/kick/ban, privacy, track cleanup, no remote unmute; document P2P enforcement limits.
3. `feat(sameplace): integrate responsive media participant tiles` — replace static avatars, mobile policies, device selection, location transitions, separate music volume.
4. `test(sameplace): establish free media capacity and failure behavior` — mock automation plus real-network/device acceptance protocol, NAT and bandwidth tests, verified effective cap, zero-cost evidence. If real evidence unavailable, keep media disabled and mark release blocker, never claim ten supported.

Exit: T-054, 057–061, 080, 085; media controller survives scene/skin changes; actual game-switch proof follows SP06/SP07; failure does not break Room Core. Production capacity needs actual measurements and Owner authorization.

### SP05.1 — Retro UX, navigation and social discovery (5 commits)

Branch: `feat/sameplace-ux-social-discovery`. Depends on SP05. Separate Places, Friends and Workshop; add room-owned full-width scene, compact media toolbar and inspector. Existing authorized, consenting project participants are searchable by name/nickname or exact verified email, with bilateral friend requests and direct room invitations. Preserve targeted bootstrap links, scoped access and private membership. See ADR 0007 and UX_ACCEPTANCE. Full CI and actual two-user acceptance before SP06; no paid changes.

### SP05.2 — Company and retro shell refinement (5 commits)

- Grant-backed discovery including accounts that have never opened SamePlace; no raw email or UID in directory projections; preserve existing access boundaries.
- Cold-account friendship requests, first 20 cards and pagination, contact-specific privacy and actual owner room access actions.
- Black project top bar, distinct pin logo, profile and notification tabs, company cards and responsive hi-fi palette.
- Workshop creation preview and central scene editor; existing designer role controls furniture and publication; statistics placeholder.
- Security, localization, integration tests and private UAT. No paid infrastructure, no changes to the frozen original game.

### SP05.3 — Room entry and full-viewport media UX (4 commits)

- Make pending room invitations and actual access visibly distinct; allow recipient acceptance from the catalogue and denied-room screen, preserving consent and membership checks.
- Match host brand and compact navigation; rename tabs, use landscape room cards, and preserve profile/account separation.
- Move media status and controls to a collapsible icon rail, offer entry-time opt-in capture, and fit video frames without cropping.
- Update acceptance and test invitation lifecycle, actual two-device media, and responsive visual layout. Do not proceed to SP06 with unresolved admission or media failures.

### SP06 — Activity SDK and authoritative game lifecycle (5 commits)

Branch: `feat/sameplace-activity-host`. Depends on SP05 (room media is independently feature-gated). This precedes full Preferans adaptation deliberately so its host contract can be tested independently.

1. `feat(sameplace): define versioned activity SDK and registry` — manifest/capabilities, independent modules, user/room entitlements, schema/version pin, public/private projections, static trusted module registry.
2. `feat(sameplace): implement activity state machine and seat locks` — create/configure/readiness/start, one active slot per room and global human lock, reservations, spectator role and organizer/game-master distinction.
3. `feat(sameplace): implement pause resume and recovery transactions` — unanimous voluntary pause, technical pause, frozen timers, immutable snapshot, idempotent actions, crash after commit, distinct activity IDs, no data deletion.
4. `feat(sameplace): implement activity shell and result lifecycle` — lazy module loading/unmount, activity submenu, repeat, result finalization and history/ranking infrastructure; explicit module authorization and capability guards.
5. `test(sameplace): exercise SDK with deterministic test activities` — small test-only module(s), never advertised as real games; concurrent commands, stale versions, reconnect, two independent paused activities, contract tests, SDK docs.

Exit: generic lifecycle works without importing any legacy or Preferans-specific domain; room shell not coupled to a test activity; no bogus public game. T-026–035, 038–045, 064, 066–068, 070–073 as generic contracts; Preferans-specific proof deferred SP07 and bot-specific SP08. Document chosen SDK minimalism and version compatibility strategy.

### SP07 — Independent Preferans engine and real integration (6 commits)

Branch: `feat/sameplace-preferans-engine`. Depends on SP06 and the approved freeze source. Highest regression risk; one cohesive PR with two internal checkpoints.

1. `refactor(sameplace): extract independent preferans engine from frozen source` — new package namespace, source provenance, pure domain/rules/scoring/codec, no live legacy imports or writes; no rule invention.
2. `test(sameplace): establish preferans differential and golden scenarios` — reproduce approved source cases including recent PR changes, scoring, auction, misere, passout, undo/claims, private projections; exact recorded reference inputs and deterministic outputs; compare test-only fixtures or pinned reference in isolated harness, not a production dependency.
3. `feat(sameplace): adapt preferans commands and state to activity SDK` — independent state namespace, versioned rule snapshots, timer/pause adapters, transactions, legal moves, actor views.
4. `feat(sameplace): integrate preferans table and localized game controls` — adapt existing UI into room shell, own perspective, same visual/interaction rules, module submenu, mobile touch, safe guest projections.
5. `feat(sameplace): integrate preferans session results and room continuity` — readiness/seat swaps, observers, repeated game, pause/rejoin after restart, history/ranking idempotency, room-level media continuity; no historical import.
6. `test(sameplace): verify full preferans parity and legacy isolation` — differential, Emulator, three players plus guest, mobile desktop, restart, old project smoke and freeze; document remaining UAT gaps.

Internal stop after commits 1–2: engine package and differential tests must be coherent before UI integration. Stop after commits 3–4: exercise real adapter and privacy before final scoring/history. Split into SP07A/SP07B only if context, source availability, diff size or failing integration prevents safe completion; do not merge a broken engine. Exit: original remains identical; new module provides verified parity and independent activity lifecycle. T-026–035, 039–046, 054, 061, 064, 068–073, 077–078, 083. Bot-specific cases remain SP08. Any known rule ambiguity blocks affected behavior until Owner clarification.

### SP08 — Virtual players and safe substitution (4 commits)

Branch: `feat/sameplace-virtual-players`. Depends on SP07.

1. `feat(sameplace): define bounded bot actor and substitution contract` — legal actor projection, deterministic scheduling, deadline/cancellation, no AI API or hidden information.
2. `feat(sameplace): implement preferans bot strategy` — validated legal choices, bounded CPU, testable seeded behavior, difficulty only where meaningful and approved; no human identity impersonation.
3. `feat(sameplace): support reserved seats and consensual bot substitution` — technical pause recovery, replace at safe round boundary, occupancy audit, score stays with seat, mixed session unrated.
4. `test(sameplace): verify bot legality recovery and ranking exclusion` — legal moves, information isolation, restart, fairness, CPU and mixed rankings; English bot documentation.

Exit: T-027, 032, 036–038, 045, 083, 085; manual/automated play evidence, no automatic substitute without agreed procedure.

### SP09 — Domino: second independent module (4 commits)

Branch: `feat/sameplace-domino`. Depends on SP05–SP08 and a separate Owner-approved Domino rules specification. If rules are missing, stop this PR; no invention of scoring, team rules or player counts.

1. `feat(sameplace): implement approved domino domain and rules` — independent engine, legal moves, scoring, projections, saved state; deterministic tests.
2. `feat(sameplace): implement domino activity adapter and table` — module manifest, assets/layout, localized menus, capabilities, accessible touch UI.
3. `feat(sameplace): integrate domino templates and game switching` — catalog and session config, pause Preferans / play Domino / resume, observer privacy, entitlement and result handling according to declared capabilities.
4. `test(sameplace): verify second module isolation and interoperability` — no changes to Preferans engine or core rules needed to add Domino; architecture and repeated switching tests, rule evidence.

Exit: T-034–035, 041, 047, 054, 064–068, 072–073, 080, 084–085. If SDK needs a truly generic correction, document ADR, compatibility and explicit regression tests rather than pretending zero change; no Domino-specific core conditions or Preferans engine changes.

### SP10 — Release hardening and acceptance (4 commits)

Branch: `feat/sameplace-release-hardening`. Depends on all prior PRs and all outstanding release evidence.

1. `test(sameplace): complete security and cross-project regression coverage` — trace all 85 T-IDs, threat model, revoked access, data isolation, original site and frozen Preferans checks, restart/rollback drills.
2. `perf(sameplace): validate resource budgets and lifecycle cleanup` — 15–30 min then 1h and 6/8h within verified quota; 20 switches, memory/CPU, p95, DB reads/writes, RAG contention, media limits; never spend paid quota or fabricate metrics.
3. `fix(sameplace): resolve mobile and end-to-end acceptance defects` — actual phones/tablets/desktops, touch, layout, radio rights, room controls, missing locale keys, accessibility, user acceptance.
4. `docs(sameplace): finalize release evidence and operations runbook` — all gates, changelog, compatibility, emergency disable/rollback, deployment instructions; enable flags only with separate explicit Owner approval after acceptance.

Exit: all applicable T-001–085 evidenced, full local and hosted CI, actual cloud capacity/zero-cost and UAT gates, release decision explicit. If any mandatory evidence missing, status BLOCKED/NOT RUN, do not declare v1.0 or activate paid/provider settings. Merged hardening code with flags off is not a production release.

## 6. PR count rationale and stop rules

The roadmap groups by architectural dependency and risk, not by every UI control. Ten PRs and roughly 46 logical commits are a planning estimate for full private v1.0, including Domino, bots, media, editor and release evidence. A first useful private room/media pilot can start after SP05 (isolated and explicitly authorized); a first closed beta with room and real Preferans is reached at SP07 (subject to gates); it is not full v1.0. Do not add speculative features to fill a planned PR.

No reliable fixed token or LOC limit guarantees context retention. Keep one active PR; maintain a short internal checklist at each logical commit. Before beginning the next checkpoint, verify current diff, changed contracts, failing tests and docs, record continuation state. If the full package cannot be safely reviewed, split only at a buildable dependency boundary; record reason, remaining tasks, and revised count. Never continue with guessed file contents or lost context. Correcting a failed candidate normally stays in the same branch/PR, with a new ZIP revision and explicit correction entry, not a new numbered stage. Never combine freeze/access, new engine extraction and media-provider activation into one giant rewrite. Avoid repetitive micro-PRs for cosmetic tweaks.

## 7. Required per-session / ZIP workflow

1. Read this file, canonical spec sections for the next stage, relevant ADRs and previous evidence. Resolve actual `main` SHA and verify previous merged PR; inspect changed files and latest legacy freeze status. Do not treat chat memory or a previous ZIP as authoritative source. Request Owner confirmation if baseline differs materially or rules are ambiguous; no programming without authorization.
2. Work on the designated fresh branch from verified main. Reconcile uncommitted local docs safely. No production secrets or data, no changes to `main` directly. Preserve protected paths and deny-all Firestore rules. Use small coherent diffs with contract/unit/integration tests first as appropriate. Reuse exact locked dependency versions. Do not silently weaken CI or format frozen legacy files.
3. Complete each planned logical commit, including relevant English docs and acceptance trace. Run focused checks as work proceeds; full `task ci` before delivery where a complete checkout is available. Ensure `CI_CHECKS` is unset (partial CI is not full CI). Include exact tool versions, test commands, environment, pass/fail/skip evidence. If no complete checkout/Emulator or no real browser devices, state that explicitly. Do not mark unchecked boxes.
4. Package a ZIP only after checking all patch anchors and protected file diffs. Name `sameplace-spNN-<scope>-rNN.zip`. Include a manifest with exact base SHA, target branch, file actions/hashes, commit groups and ZIP revision; `README.md` (install/rollback), `apply.ps1`, `verify.ps1` when appropriate, actual new/changed files or deterministic patches, and the updated `portfolio/sameplace/SESSION_NOTES.md`. Include the canonical specification if it must be installed and is not already present; do not overwrite locally edited requirements blindly. No `.env`, real UID/token, private state, node_modules, virtualenv, or production assets without provenance.
5. PowerShell scripts must be Windows-compatible, preflight all file paths/anchors/hash expectations before writes, reject wrong base/branch or conflicting working tree (explicitly permit only exact matching pre-saved documentation when expected), avoid partial application, provide rollback, and fail nonzero on errors. No automatic commit/push/merge, paid config, deployment, migrations or data deletion. Verify no path traversal and no unrelated file changes. Provide concise commands to apply, test, stage exact files and create the logical commits. No broad `git add .` or destructive `git reset --hard` in installers.
6. Every ZIP delivery includes the revised log entry with actual implemented scope, file/contract changes, tests performed, limitations, next action, and status `CANDIDATE` or `VERIFIED_LOCAL` only if evidence supports it. Include branch name, emoji conventional commit messages and PR body in English with `## Summary`, `## Changes`, `## Testing`; include squash subject/body if used. `[x] task ci` only after complete successful run; otherwise `[ ] task ci` with reason. Owner applies candidate and reports tests/merge; do not claim merge in advance.
7. After Owner confirms merge, resolve actual main and PR merge SHA, verify previous candidate is incorporated and tests/status where available. Record `MERGED` with evidence in next log update; if previous tests were not actually verified, record Owner-reported separately. Next ZIP includes prior merge confirmation and new candidate entry. Do not force a separate bookkeeping PR just to mark merge; final SP10 merge/release evidence can be supplied as a final log-only update if needed. Keep release status separate from merged code.

Recommended merge strategy: keep the 4–6 logical review commits on the feature branch; squash merge each completed PR if repository policy/Owner permits. Thus about 46 development commits on branches and 10 integrated commits on main (excluding fixes, rebase or unrelated changes). If retaining every logical commit on main is preferred, use the existing approved repository strategy instead; no automatic policy change.

## 8. Gate definitions

- **PLANNED:** scope only, no candidate.
- **CANDIDATE:** ZIP produced; list actual tests, failed/not-run checks, open defects. Not merged or released.
- **VERIFIED_LOCAL:** exact candidate applied and full `task ci` passed, evidenced by command output or explicitly attributed Owner report; scope-specific gates listed separately.
- **MERGED:** main contains verified PR merge; capture SHA/link and hosted status if available. Does not imply UAT or production release.
- **BLOCKED:** required source, rules, permissions, resources, tests or evidence missing; specify actionable next step.
- **RELEASED:** explicit Owner approval and production activation/verified smoke, all mandatory acceptance gates satisfied. Not inferred from GitHub merge or Vercel status.

Mandatory per-PR common gates: full CI, clean diff, freeze guard, unchanged site/RAG/legacy behavior, scoped i18n, no secrets or paid changes, English documentation updated, reproducible new tests, no unapproved public visibility. Scope gates in section 5 accumulate across PRs. Some end-to-end cases can only be completed after subsequent dependencies; explicitly mark partial coverage, not pass. Require final evidence for all mandatory criteria before release. Use separate dev Firebase/Emulator; do not run test writes against production. Rollback only SamePlace feature or compatible release, preserve durable data and old module decoders. Stop if quota safety uncertain.

## 9. Progress ledger

| PR | Planned commits | Status | Candidate / merge SHA | Evidence / next action |
|---|---:|---|---|---|
| SP01 | 4 | MERGED | `98945bc295e5` | Owner confirmed; main contents verified; Vercel success, full CI log not independently observed |
| SP02 | 5 | MERGED | `e33b71b4e815` | Owner reports full local/hosted CI green; merge verified; Emulator remains open |
| SP03 | 5 | MERGED | `1381cf379cac` | Owner reports merged; raw CI logs not independently observed |
| SP04 | 5 | MERGED | `84f55a821732` | Owner local CI pass; 336 protected blobs; merge verified |
| SP05 | 4 | MERGED | `ff84c7b9a554` | Hosted room and realtime seen; two-user media UAT pending |
| SP05.1 | 5 | MERGED | `d7990be20681` | Discovery required opt-in profile; hosted acceptance blocked |
| SP05.2 | 5 | MERGED | `e4e307f472da` | Friendship and local video reported; second account entry blocked |
| SP05.3 | 4 | CANDIDATE r01 | `e4e307f472da` (base) | Invitation recovery, compact room controls and video layout |
| SP06 | 5 | PLANNED | - | Activity SDK; depends on SP05 |
| SP07 | 6 | PLANNED | - | Independent Preferans; depends on SP06 and frozen source |
| SP08 | 4 | PLANNED | - | Depends on SP07 |
| SP09 | 4 | PLANNED | - | Requires approved Domino rules |
| SP10 | 4 | PLANNED | - | All previous stages and acceptance gates |
| **Total** | **60** | **7 merged** | - | SP05.3 candidate; SP06–SP10 planned |

## 10. Open items (carry forward until evidenced or resolved)

| ID | Item | Owner / gate |
|---|---|---|
| OPEN-01 | Pinned PR42 SHA in SP01; generate and verify actual inventory on apply. Owner to protect freeze guard/manifest and confirm merged baseline. | SP01 |
| OPEN-02 | Verify exact Lab identity/admission bootstrap for room-only guests, invite ownership proof and revocation; avoid generic grant bypass. | SP02 |
| OPEN-03 | Current Firestore usage, actual free quota/Render/Vercel configuration, staging isolation and current provider terms; PR22 resolved per Owner, not independently metered. | SP03, SP05, SP10 |
| OPEN-04 | Licensed scene assets, Vega two-block and S-50 appearance, radio sources/rights. | SP04 |
| OPEN-05 | Full current Preferans source/rules inventory, test parity, package migration boundary and actual three-player/mobile UAT. | SP07 |
| OPEN-06 | NAT and free AV capacity on actual devices; if lower than ten, enforce lower effective cap. No hard no-charge proof means no paid provider activation. | SP05, SP10 |
| OPEN-07 | Concrete Domino rules approved by Owner. | Before SP09 |
| OPEN-08 | Long-run resource budget, complete acceptance matrix and release/rollback evidence. | SP10 |
| OPEN-09 | SamePlace name clearance and commercial hosting/license/privacy requirements. | Future commercial launch; not private development blocker |
| OPEN-10 | SP01 r02 included in merged main; historical failure retained, full post-fix CI log not independently observed. | SP01 merged |

Private UAT checkpoints: after SP05, test room gathering/voice/video without games at `/portfolio/sameplace/rooms` and `/r/<slug>` on an approved isolated environment. See MEDIA_OPERATIONS for two-user instructions, flags and stop conditions. SP06 test-only activity lifecycle; SP07 actual three-player Preferans; SP08 bots; SP09 Domino; SP10 public release. No remote environment is activated by this candidate.

## 11. Session history (append; do not erase past failures)

### 2026-11-27 — planning baseline

- Reviewed canonical local SP-TRS-001 1.0-draft (1,618 lines), requirements and all 85 acceptance criteria; organized stages around actual integration boundaries rather than separate PR for every feature.
- Inspected main at `6745910cd3aeb46551cc8c59cdcf50c9220b3ba0`; legacy notes through PR41. SamePlace not registered; expected notes/spec paths returned not found. Verified existing registry, project and source boundary checks, raw Cyrillic check, host auth adapters, Firestore deny-all rules, uv/pytest and Docker paths, CI job/task structure.
- Planned 10 PRs / 46 logical commits. Moved generic activity lifecycle ahead of real Preferans extraction/integration to avoid room/game coupling; added explicit checkpoint in SP06. Documentation-only PR omitted because unregistered project directory fails current checks. Proposed squash merge per PR only if Owner/repository policy permits.
- Latest requirement: detailed ongoing engineering documentation in English; Russian canonical spec and Russian UI remain localized files, no whole-site localization. This log is English and project-local.
- No code changes, installer, ZIP, remote writes, tests, or production actions. Next: SP01 only after explicit instruction. Before SP01, verify actual main and protect latest approved source; do not assume this observed SHA remains current.

### 2026-11-27 — SP01 / candidate r01 — Foundation, freeze and host integration

- Base main SHA: `1e76eaa4c0ba58ceed0e5b5615917a6ee229f777` (PR42). Branch: `feat/sameplace-foundation`. ZIP: `sameplace-sp01-foundation-r01.zip`. Exact base blobs, payload SHA-256 digests, four commit groups and patch instructions are in the external package manifest.
- Status: CANDIDATE, not merged. Requirements: SP-TRS-001, SP01, T-001, T-062/063, T-069, T-077/078, T-085 (partial coverage only). ADR 0001 and 0002. Canonical Russian specification is preserved byte-for-byte. This ledger is updated in English, original planning history retained.
- Implemented: registered catalog-hidden SamePlace module, independent editable Python package, guarded `/api/sameplace/status` and `/portfolio/sameplace` entrypoints (exact `SAMEPLACE_ENABLED=true` and Lab/project grant required; off by default), scoped Russian dictionary and typed translator with safe fallback/plural/pseudo tests, validated versioned activity manifest metadata with independent locale tags, no runtime plugin loader. Additive host registry, aliases, packaging/lock, Docker, mount, Taskfile and CI. Host-specific authorization remains in a thin host adapter. No room/social/media/game data or actual games implemented.
- Freeze: pin PR42 Git commit, generate `docs/legacy-freeze.json` deterministically from its tree at installation. Protect all legacy-named paths outside SamePlace; compare Git tree, index, working tree, mode and hidden flags; fetch pinned commit for shallow project CI. Shared host compatibility assertions and existing regression tests retained. No legacy files modified, no history migration, no production settings. Review protection for the guard/manifest itself remains Owner responsibility; no remote tag or branch protection created.
- Focused evidence in isolated author environment: Python 3.13.5, Node 22.16.0; `pytest test_activity_manifest.py`: 20 PASS; `pytest test_foundation_api.py`: 9 PASS with a synthetic stand-in for host project-grant module and real candidate adapter/router (not actual Firebase or whole host); `node --test freeze.test.mjs`: 11 PASS using temporary Git repositories; `node --test localization.test.mjs`: 5 PASS using local TypeScript compiler. All 21 replacement anchor counts and eight expected blob SHAs were verified by GitHub read-only calls. Eight installer fixture assertions passed (exact pre-saved docs, rejection of unrelated changes, pinned tree inventory, preflight, rollback, no helper leakage, legacy unchanged and duplicate anchor rejection). Payload hashes, Cyrillic filenames and whitespace were checked. No complete repository clone available. Full Ruff, uv lock check, actual host composition/import tests, project ESLint, Next/Playwright, full RAG/Docker and hosted CI are NOT RUN; run locally. No Emulator/real-device/provider checks in SP01. Test harness and delivery helpers remain outside the repository.
- English documentation: README files, ARCHITECTURE, DEVELOPMENT_PLAN, LOCALIZATION, TEST_STRATEGY and ADRs added; Russian requirements unchanged. No global site localization, no new external dependencies, no paid features.
- Delivery: external `apply.py` / `apply.ps1` validates exact origin/main, permits only unmodified pre-saved docs, checks all anchors, creates branch, writes only manifest-listed files and generated freeze inventory. `ci-no-task.py --format --workers 2` mirrors eight local CI groups and formats only candidate Python paths; `commit-groups.py` stages exact files and creates four logical commits. Actual commit order is adjusted from planning so registry/entrypoints/build inputs are installed atomically; no artificial empty commits. Do not stage helpers or test artifacts.
- Rollback: before merge, keep feature branch for inspection or switch to clean main after safely preserving changes; do not reset or delete unrelated work. After merge, revert SP01 if necessary with SamePlace flag off. No persistent SamePlace data exists at this stage.
- Next: Owner applies r01, checks actual frozen inventory, runs full CI and reviews/merges. Capture exact merge SHA and test evidence in the next candidate update. SP02 must implement room-specific admission instead of loosening shared project grant policy. Do not start SP02 until SP01 merged and verified.

### 2026-11-27 — SP01 / candidate r02 — Host routing test correction

- Owner-reported `uv run --locked python -m pytest`: 1 failed, 1,554 passed, 8 skipped, 1 warning (63.88 s). `test_host_mounts_the_guarded_router` expected a flattened `APIRoute` inside `app.routes` and found zero. No evidence of a production route failure. Starlette TestClient deprecation warning is unrelated.
- Root cause: FastAPI 0.137 changed router inclusion to retain nested router metadata; `router.routes` is an internal implementation detail. Reference: https://fastapi.tiangolo.com/release-notes/#01370. The host dependency declaration already requires FastAPI >=0.138.1.
- Replace brittle inspection with HTTP tests against the actual host app: disabled feature (404, no identity lookup), 401/403/503 authorization propagation, successful 200 response and correct project grant scope with exactly one check, wrong method 405, and legacy route existence via an unsupported method (405, no legacy storage handler). Keep the existing dependency-direction test unchanged. No private FastAPI routing API used. No runtime application, host, dependency, legacy, or infrastructure changes.
- Author validation: six new HTTP cases passed using a synthetic composition host, actual candidate router/guard, mocked grant verification and FastAPI 0.128.2; full host, architecture test and locked dependency behavior must be checked on Owner's checkout. Full CI remains pending. Do not mark it as passed before actual evidence.
- Delivery: incremental ZIP `sameplace-sp01-foundation-r02-fix.zip` updates only `tests/test_host_integration.py` and this session log on the existing SP01 branch. Keep the original CI runner and four commit groups; no additional PR or commit required. Run focused tests then full CI, and only commit/push if green.

### 2026-11-27 — SP02 / candidate r01 — Identity, room access and ownership

- Base: `98945bc295e5988e6f4223513c023ce6b4605799`, SP01 merged as verified in GitHub. Branch `feat/sameplace-room-core`, ZIP `sameplace-sp02-room-core-r01.zip`. Five logical commits. No remote writes. Preserve canonical Russian specification, freeze source/inventory, old Preferans API and all existing provider settings.
- Implemented typed room commands, versioned aggregate and transactional port; private room catalogue, creation approval, immutable unique slug, three active rooms/owner, configured storage and capacity caps, owner-only platform limits, archive/restore, delegated roles, moderation, two-party transfer, target-bound expiring one-time invitations and idempotent redemption, neutral errors, quota circuit and bounded process-local mutation limiter. Room-only Firebase identity verifies existing record policy, new verified email account can prove identity without creating global Lab record or project grant. Route-local session, BFF and Russian UI. Firestore documents under `sameplace_room_core_v1` only on authorized mutation; no migrations, real writes or production activation.
- Requirements: T-002–012, T-069–072, T-082 partial. Active presence, simultaneous admission limits, meetings, capacity and queue (T-013/014), live revocation, favourites/recent, social chat/notification stubs belong to SP03. Interiors identifiers only, no art/editor/media. Activity/game/bot/commerce later. No payments, automatic SMS or invite email delivery.
- Decision requiring review: newly generated invitation URL uses `/portfolio/sameplace/j#<token>` to keep secret outside HTTP path/referrer logs; legacy proposed `/j/{token}` remains compatible. Explicit scoped sign-out does not clear global site session; host sign-out does not clear scoped SamePlace session. No automatic grant. Local registration explicitly sends Firebase verification email only on request. Initial policy caps 100 stored rooms, four active rooms, 20 active humans, capacity ceiling ten (the latter three are configured, not measured/enforced active capacity yet). Room owner may restore only if currently approved/within limits. Receipt/audit cleanup and privacy deletion are release gates; no paid TTL. See ADR 0003.
- Tests: isolated service, transaction adapter fake, HTTP tests on FastAPI 0.128.2, and mocked host guard tests with stand-in policy: 31 PASS, one opt-in Emulator skipped. These do not prove locked FastAPI or real Firebase behavior. JS localization and exact BFF allowlist: 6 PASS. Package hashes and installer fixture verification recorded in delivery README. Actual host tests, full CI, real Firestore/Auth Emulator, enabled UI/CSRF tests, provider logging and resource measurements NOT RUN in author environment. Owner runs complete local CI and reviews before merge. No guarantee of free AV capacity.
- English docs updated: DOMAIN_MODEL, SECURITY_AND_PERMISSIONS, API_CONTRACT, ARCHITECTURE, TEST_STRATEGY, ADR 0003 and README files. Russian UI only in localized resources, no global site changes. Keep the feature off through acceptance. No separate dependencies or lock changes; only host mount and route-local credential/BFF adapters outside project. Existing SP01 status unchanged.
- Rollback: keep flag off; revert SP02 as a unit if necessary, do not delete any room records or change freeze inventory. No persistent production data expected because no activation. Before SP03 verify actual merged main and local/hosted evidence; carry forward open Emulator/provider and admission checks.

### 2026-11-27 — SP02 merge verification

- Owner confirmed SP02 merged. GitHub main is `e33b71b4e815819c9086f8114dec47871473ea0c`; actual merged files include room core and scoped identity/transport, tests and English docs. Combined Vercel status success. Owner marked full local CI and GitHub Actions CI checked in the prior PR description; raw test logs were not independently obtained. Emulator not marked passed. Keep previous history; SP02 is merged, no production activation claimed.

### 2026-11-27 — SP03 / candidate r01 — Social and Realtime

- Base `e33b71b4e815819c9086f8114dec47871473ea0c`; branch `feat/sameplace-social-realtime`; ZIP `sameplace-sp03-social-realtime-r01.zip`. Five planned logical commits; exact manifest in package. No remote writes, no host startup edits, no dependency/lock, freeze, canonical Russian specification or legacy changes.
- Implemented: shared Room Core/Social composition, short one-use ticket bound to origin, fresh identity and membership verification, bounded single-worker hub, presence and meeting grace, one UID/one slot, two tabs, global capacity policy, revision invalidation after core commit, 60 s reauth, read-only/manual fallback and 15–120 s bounded retries; durable profiles, bilateral friends/block, privacy, favourites/recent, 30-day chat with pagination/moderation, internal inbox with consent/rate/idempotency, email/SMS disabled stubs and copy. Location proposal/accept/decline and visit/watch placeholders; layouts 2/3/4/5–10; no seat or actual activity. Requirements T-013–025, T-051, T-062–063, T-070–076, T-081–082 are addressed in code, not all acceptance gates verified. Room access and raw state isolation retained. New social collection keys use existing `sameplace_room_core_v1`; no migration or production writes.
- Decisions and known limits: one process/worker required; one meeting per UID; retry-based wait not FIFO. Chat capped at 500 messages/400 kB, 50/page; rejects when full rather than shortening retention; expiry is server filtered, physical cleanup lazy/manual; measure whole-document traffic. Friends and inbox read on demand outside room. Last-seen and proposals are ephemeral; activity privacy stored but no games yet. No global website tracking. No paid provider, video/music or real email/SMS. Actual 10-person capacity, network and quota not verified. Realtime off by default. SP05 must add active-game pause/safe movement before archive/leave and private activity state.
- Validation evidence: Python 3.13.5 / FastAPI 0.128.2, `pytest` isolated SP03 domain+HTTP/WS and SP02 room-core/HTTP/storage regression subset: 42 PASS (19 new SP03 and 23 SP02), 1 Emulator SKIP. Node 22.16.0 with local TypeScript: 8 localization/BFF/layout tests PASS; strict pure TypeScript compilation PASS; 7 TSX files transpiled without syntax errors. Seven replacement anchors and exact SHA of three Python base files verified via GitHub; all existing payload replacements checked against known base blobs. Synthetic installer preflight and package integrity checks run; actual full repository checkout not available. Full locked FastAPI host, actual full checkout Ruff/uv/Next/ESLint/Playwright/RAG/Docker, local Emulator, real browsers, load/usage and GitHub Actions remain NOT RUN in author environment. Do not mark SP03 verified before Owner local CI and review. No production settings changed.
- English engineering documentation: REALTIME_AND_MEDIA, RESOURCE_BUDGET, ADR 0004, ARCHITECTURE, DOMAIN_MODEL, API_CONTRACT, SECURITY_AND_PERMISSIONS, TEST_STRATEGY, README and this ledger. Canonical `.ru.md` remains untouched, new UI strings in `messages.ru.json` only.
- Rollback: disable realtime then SamePlace flag, preserve durable data; revert SP03 as a unit if necessary, do not regenerate freeze inventory or delete state. Apply installer only on exact matching clean main; full no-Task CI, five commits and Owner review. Next: SP04 interiors/music after actual SP03 merge. Provider and Emulator evidence remain release gates.

### Template for the next candidate entry (replace placeholders; retain history)

```markdown
### YYYY-MM-DD — SPNN / candidate rNN — scope

- Base main SHA: <verified full SHA>; prior merge: <PR URL/SHA/evidence or none>.
- Branch: <branch>; ZIP: <exact name>; package manifest / revision: <hash or reference>.
- Status: CANDIDATE / VERIFIED_LOCAL / BLOCKED (not merged).
- Requirements / ADR / acceptance IDs: <IDs>.
- Implemented: <actual changes>; deferred / not implemented: <scope>.
- Files / contracts / data schema / flags: <changed paths and version implications>.
- Freeze evidence: <manifest check; protected diff; legacy regression evidence>.
- Tests: <exact commands, environment, counts, PASS/FAIL/NOT RUN, reasons>.
- Full task ci: <evidence or NOT RUN>; hosted CI: <status or NOT RUN>.
- Real-device / Emulator / usage evidence: <results or explicit limitations>.
- English documentation updated: <files>; Russian localized requirements/UI: <changes if approved>.
- Rollback / compatibility: <steps>; no paid provider or production actions unless explicitly authorized.
- Blockers / assumptions / decisions: <details and next action>.
- Next step: <one precise action, conditional on actual merge>.

### YYYY-MM-DD — SPNN merge verification / correction

- Prior candidate revision: <rNN>; result: <actual merge SHA and PR URL or failure>.
- Owner-reported versus independently verified evidence: <distinguish>.
- Correction / remaining tests: <details>; ledger updated accordingly.
- Next base: <actual verified main SHA>.
```

End of current log. Append new entries in chronological order; update the resume block and progress ledger in each package. Keep the canonical specification unchanged unless requirements are explicitly revised. If this file becomes long, move older detailed evidence into linked English stage reports under `docs/`, preserving all historical entries or links, and keep the current resume block concise.

### SP03 r01 - Ruff correction

- Fixed E702 in test_sameplace_social_http.py by separating two statements. No runtime behavior changed. Full CI rerun required.

### 2026-11-27 — SP03 merge verification / SP04 candidate r01

- Verified SP03 merge on `1381cf379cac5c8cd5f5f6b24c55564830c19ece` and used the actual main blob inventory. Owner reports merged; no independent full CI log. The E702 correction remains in the history. Frozen legacy and canonical Russian specification are untouched. No host application, dependency or provider changes.
- Branch `feat/sameplace-interiors-music`; ZIP `sameplace-sp04-interiors-music-r01.zip`; five planned logical commits. Requirements T-047–056, T-061, T-080, T-084/085 are partially covered; ADR 0005. `decor` owns catalogue, validation, state, receipts and transport. Existing shared quota/limiter and hub reused. Built-in five schematic scenes and three player skins, two S-50 objects in apartment/club, location-scoped editor, per-UID private templates, shared music scope and local audio controls. Two original recorded test tones; real radio disabled pending approval. No photo, commercial recording or third-party asset shipped.
- Scope and remaining gates: full RoomTemplate bundle, persistent personal display preferences, exact art/model accuracy, real browser/audio and provider/Emulator acceptance, stream permissions, and activity-safe scene changes/mixing are not completed. SP05/06 must validate real game changes; SP07 voice ducking and independent voice/game levels. Current scenes are schematic. No paid or production activation.
- Tests: isolated Python/FastAPI synthetic-store domain and HTTP/WS suite, SP03 regression suite, pure TypeScript/Node localization/BFF/audio checks; 32 passing isolated tests (12 new domain cases, 1 ASGI HTTP/WS case, 19 SP03 regressions); 12 Node tests (4 new, 8 existing) and 10 changed TypeScript/TSX files syntax-transpiled without error; full React typecheck not performed. Full repository checkout, locked dependency CI, Ruff, Next build, browser and Docker remain local gates. Do not label full CI green until observed. English INTERIOR_ENGINE, ASSET_LICENSES, ADR, API/domain/security/media/budget/test docs and this ledger updated.
- Next: apply candidate, verify tests and merge; only then SP05 Activity SDK. Preserve all previous session history. Rollback by reverting SP04 with feature off; do not delete decor records or regenerate freeze inventory.

### 2026-11-27 — SP04 r02 — ESLint generated-artifact correction

- Owner-reported `npm run lint`: 239 errors and 2,825 warnings; Babel identified generated Playwright trace assets under `frontend/playwright-report/trace/assets/`. Independent SamePlace source lint: 0 errors, 3 warnings (DecorPanel, RoomCore, ChatPanel). The original failure is consistent with generated artifacts being scanned; exact remaining source-lint status must be confirmed after the correction.
- Extend the host ESLint global ignore list to exclude generated Playwright reports, test results, dist and generated configuration. Keep existing rules and the separate SamePlace/Fleet source lint checks unchanged. No report deletion, dependency changes or legacy source edits.
- Leave the three non-blocking warnings visible; review the ref cleanup and navigation behavior separately rather than mechanically changing lifecycle logic. Full CI rerun required. The SP04 candidate commit grouping includes the shared lint configuration in commit five.
- Owner approved reordering future stages to SP05 Voice & Video, SP06 Activity SDK, SP07 Preferans Engine. Update the roadmap and dependent documents when beginning SP05 after SP04 merges. No media implementation in this correction.

### 2026-11-28 — SP04 merge verification / SP05 candidate r01

- Verified actual main `84f55a8217322d6f54294339f51f56a61bbe04da`. Owner reported all eight local CI groups passed, legacy freeze PASS with 336 protected blobs, then merge. No claim of independent full hosted CI or actual media acceptance.
- Owner-approved reorder: SP05 Voice & Video (4 commits), SP06 Activity SDK (5), SP07 Preferans (6), SP08–10 unchanged, 46 planned total. ADR 0006 and current roadmap, architecture, canonical Russian §23.1 schedule and affected dependent docs updated; rules unchanged.
- Candidate `sameplace-sp05-room-media-r01.zip`, branch `feat/sameplace-room-media`. Room-owned P2P provider, existing WS addressed signaling, explicit consent, one media endpoint per UID, room/local policy, moderator mute, bounded queues, device cleanup, avatar/video tiles, local preferences, voice/music gains and approximate ducking. Ambient/game bus gains reserved for future sound sources. No paid TURN/SFU runtime or implicit STUN. SP04 lint warnings addressed by stable generation object cleanup and Next router navigation; not independently ESLint-verified.
- Evidence: 64 focused Python tests in reconstructed checkout (9 new media tests + 55 existing room/social/decor tests); FastAPI 0.128.2, synthetic identity/store, not locked full host. Pure TypeScript strict check and 16 Node tests passed (4 new, 12 regression); actual compiled controller fixture tests. Real Chromium smoke navigation blocked by author environment policy (ERR_BLOCKED_BY_ADMINISTRATOR); do not bypass; optional local script prepared. Full repository CI, host Ruff/ESLint, locked typecheck/build, Docker, Playwright, Emulator, real two-device/network and capacity acceptance remain open.
- No legacy files, dependency lock, billing, provider configuration, remote writes or production activation. P2P cannot enforce tampered-client revocation; STUN-only may fail across NAT; no verified capacity beyond tests. Private UAT begins after local CI in an approved isolated test environment; hosted pilot only with explicit Owner authorization and verified GBP 0. Real game-switch proof SP06/SP07. Full RoomTemplate/display prefs and final art/radio rights remain open.
- Next: apply ZIP, run full CI, review and merge; perform private two-user test per MEDIA_OPERATIONS, report results. SP06 only after SP05 merge and with known media limitations; keep public production off. Rollback disable media, revert candidate without deleting room data.

## SP05.6 — template slot compositions and meeting usability

- Base: `10fbf16b2d801f064e7d0a07c198dcd3bf86e08a` (SP05.5 merged). Owner reports missing selectable templates and a new-room connection failure on one device. Candidate: `sameplace-sp05-6-room-templates-r01.zip`. See ADR 0012. New templates, preserved legacy data, compact chat, HUD, resize control and navigation confirmation. Full CI and actual two-device regression remain required; do not proceed to SP06 until the connection failure is investigated.


## SP05.9 — experience, place graph and assistant candidate

- Baseline `00b541de76b8f3ff1dac5a2b1a13051d140cee24` (PR327 merged). Candidate branch `feat/sameplace-experience-navigation`. Owner agreed: no permanent room rail; workshop owns room configuration; graph places; notebook/calendar/templates/logo redesign; personal assistant last 10 turns, server room/speaker/presence/scene context and future rules port. Shared object storage deferred pending free-tier review.
- Implemented candidate uses process-local bounded dialogue memory and explicit per-meeting name consent. No automatic room chat/audio/video disclosure or game mutation. No game engine rules connected yet; provider port ready. Server quota increased to configurable 30/100 UTC calls; bounded context/output, no automatic retry, no billing changes. See SP05_9_EXPERIENCE.md and TEMPLATE_AUTHORING.md. Existing freeze baseline unchanged; host adapter and SamePlace source only, no production environment change.
- Local isolated checks recorded in package VALIDATION.md. Full locked repository CI, exact local installation, CodeQL, real media/graph/assistant UAT and visual verification remain gates. Do not claim release completion on isolated evidence. Future graph view, shared asset storage, real game-rule sources and consented host/voice modes remain open.

## SP06 A0 — documentation and recovery plan (2026-11-29)

- Verified main `c2017060d6ef3635e924416a614c1f82b3b27cc8` after SP05.9; Owner reported merged. Prior historical candidate status/commit count retained as history; current scope SP01–SP05.9 merged, SP06 A0 documentation prepared, SP07–SP10 planned. No independent final CI/CodeQL or hosted post-SP05.9 two-account AV/visual evidence; prior asymmetric media gate remains open.
- Branch `feat/sameplace-activity-host`; documentation-only ZIP `sameplace-sp06-documentation-r01.zip`. Connector refused remote branch creation (403); local creation/commit/push by Owner. No remote change, runtime implementation, dependency/schema/flag/billing/production change. No legacy Preferans edits or regenerated freeze inventory. Baseline source reviewed via GitHub, not a full clone; local installation and review remain pending.
- Latest Owner scope: persistent Room/Meeting vs ActivitySession/Round; post-game new party/lounge/exit independently, late arrival as observer/company, named next-game invitation, explicit willingness and organizer selection/ready. Three independently chosen modes (Classic 2D, 3D Table, Immersive 3D), no real 3D implementation in SP06; 18-section brief incorporated with traceability and all 13 contract acceptance criteria. Read-only assistant rule/version/authorized game summary, existing name consent and ten-turn budget. No new games/bots/storage or paid service. See canonical SP06 addendum, ADR 0014 and [SP06 start](docs/SP06_START_HERE.md).
- Current work sequence A0–A6 and first unfinished checkpoint in [SP06_PROGRESS.md](docs/SP06_PROGRESS.md); detailed [implementation plan](docs/SP06_IMPLEMENTATION_PLAN.md), [SDK](docs/ACTIVITY_SDK.md), [presentation](docs/SP06_PRESENTATION_CONTRACT.md), [state compatibility](docs/STATE_COMPATIBILITY.md), [acceptance matrix](docs/SP06_ACCEPTANCE_MATRIX.md). Each session must reconcile actual Git, mark evidence, update maintained docs and leave a recoverable next action. Preserve historical failures; clean only owned temporary files after summarizing evidence. Human ledger is not a CI/build gate.
- Next: apply documentation package and review docs-only diff, commit/push on same feature branch. Wait for explicit Owner instruction before A1; A1 audits baseline and finalizes contracts. A0 package validation is not runtime CI. No automatic PR merge or SP07 start.

## SP06 A1 — activity SDK contract candidate (2026-11-29)

- A0 docs pushed by Owner; verified `feat/sameplace-activity-host` HEAD `a246dc6d3ae7cd9f46ebfbcddb31177f61e2f2fe`, main `c2017060d6ef3635e924416a614c1f82b3b27cc8`; docs-only delta. Owner authorized implementation. A1 package `sameplace-sp06-a1-contracts-r01.zip` contains isolated strict runtime contract, exact-version static registry, test-only deterministic fixture, generated TS types and tests. Production registry empty; no real game or actual 3D support, no runtime routes/Firestore changes/assistant integration/media changes. No legacy changes, no new dependencies or paid resources.
- Evidence: isolated 53 Python tests passed (33 new, 20 original manifest); 1 Node structural shared-fixture test passed; contracts AST import check subset passed. Full checkout unavailable (direct clone DNS failed); local locked CI, freeze/foundation/host checks and real media/Emulator still required. PR #328 checked CI/CodeQL but not post-SP05.9 two-account/visual acceptance. A1 is prepared, not integrated. A2–A6 not implemented.
- Audit decisions: exact activity receipts need current authorization before replay and committed revision; existing room receipt not sufficient. Existing Store/UoW reused, durable slot/seat locks required, Hub epoch alone not proof of presence. See [SDK](docs/ACTIVITY_SDK.md), [compatibility](docs/STATE_COMPATIBILITY.md), [progress](docs/SP06_PROGRESS.md). Next: apply A1, verify local gates, then A2. Keep same branch and one eventual SP06 PR; do not merge partial checkpoint or start SP07.

## SP06 partial lifecycle continuation — 2026-11-29

Branch base `8155b075c08fb970762b7df34c348077d0b8f67c`. 78 focused Python tests passed (53 A1 and 25 new); 7 Node tests passed (1 A1 and 6 new), with strict TypeScript compilation. Python 3.13.5, Pydantic 2.13.5, pytest 9.0.2, FastAPI 0.128.2, Node 22.16.0. Reconstructed isolated source subset, real MemoryStore and synthetic ACL/HTTP/meeting fixtures, not a full repository checkout or Firestore Emulator. Owner reported A1 full local CI green and push; remote branch HEAD verified. No full CI, Ruff, CodeQL, actual browser/media or provider calls for this package.

Complete and verify A2/A3 policy and lifecycle gaps (required game-master roles, authorized seat replacement, presence/revoke races, durable interruption and timer scheduling). Obtain G02 baseline or Owner disposition before A4. Wire the existing room composition to the new host, atomic room-change fence and Hub presence, exact BFF allowlist and authenticated controller proof; publish audience-safe revision updates on the existing WS, wire lobby and result/presentation React UI and cleanup. Connect the assistant transaction port to AssistantService with current consent and bounded prompt tests. Run actual Emulator, full locked CI, CodeQL and real-device acceptance; reconcile every matrix row. No SP07 or merge until gates resolved.

Package `sameplace-sp06-a2-a6-candidate-r01.zip` is a partial candidate. No remote write, no merge or release. Read `docs/SP06_PROGRESS.md` before continuing.

## 2026-11-29 — SP06 room integration candidate

- Previous A2/A3 candidate pushed at `e73576773f17`; Owner reports green CI. Conditional project composition, room ACL fence, meeting recovery hooks, guarded activity API and assistant/room UI seams prepared.
- Production game registry remains empty; no real game or 3D renderer is enabled. Full local CI, Emulator, real media/browser and final acceptance remain required. See `docs/SP06_PROGRESS.md` for exact work and open gates. Continue on this branch; do not merge or start SP07.

## 2026-11-29 — SamePlace SP06 final implementation candidate

Branch `feat/sameplace-activity-host`, base `d23924ede1e52b77db7a06593f3bd1874f7fb291`. See [current progress](docs/SP06_PROGRESS.md) and [acceptance matrix](docs/SP06_ACCEPTANCE_MATRIX.md). Candidate implements remaining generic master/replacement/lock recovery, templates/results/configuration UI and authorized presentation mounting. Isolated 91 Python and 10 Node tests passed; emulator skipped, actual integration tests provided but not executed on full checkout, real AV and full CI/CodeQL pending. No merge, deployment, production game registration, legacy change or new paid service. Keep this note historical; current evidence lives in progress ledger.

## SP07 — pinned core extraction

Main `934a8a9b3159d3de21515606c458c63fd3de1b5f` verified after SP06 merge reported by Owner. Begin independent Preferans extraction, using the original immutable baseline. See [SP07 progress](docs/SP07_PROGRESS.md). E1 candidate only; no production module registered. Actual parity and CI pending.

## SP07 - E2/E3 Preferans activity adapter candidate

- Continuation base `e752140b490a`; E1 CI green per Owner. Private session/round state, deterministic retry-stable shuffle, frozen scoring, initial authorized views and test-only host integration prepared. No production registration or legacy changes.
- Full focused adapter/differential and locked CI to run on Owner checkout. Remaining controls/timers, final correction and punch choices, ranking, UI, Emulator and real multi-client acceptance tracked in docs/SP07_PROGRESS.md and docs/SP07_ACTIVITY_ADAPTER.md.

## 2026-11-30 - SP07 controls and classic table candidate

Base `10a4707d220d5a9ddb1a7a1ef031ae3173f26327`; Owner reports E2 green CI. Version 0.2.0 candidate adds module controls, bounded projection, optional private room registration and local card renderer. See `docs/SP07_FINAL_CANDIDATE.md` and `docs/SP07_PROGRESS.md` for evidence, behavior differences and unresolved release gates. Original Preferans remains frozen; no provider changes or preview activation. Full checkout/Emulator/browser acceptance not established.

## 2026-11-30 — SP07.1 Activity Catalogue & Invitations candidate

- Owner approved one PR, branch `feat/sameplace-activity-catalogue`; base `8479b689f64700fa03b7eed40c157b003d9f28b1`. Register reviewed Preferans 0.2.0 independently of the two old preview variables; replace with bounded persistent policy, room inheritance and Owner-managed room/user grants. Keep existing project gate and active membership. Default Preferans global/free/published within authorized rooms. No payment, cloud configuration or public deployment action.
- Extend the existing lobby with recipient list, play/watch/stay consent, exact rules revision, final roster confirmation and temporary location-only audio. New room settings and administrator catalogue UI, localized activity tree and recipient notice. Direct production creation/configuration bypass rejected. Existing host, state, media, room and legacy freeze retained.
- Candidate is not merged or fully accepted. Direct checkout unavailable (GitHub DNS in author environment); selected base source reviewed through connector and installer pins exact blobs. Full locked CI, Firestore Emulator, hosted three-player + observer and visual/media acceptance remain pending. See package VALIDATION.md for executed checks. Existing SP07 parity, ranking read, long-session storage and visual gates remain open. Remove obsolete Render variables only after new code deploys and passes private smoke. Do not enable public access or paid resources.
- Next: install, run CI and private acceptance at `/portfolio/sameplace/rooms`, enter a private room, select the activity and obtain three confirmations plus observer. SP08 after successful gate.

## 2026-12-01 - SP07.2 UX and activity reliability candidate

SP07.1 merged as PR #334, base `eae21570e2dd69a51a5315b477d48df4b87eb3f8`. Owner approved one PR. Read-only production inspection found primary Render live at this SHA, Vercel production at `8479b689f64700fa03b7eed40c157b003d9f28b1`; activity/status returns 200 and old lobby calls return 422. This is a verified version mismatch, not evidence of a broken engine. No cloud mutation performed. Candidate adds actionable disabled states, safe error codes/request ID propagation, local confidence-mask composition, bottom-aligned private and room chat, location card actions, notebook layers, games catalogue and two-month calendar. Preserve privacy-filtered presence and consent. Full CI, real browser rendering, media segmentation on actual cameras, private 3+1 acceptance and deployment parity remain gates. See docs/SP07_2_ACCEPTANCE.md. SP08 follows successful acceptance. Original legacy Preferans remains frozen.

## SP07.3 candidate (2026-12-01)

Reviewed base `820a277cbb7756b5de27d9ebf858625d577690ba` (#335). Owner approved separating meeting-local activity spaces from game sessions. SP06 drawer nesting and SP07 simplified presentation were architectural deviations. SP07.3 introduces addressed central invitations, scoped presence, main-stage workspace, in-space preparation and a pinned legacy table adapter. No new permanent Room, socket, provider or billing. The original Preferans tree remains frozen. Full legacy functional/visual parity is not yet established: original transport-owned controls, full score history, synchronized animation and real media/browser acceptance need review. Full locked CI and private 3+1 testing are mandatory. Do not start SP08 until acceptance. See docs/SP07_3_ACTIVITY_SPACES.md.

## SP07.4 candidate (base 40375e8c2ec98a21813b8b9573a420229972238f)

PR #336/SP07.3 is merged. Owner observed repeated confirmations, unreachable controls below the table and missing re-entry after leaving. Room-first architecture, composition, persistent room grants, event-driven presentation and four personal palettes are approved. This candidate introduces bounded durable child-room descriptors, live admission separation, direct re-entry and legacy saved-session adaptation, a scoped room directory, central invitation layout and palette foundations. The activity session binding is committed with the session. Game and root ACL remain authoritative. Existing original Preferans remains frozen. A full checkout could not be cloned in the candidate environment; isolated tests and syntax checks are not full CI. Real browser, Emulator, multi-user races, reload and media acceptance remain gates. SP07.5 restores complete original presentation, event delivery/animation runtime, setup simplification and migrates remaining shared UI; do not claim parity yet. See SP07_4_ACCEPTANCE.md and normative docs. No production or billing changes.

## SP07.5 candidate (base 2960a5ba661f0a4924e251968073b79a9e0a264a, #337 merged)

Owner reported successful three-person admission and initial deal, but slow updates, disappearing scene, repeated setup confirmations and developer-only controls. Candidate introduces immediate wakeups and authorized websocket projections, atomic setup/start, persistent scenes for normal revisions, menu and media placement, typed action controls, scene anchors and a bounded animation queue. Preserves the original project and free infrastructure. Full checkout unavailable in authoring environment; isolated tests do not establish integration or visual parity. See docs/SP07_5_PRESENTATION.md for outstanding shared overlays, notebook history, animation migration and design acceptance. No production or provider settings changed.

## SP07.5.1 — candidate (2026-12-01)

Base `eb9afc7bd5f7c7bcbf319837a1d4a563fd492931` (PR #338, merged). Owner reported successful three-player start, audio/video and improved game synchronization. Remaining presentation and room completion work is packaged in `fix/sameplace-presentation-and-realtime`. See `docs/SP07_5_1_FINALIZATION.md` for exact scope, acceptance and remaining limitations. No production settings or original Preferans files changed. This candidate is not merged or release-accepted; full CI, Emulator, real three-player acceptance and latency/viewport measurements remain required.

## SP07.5.2 — partial reliability candidate (2026-12-02)

Base `b2aa68c37c1e4fefb8b55755850fe3bf7f79ad22` (PR #339 merged). Owner reported successful gameplay and remaining invitation, media layering, claim, undo, reconnect, counter and notebook issues. Candidate addresses confirmed presentation defects and adds explicit organizer admission, bounded history, one same-tab re-entry attempt, and limited directory improvements. See `docs/SP07_5_2_RELIABILITY.md` for unimplemented social features and acceptance gates. No claim of full parity, incident root-cause resolution or full CI. Original Preferans and provider configuration unchanged.

## SP07.5.2 r02 — reconnect follow-up (2026-12-02)

Draft PR #340, parent `296cfbe8b10f6c26c4873438edde00a706bca530`. Owner reported full local CI passed on the previous head. Replace one-shot same-tab re-entry with a bounded, cancellable retry controller (four attempts, ten-second request deadline, server cooldown, terminal ACL failure, explicit leave and scope fencing). No automatic game resume or media capture. Add sanitized local close/heartbeat timing diagnostics; no provider reads or persistent telemetry. Six deterministic production-controller tests passed in isolation using ES5 target and strict TypeScript; full repository CI on this candidate and real three-player/network acceptance remain pending. The cause of reported periodic live disconnects is not established. Defender claims after completed tricks, long ledger history and all-field corrections remain outstanding. No new services, changes to frozen Preferans, production or billing.

## SP07.5.2 r03 — notebook and scoring candidate (2026-12-02)

Draft PR #340, parent `35e2f4d5b4d75b4e148019378f4e21f79e20411e`. Owner reports r02 full local CI passed and push completed. Add an on-demand, revision-fenced journal page to the existing authorized activity/view endpoint (20 postings, player and child-grant ACL, no game actions or background polling). Preserve compact live paper, authoritative balances and legacy-incomplete distinction. Add regression tests for claims after actual completed and partial tricks, rejected claims, all three score fields, and long correction traces. No change to scoring rules or frozen legacy Preferans. Full repository CI, host integration and real three-player acceptance on r03 remain pending. The cause of reported periodic disconnects and the exact original defender incident are not established. No production settings, dependencies or billing changes.

## SP07.5.3 r01 — UX parity candidate (2026-12-02)

Pinned base `959301c28b635119c478ae2bd267932f0546ef9f` (#340). Owner approved the complete UX parity scope; deck transfer excluded, unanimous pre-deal seat swap retained. This is a partial integration candidate. Independent network/CPU quality episodes, optional blur advice, dismiss/recovery, authenticated heartbeat quality reports, global zoom propagation, pine surface, separate background/material opacity, visible hand suit gaps, discard icons and drag/drop, original claim/undo copy, score preview and shared score/last-trick controls are included. Network badges are self-reported, meeting-local, and piggyback on the 25-second heartbeat. No Firebase writes or new paid services. Full CI, actual animation/geometry acceptance, concurrent shared-overlay integration, pre-deal swaps, automatic resume and complete history/ranking remain unverified or outstanding. Keep the PR in Draft; do not mark SP07.5.3 complete.


## SP07.5.3 r02 candidate — 2026-12-02

Pinned base `0fed0f4c1bc994fd1275ede978365a468f7db634` (PR #341 merged). Approved correction reason is optional, maximum 30 characters; undo reason validation is unchanged. Candidate changes: scoped automatic Preferans continuation via existing host activation and locks; technical timer freezing; presence-gated counter; game chrome and card-back selection; local appearance choices; discard area, private discard review and authorized widow review; declaration undo candidate; claim display and score-sheet history toolbar. No change to frozen legacy Preferans, scoring rules, paid dependencies or provider configuration. Full integration and live browser acceptance are pending. See `docs/SP07_5_3_R02_STATUS.md` for remaining work and acceptance gates.

## SP07.5.3 r03 candidate — 2026-12-02

Parent `faa30c2afaad9d7fc55805c484c0e6124d4ec274` (PR #343, previous GitHub CI passed). Introduce pre-deal roster and unanimous swap, ephemeral authorized defensive cues, requested room-local history and current-table ranking read, published room field color, contextual settlement messages. No deck transfer, new provider, billing, polling or changes to frozen legacy Preferans. Dedicated game-wide appearance preset editor, all-member/global ranking and live three-player/browser acceptance remain outstanding. See `docs/SP07_5_3_R03_STATUS.md`.

## SP07.5.3 r04 candidate — 2026-12-03

Base `d335d05a1824d57424cd7403e1ca73e2aeb8c89e` (#343 merged). Live acceptance follow-up: compact seat proposal, manual pool input, stream presentation metadata, widow/illegal-play UI, discard presentation timing, unified center offers, correction paper text, terminal choices, appearance and media menu refinements. Add connection termination diagnostics without changing timing or billing. Exact 1006 cause and full CI/live acceptance remain open. See `docs/SP07_5_3_R04_STATUS.md`.

## SP07.5.3 r05 candidate

Pinned #344 merge `2e4a85c8a1fde1da91e65afde6ff16ce8b7ada21`. Independent bounded socket input pump and serialized pong writes; scoped credential error classification; public recovery table, retryable projection shell and distinct authentication status. Presentation and media controls refined. Full camera/effect restoration, dedicated gossip subspace and 60-minute real multi-user acceptance remain outstanding. See `docs/SP07_5_3_R05_STATUS.md`. No billing, infrastructure or legacy Preferans changes.

## SP07.5.3 r06 recovery and gossip candidate

Base `db27c398aa092a7c6b7b5326211c8208720e11eb` (#345 merged). Add consent-scoped same-meeting device recovery, fail-closed processed camera restoration, display-only public recovery scene, browser wakeup heartbeat probe, and invitation-only system gossip location with hard media routing boundary. See `docs/SP07_5_3_R06_STATUS.md`. Live multi-user acceptance, Owner-only system decor acceptance, and exact production disconnect cause remain outstanding. No billing, infrastructure or frozen legacy Preferans changes.

## SP07.5.3 r07 live acceptance candidate

Base `58510e53025a449c00f49f2c700029ad24806f5d` (#346 merged). Restore thinking-clock projection, refine table controls, compare complete suit ranks and scope manual ordering, close widow review at declaration, share authorized open-defense cards, unify center card presentations, permit repeated claims after rejection, offer feasible additional tricks in sole-vister contracts, reduce normal next-deal delay, and correlate WebSocket diagnostics. See `docs/SP07_5_3_R07_STATUS.md`. Actual passout split offers require a separate explicit allocation rule. No new provider, billing, periodic storage reads or changes to frozen legacy Preferans.

## SP07.5.3 r08 live acceptance refinement

Base `056bf3214e3c58459d71c195b4716a1fbb44d8e1`. Consolidate undo, discard review and claim buttons; show private discard review only to its owner; expire the undo result notice after 3.5 seconds; delay the display-only thinking clock until real dealing completes; move output mute and authorized microphone moderation to avatars; default FPS display to off for a room visit; unify dismissible media settings and update rematch copy. See `docs/SP07_5_3_R08_STATUS.md`. No changes to the frozen legacy module, storage polling, provider billing or authoritative penalty timing.

## SP07.5.3 r09 — unified game status and hand controls

Base `d82cdb2e8996599e92ebcab7130b9b9e9b745997` (PR #348 merged). Add shared status priority and hand action UI primitives, remove competing first-hand labels, derive the current actor from the existing server projection, consolidate bidding and hand actions into a single non-wrapping row, and update dealer and trick-offer copy. See `docs/SP07_5_3_R09_STATUS.md`. No media, background files, rules, scoring, provider or frozen legacy Preferans changes. Real browser and multiplayer acceptance remain release gates.

## SP07.6.0 — Memory Wall V11 isolated template candidate

Pinned base `19edbeb90ed3abe2176a625cd95b83bb0b1d8fa5`. Register a new `memory_wall_v11` Classic 2D lounge template; retain old `memory_wall` identity and rename its labels with OLD. Render trusted supplied layers and actual participant controls, room-owned activity/chat/assistant/music tools and lower chat notification position. Include only six reduced decorative WebP copies without identifying captions, original filenames or image metadata; these copies are public, not access-controlled. No full-resolution personal photos, standalone prototype, new storage, dependencies, provider, activity or legacy Preferans changes. Preserve current room policy and support 2–10 configured slots, with 3–8 being the supplied reference compositions. The existing room capacity/AV limits still apply. Fixed composition, compact fallback, no full Room Studio, local cassette or independent music transport yet. See `docs/SP07_6_0_MEMORY_WALL.md`. Full repository CI and live acceptance remain required.

## SP07.6.0 r02 — Memory Wall live presentation corrections

Base `7381f2f3c56010d56fd2c636b73250c19fa6652d` (#350 merged). Restore neutral original photo captions and SVG doodles, remove button skin from shelf sprites, align the room toolbar and remove EXIT hangers, place authorized avatar controls and name within the paper strip, and size the live composition from the actual roster rather than configured capacity. Catalogue previews retain capacity placeholders. No photo asset, other template, game, storage, or media transport changes. Full CI and live acceptance remain release gates.

## SP07.6.0 — Gazebo V19 candidate

Base `9a582c9534e589e6d6992a1cab4e6f85dbede2da` (#351). Register an independent six-person lounge, existing room tools and activity invitation, sender-side chroma segmentation, explicit fallback consent and private member-scoped camera preferences. No new providers, music storage, clock motion, automatic subject framing or game rule changes. See `docs/SP07_6_0_GAZEBO_V19.md`. Full CI and real six-device media acceptance are pending.

## SP07.6.0 — Gazebo V19 r02 presentation corrections

Base `60b3273e58f6c510b2d841349d5a3b8defab0bca` (#353 merged). Restore source V19 full-height avatar geometry and opt-in cover rendering; independent controls, neutral modern UI, local warm tint and contour shadows, directional wall shadows and soft controller contact shadow. Shared SceneViewport/reference geometry and visual primitives use the existing room zoom, top-center wall cover and adaptive anchors. Preserve the 16:9 catalogue preview and narrow accessible layout. No original asset, game, storage, backend, camera consent or transport changes; existing template defaults remain unchanged. Automatic subject framing and animated clocks remain deferred. Full local CI and real device acceptance are release gates. See SP07_6_0_GAZEBO_V19 and TEMPLATE_AUTHORING.

## SP07.6.0 — Gazebo r03 shared video quality

Base `50e538dfb913f3361c07d637cf0d504b131c2449` (#354). Fix the shared sender canvas aspect ratio, preserve portrait/landscape geometry and reset mask history on orientation changes. Native-mask spatial and temporal stabilization, brightness-aware chroma despill, bounded receiver resolution and adaptive processing cadence (12/8/6 FPS targets) reuse the existing local CPU model and consent/fallback contract. Existing local FPS diagnostics now include processing time, effect cadence and resolution. No room geometry, asset, game, transport protocol, dependency or database changes. Full CI and real tablet/desktop two-account and six-person performance acceptance remain required. See VIDEO_EFFECTS_QUALITY.

## Social Hub SH01 — candidate (2026-12-06)

Base `fe8c00379d3cd613890bea89d520c2740fdc65a6` (#359 merged). Rebase the approved Social Hub scope onto the Firestore efficiency, Preferans scene continuity, multiplayer harness and reliable-command changes in #356–359. Add scoped catalogue-only appearance (Social/VOR; light/dark/system), preserve both header brands and the existing right-side controls, replace only the catalogue central navigation with search, and introduce a responsive room library and grouped navigation. Existing account snapshot supplies favourites/recent; no new polling, persistence schema or paid service. Preserve legacy room palettes, room scenes, media, game and transport. SH02 private room groups/inspector and SH03 friends/calendar/static previews remain separate planned stages. See SOCIAL_HUB_TECHNICAL_SPECIFICATION.ru.md (v1.1), SOCIAL_HUB_SH01.md and the development plan. Isolated selector/syntax checks and pinned-source verification do not establish full host CI, authenticated visual or multi-device acceptance. Run all gates before push/merge; no production change authorized.

## SH02 — Personal room groups and inspector

Base `4b77cff9afb14ac29107e37e6d54c02715cf8bd7` (#360). Candidate: private bounded personal groups, revision-fenced commands and authorized catalogue projection, search by authorized place/group names, explicit room inspector with existing role-aware management. No background reads, room artwork, media, game or infrastructure changes. SH03 remains planned. Full CI and authenticated cross-device/revocation/role acceptance are release gates. See SOCIAL_HUB_SH02.

## SH03 — Social Hub activity and static covers

Base `4f192c0d61101e64151abffe6428938c3ac3b5d0` (#361). Candidate adds shared catalogue calendar/invitation/account snapshots, optional social rail, privacy-safe presence, notification bell and neutral static covers. No backend or room lifecycle changes. See SOCIAL_HUB_SH03.md. Full CI, authenticated acceptance, performance budget and two/six-person regression remain release gates.

## Friends Notebook V2 — premium material-based contact spread

Base `f7aba2c` (#362). Isolated presentation candidate: local WebP book artwork and deterministic photo placement, existing contact actions and questionnaires preserved, responsive one-page layout, reduced-motion support and CSS perspective page-entry animation. No backend, game, transport, room, presence or dependency changes. PR #363 Domino has no file overlap at the observed head `97aa98d`. See `docs/FRIENDS_NOTEBOOK_V2.md`. Full host CI and authenticated visual acceptance remain required.

## Friends Notebook V2 r02 — embedded tabs and full alphabetic contact index

Baseline `366951bac` (#364). Preserve Domino work. Material variants and paper-edge occlusion layer, overlapping named contact tabs with bounded scroll arrows, per-contact page rank and fixed right-leaf actions, presence beneath the photo and clip attachment alignment. Optional `include_contacts` on existing roster search projects mutual accepted contacts without extra storage reads. Legacy search remains compatible. Full CI and authenticated visual/permission acceptance required. See `docs/FRIENDS_NOTEBOOK_V2.md`.

## Friends Notebook V2 r03 — book-first layout

Baseline `b6854af` (#368). Candidate removes Friends-only panel chrome and headings, enlarges the book, relocates navigation, search and refresh below the spread, and uses variable-length low-saturation inactive tabs. Preserves authorized contact index, appearance, overlap, scrolling, contact operations, room and Domino boundaries. See `docs/FRIENDS_NOTEBOOK_V2.md`; full CI and authenticated acceptance required.

## Friends Notebook V2 r04 — physical edge and in-leaf footer

Baseline `af15e4cc` (#371). Correct tab-root occlusion and spacing, keep overflow-only rail arrows, relocate rank/actions into right leaf, retain directory result selection, remove presence background and repair corner stitching/remove ribbon across cover themes. No backend, game, transport or dependency changes. Full host CI and authenticated acceptance remain required. See `docs/FRIENDS_NOTEBOOK_V2.md`.

## Phase 4 candidate 1 — retirement and inventory

[Checkpoint](docs/LEGACY_CLEANUP_CHECKPOINT.md). PR #401 merged at `6857ec4`; final head checks 10/10. Existing records and protected games retained. Production inventory, full CI and irreversible cleanup approval pending.

### M07-R01 — bounded interactive music request lanes

Local M07 acceptance passed seven scenarios including additive RTP continuity, then a listener state read returned HTTP 429 during withdrawal. Separate bounded view/event lanes preserve generic and withdrawal budgets. Browser state reads retry after Retry-After without using stale playback state. Full regression and cross-owner browser acceptance remain required.

### M07-R02 — deterministic request windows

R01 backend acceptance: 169 passed, one withdrawal-budget assertion failed. Generic read and withdrawal lanes now use the same injected monotonic clock as the existing limiter. Preserve their original 30/180 budgets; verify exact window rollover and re-exhaustion. Full regression and cross-owner acceptance remain pending.

### SP-MUSIC M07 final acceptance

Added an opt-in `--shared-queue` mode to the real loopback ASGI/Chromium harness: two publishers, three observers, revision-fenced ownership and ordering, decoder-driven cross-publisher RTP, active removal, re-add, and authenticated radio directory updates. External radio decoding, hosted identity and visual acceptance remain separate.
