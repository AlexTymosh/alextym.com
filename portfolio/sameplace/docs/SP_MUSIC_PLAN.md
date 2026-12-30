# SP-MUSIC — delivery plan and acceptance gates

Single initiative branch `feat/sameplace-sp-music`, one draft PR, independently reviewable commits, no production enablement or merge until explicit Owner approval. M00 through M06 form the base release; M07 is a separately gated second stage (do not block the base release on shared queue). Read [requirements](SP_MUSIC_REQUIREMENTS.ru.md), [architecture](SP_MUSIC_ARCHITECTURE.md) and [progress](SP_MUSIC_PROGRESS.md). Follow repository and SamePlace AGENTS rules. Existing game/host changes outside scope are prohibited.

| Checkpoint | Implementation | Exit evidence |
|---|---|---|
| M00 | Requirements, baseline inventory, architecture, plan, handoff | Owner review; docs diff, Cyrillic guard, Ruff and CI; no runtime change |
| M01 | Contract and media spike: role mapping, version negotiation, membership proof, moderation scope, catalogue limits, fallback station selection, status/command schemas and failure cases; record ADR under next available number | Contract tests and two-browser synthetic stereo RTP proof; document actual compatibility and decide feature gating before production code |
| M02 | Incremental MediaProvider implementation: third transceiver, separate sinks, audio-only endpoint, voice-only duck detection, scope/revoke/multi-tab, radio/AV fallback | Existing AV regressions + role mapping and real RTP tests, matched/mixed protocol safety; no production enablement |
| M03 | Local library and consent: IndexedDB migration, handles, file/picker/drag and drop, playlists, permission recovery, missing-file policy, account isolation | Browser tests across reload and root/child moves, unsupported browsers and missing/denied/offline cases; no path leaks or file deletion |
| M04 | Shared controller and catalogue: bounded publication, controls, radio/personal selection, publisher ACK, epochs, next/seek/repeat/shuffle, moderation, fallback 30s, cleanup | Backend policy and lifecycle tests, frontend stale-response tests, multi-client real audio; no redundant player, no new durable music writes |
| M05 | Photorealistic skins, common clickable controls and room drop surface | Owner-approved references, asset rights, two skins, accessibility, actual level meters, visual regression on protected games; Mayak extension specified, not base gate |
| M06 | Integration and operational acceptance: actual host UI, six-client media and game soak, resource measurements, rollout/rollback notes and Grafana | Full CI, browser/hosted tests, 5h six-user meeting with music/AV, metrics and zero-cost review; explicit approval before enabling |
| M07 | Shared queue (second-stage feature) | Separate Owner scope approval, fair deterministic queue and publisher switch tests, no regression; separate release/PR if M06 already merged |

M01 is first implementation checkpoint after M00; a spike must not silently ship a new production media contract. M03 can proceed after M01 in the same branch if M02 is explicitly blocked, recording deviation. Use current source paths, not proposed file names as mandatory structure. Update normative docs, Room SDK, media contract, API/BFF, security, resource budget, interior/asset docs and tests when each corresponding behavior actually changes. Leave historical checkpoint docs historical; link successor where needed. Preserve protected Preferans/Domino appearance and legacy freeze. Do not touch other parallel initiatives.

## Acceptance matrix

| Gate | Scenario and expected result |
|---|---|
| A01 | Radio direct playback, no extra Render audio relay; allowlist and rights gating retained. |
| A02 | Two then six users hear personal music and can change source; only selected publisher sends RTP; verify decoded synthetic signal or inbound RTP plus audible output, not UI status alone. |
| A03 | Voice/video unchanged with music; muted microphone and no camera permission still permit music; local mute/volume only changes listener output; music never triggers voice speaking. |
| A04 | A-B-A transition, simultaneous distinct locations, rematch, explicit leave, ban, opt-out, late ACK; no unauthorized RTP after cutover in compliant clients; collect evidence of cutover, not merely UI peer list. |
| A05 | Publisher drops temporarily, reconnects before 30s, after timeout, changes scope, stops or is superseded; fallback once, no stale resurrection, no retry storm. |
| A06 | New listener, track end, double next, rapid source switch, concurrent commands, idempotent retry, paused seek, unavailable source, invalid/oversize data. |
| A07 | Reload and sign-out/account switch, two tabs and passive tab closure; permission denied, missing file, offline disk, unsupported browser, corrupted file; no original file deletion. |
| A08 | Old frontend/new backend and vice versa; unknown capability must never map music to voice. Disable feature preserves current radio and AV. |
| A09 | Real device/browser and network matrix (Chromium/Edge, Firefox and Safari where supported; mobile fallback), autoplay and device selection, actual stereo and bitrate. No claim beyond tested combinations. |
| A10 | Performance: provisional p95 <=2s switch and <=3s listener start with ready path, 30s recovery deadline, no PC recreation for normal song change, no microphone recapture. Track actual end-to-end/observation latency separately. |
| A11 | Budget: zero new Firestore playback writes/listeners, no new WS or continuous HTTP polling, bounded metadata and CPU/RAM, measured auth read fanout and network traffic. No paid services enabled. |
| A12 | Six-user 5h soak, concurrent AV/game/rematch and source changes; Grafana bounded labels (outcome/role/reason) and sampled metrics for startup, reconnect, jitter, loss, bitrate, fallback and conflicts; no raw IDs, titles, paths, SDP or file data. |
| A13 | Two approved photorealistic skins with clickable real controls, touch/keyboard, reduced motion, correct layer/geometry, no protected game visual regression. |

Extend `tests/test_location_radio.py`, `tests/location-radio.test.mjs`, existing scope/media unit suites, `tests/multiplayer/rtp-acceptance.mjs` and existing multiplayer harness. Inspect actual current test commands before each package. The loopback synthetic RTP test does not certify WAN/TURN, actual Next.js UI or hosted auth. Add focused tests as implementation lands; do not invent passing results.

## Workflow and recovery

Use isolated worktree; fetch origin and merge origin/main into feature branch (no rebase/force-push for shared draft branch). Stop on dirty tree, conflict, unexpected patch or failed checks; do not reset, stash, clean or overwrite user work automatically. Patch packages identify base and contain exact paths; verify ZIP integrity, patch applicability and staged diff. Minimal local gate: git diff --check, exact repository Cyrillic guard and mandatory locked Ruff lint/format checks; focused tests for changed runtime code. Docs-only M00 does not need local build/pytest; full CI runs on draft PR. Use root Taskfile-equivalent commands without task.exe. Commit and push only after local gates; review remote CI for exact HEAD and record results before next checkpoint. CI success is not production certification. Full final acceptance before requesting review. No direct agent push/merge/deploy unless explicitly authorized.

Read progress ledger first in a new context; inspect actual Git SHA, `git status`, `git log`, remote PR/checks and latest base. Record evidence and next action in progress ledger plus milestone summary in SamePlace SESSION_NOTES. Do not treat handoff notes as CI contracts. No secret or private data. If results are unavailable, mark pending. Never restart completed work or skip gates; fix failing checkpoint before proceeding.
