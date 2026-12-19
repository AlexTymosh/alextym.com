# SP-UX2 — Production corrections and SDK improvements

Base: `2b2cd494585cb194f947322c9b1e33aae53cef3d` (merged PR #428).
Branch: `fix/sameplace-sp-ux2-a`.

## A — Critical stability (points 9, 23, 26)

Incident 2026-12-18 00:23 UK: production activity command returned 503 at 00:23:21 with provider exception `Aborted`, followed by 409 at 00:23:23; reconnect at 00:23:49. Activity space returned another 503 / `Aborted` at 00:30:13 and status 409 at 00:30:33. CPU and RAM metrics showed no spike. Exact transaction stage and source of contention were not recorded. Music causation is unproven.

- A1: bounded additional retry for proven provider-aborted activity transactions only. API stage diagnostics exclude command bodies and private state. Scoped maintenance restores orphaned controller links only when the old link is absent and precisely one replacement exists, with unchanged grants, entitlement, live proof and lock checks. Revision/generation advance atomically, without game-state edits or replay.
- A2: bounded reconnect budget (two attempts per incident, 20 seconds minimum spacing, reset after 20 seconds of healthy projection or different activity scope); no retry on fatal authorization errors. Domino waits for confirmed authority instead of claiming an actionable turn on a stale projection; unresolved receipts trigger the same recovery budget, not a new command.
- A3: declining capture joins the existing scoped media session with no device acquisition; separate spectator avatars use only authorized workspace people and media. Game seats, private hands, music and chat permission checks remain unchanged. Extend native browser RTP and recovery regressions.

R02: publish committed recovery policy through a ref in a layout effect; stable callback reads current policy and preserves the shared budget and live scope fence. Preserve A1/A2 commits on interrupted R01 migration.

Candidate gates: repository hygiene, Ruff, backend suite, frontend contract/typecheck, browser and build/E2E. Full owner-local and Linux CI verification required. Production multiplayer acceptance is not implied by these checks. Verify actual 2–6 users plus spectators; force network loss before, during and after a move; confirm once-only revision, recovery without lounge exit, no active-tab takeover, no unauthorized media and continued chat/music. Confirm receive-only with camera/mic denied and browser autoplay fallback. Check 503/409, latency and transaction retries in production.

A: merged in PR #429 (main `3cdd0b89ca1999ca927034b2d35c550ae9b01ff4`). Production multiplayer acceptance still pending.

## B1 — Room SDK materials and switches (candidate)

Branch `feat/sameplace-sp-ux2-b`, base PR #429 squash. Shared overlay tokens 47% opacity / 12px blur, reduced mode 100% / 0px. Navigation header retains existing 77% / 22px for its independently verified contrast requirement pending navigation redesign. Propagate active palette to panels, dialogs, modern player and software playlist; physical retro hardware artwork remains unchanged. Add controlled accessible RoomSwitch for Domino settings and invitation selection; keep selection expanded by default and preserve permissions. Enhance confirmed playback indicator with a themed pulsing halo and reduced motion fallback. Remove bottom hand padding for desktop baseline; no changes to game rules, authority, default sound or selected tile lift. Extend existing browser assertions and unit tests. Visual contrast and full browser/CI verification remain required.

## Subsequent checkpoints (B2 candidate below)

- B2 (same branch/PR): responsive navigation and desktop labels (1, 13), unified ActivityTransitionDialog and preparation scene plus licensed real transparent Domino image (12), responsive table scale and low-height layout (15), validate B1 styling/hand alignment (5, 7, 11).
- C: Domino geometry and animations (6, 10, 19).
- D: Gameplay UI, settings, countdowns and round/match completion (2, 8, 14, 16, 17, 18, 20, 21, 22, 24, 25).
- E: integrated production acceptance of all 26 requirements.

## B2 - responsive room navigation and shared activity transitions (candidate)

Base checkpoint: `e6f99dbd80cfa612bd0ce02d76d6643d55d4ae78` (B1 local gate complete).

- Distinct room tools glyph, labels on desktop game menus, two compact game rows with direct game actions. Full labels remain accessible. Existing header contrast material (77% / 22px) remains separate from RoomGlass (47% / 12px), because the original white-backdrop contrast gate applies to navigation.
- Shared `ActivityTransitionDialog` for invitation and modern preparation, retaining original modal/nonmodal permissions. Use server-authorized invitation status roster; no new requests. Preparation uses the existing Spain kitchen and pine materials with the same default tint. Correct the non-Preferans waiting title.
- Physical table scale follows half the UI scale delta. Real host height budget reserves header, player rows and hand. Existing board zoom and game geometry remain independent; tiny screens retain a scroll fallback.
- Replace the SVG Domino invitation with a local real-photo cut-out. Source: Roland Scheicher, Domino.JPG (public-domain release). Installer verifies source byte count and SHA-1, generates alpha-masked WebP using locked sharp. The actual source could not be downloaded in the authoring environment; owner-local asset creation and visual cut-out acceptance are required. No runtime hotlink.
- Local owner gates: repo checks, full frontend check (including B1, B2, navigation, panels, media, Domino browser regressions, build/E2E). GitHub CI and live production acceptance pending. No backend or gameplay changes. All nine B requirements must be visually checked before calling B complete.

R05: preserve the tile pixel scale under physical table resizing. Use the unscaled responsive CSS height and width reference for both board rendering and explicit fit; actual viewport remains the SVG frame. Original browser tolerances unchanged; failed assertion prints measured widths.
