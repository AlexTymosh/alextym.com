# SP-MUSIC M10B — front-facing retro skin candidate

Base `e8f7c043626f34c597c6effb31004101c0005dc4` (PR #413 merged, final CI 49181155096 success). New isolated branch `feat/sameplace-music-retro-m10b`. M10A1/M10A2A/M10A2B-R01 owner-reported local PASS. No backend, playback authority, deployment, permissions, storage or external music changes.

## Artwork provenance and geometry

- Vesna M-212S-4: 2144 × 686 WebP. Original generated photorealistic frontal reconstruction based on the prior brown, twin-speaker design, not an archival photo or exact factory replica. The small static needle strokes were removed to permit live needles while retaining the printed faces.
- Vega MP-122S + 50U-122S: 1794 × 660 WebP. Two independently projectively rectified faces from the existing M09 photograph (amplifier above dual cassette deck), aligned to a common width, mild noise/contrast adjustment, external floor cropped. Original photograph resolution, reflections and uncertain reuse rights remain limitations. Do not present the upscaled result as a new high-resolution source photograph.
- Existing asset URLs retained for rollback and legacy references. New names versioned, same skin IDs/preferences. No remote image dependencies. Only the generated reconstruction and the rectified photo are bundled; unrelated generated concept posters are excluded.

## Changes

Coordinates measured against each new raster. Five transport keys, real textured rotating volume knob and cassette hubs, photographic analog meter face with measured needle movement, Vega red level indicators and counter. Levels still derive only from the real permitted personal music signal; no fabricated radio spectrum. Preserve accessible secondary controls, reduced motion, personal volume, room/member fences. Reuse the existing M10A1 seek implementation on all three skins, including exact revision/epoch checks, live-radio disabled seeking, keyboard and pointer behavior. Radio metadata and artwork remain separate. No new environment variables.

## Acceptance

- Verify actual image decode/dimensions and pixel geometry, keyboard/permission gates, real stereo meter, reduced-motion behavior and no command/read caused by switching skin.
- Full locked Ruff lint/format, SamePlace pytest, host ESLint/typecheck, project/UTF-8 contracts, browser library/drawer/shared/Winamp suites, visual continuity (9) and shared queue (7) real ASGI/WebRTC scenarios. Installer writes an exact staged-tree receipt only after all succeed.
- Owner visual approval on desktop and mobile required; preview is not hosted acceptance. Confirm asset rights before public release. Vega image quality is constrained by the supplied reference; higher-resolution licensed photo may improve it later. Generated Vesna is a virtual replica, not a precision industrial reproduction. Verify actual radio stream/metadata/artwork and operational long meeting separately.

## R01 — Rebase onto unified activity launch

Original candidate based on `e8f7c043626f34c597c6effb31004101c0005dc4`. GitHub main now `73c45bcd3208ed99820444a4cf71ee9d9b134a0a` (PR #412). Compared all 27 changed paths with the 12 candidate paths and verified exact Git blobs for the 9 existing targets and absence of the 3 new targets. No runtime, image or test edit was necessary. Installer still requires exact current origin/main, a clean worktree and exact staged-tree audit. Existing contract runner reads the updated Taskfile, including launch02.test.mjs; all full local and hosted gates remain pending.

## R02 - Staged whitespace audit repair

Owner installation reached the staged audit and failed at `git diff --cached --check`. The R01 CSS append adds a newline before the existing final newline; remove the redundant newline. No runtime or artwork changes. Preserve and verify every staged file against the exact R01 manifest before changing only the CSS and three checkpoint documents; also accept the exact R02 candidate for an idempotent resume. Git whitespace diagnostics are now visible. Repeat the complete gates and final exact staged audit.

## R03 - Documentation language guard

Owner reported 2131 SamePlace Python tests passed, 10 skipped, one Starlette deprecation warning. Eight language-guard tests passed; the repository language guard then rejected two Cyrillic model names in this English document. Transliterate these names; retain the existing localized UI and all functional code, artwork, and tests byte-for-byte. Exact R02 staged audit before a documentation-only repair; repeat all gates and final audit.
