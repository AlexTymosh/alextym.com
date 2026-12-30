# SP-MUSIC M10A1 — player usability and visual stability

Base: `a43e50bb9fd9e80d68dc2a0ac9ae190137941fbc` (merged M09, PR #411). This is the first reviewable slice of M10A, not the entire M10 release.

- Fixed dark, opaque drawer and music-only semantic palette; room toolbar, global theme and protected game styling unchanged.
- Native range input remains the interactive surface. Full-width repeating five-line SVG staff and notes are decorative and never clipped by progress. A thin diagonal thumb represents position. Pointer release and keyboard release send one seek with the existing epoch/revision fence; cancellation and disabled/live states do not send commands. Keyboard increments 5s, PageUp/Down 30s, Home/End bounds. Native control retains accessibility. No playback authority, media graph or provider changes.
- Intrinsic-width playlist tabs, first name only (12 Unicode code points including ellipsis), icon-only gold favorite indication. Full accessible owner name retained. Favorites remain account-local.
- Add disabled admin recommendations for Hit FM, Kiss FM Ukrainian and Radio ROKS Classic Rock, preserving existing stations and the ten-station limit. These are candidate HTTPS endpoints, not verified live streams or rights. No changes to durable configuration, default playback or rights flags. The user must verify and activate stations explicitly.
- Existing browser fixture extended: real click and End seek command, immutable note background, dark drawer under light host, favorite icon-only visual state, tab size. Owner must run Chromium and actual RTP acceptance. Assistant checks: all five bundled existing files exactly matched the main Git blob hashes; all four text-transform paths and anchors checked against main. TypeScript transpilation and ten pure helper assertions passed; isolated Chromium 144 native range click, End, persistent staff, dark CSS, icon-only star and intrinsic tabs passed in a static CSS fixture (not React). Full checkout, actual React drag/command acceptance and hosted tests remain pending.

Remaining M10A2: default ROKS from authoritative approved radio registry, no test-tone autoplay; safe radio now-playing integration with approved metadata endpoints (no arbitrary URL fetching), server-derived stop actor in versioned wire projection, library rules and separate management window with consent preserved. M10B: genuinely front-facing photorealistic skins with asset rights and calibrated geometry. Final production validation remains open, including five-hour operational evidence.

## R01 — TypeScript target compatibility

Owner M10A1 run stopped at host TypeScript `TS1501` in `shortOwner`: the Unicode regex flag is unsupported by the existing target. Remove the unnecessary flag from the whitespace split; retain Unicode code-point truncation through `Array.from`. Do not change the host target. Resume only after auditing the exact staged M10A1 tree. Full typecheck, browser and RTP gates remain required.
