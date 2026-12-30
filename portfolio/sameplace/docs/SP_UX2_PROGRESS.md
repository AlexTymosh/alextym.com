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

B: merged in PR #430 (main `200209a8bf77ccac4c391015296b620ea57aad66`). Visual production acceptance remains pending.

## C - geometry and animation (candidate, requirements 6, 10, 19)

- Central double remains zero; vertical/horizontal early bends at depth 3/4; prefer right-up and bottom-left when stock exists. The ordinary solver enforces axis clearance and a mandatory bend after six horizontal tiles. Reflow and ghost placement share the geometry policy. Exceptional incompatible branching retains collision-free compatibility routing and is explicitly identified; strict axis preferences are not guaranteed for all legal trees. Expand the virtual frame for long chains without changing the physical table or short-board zoom.
- Committed final pass includes a public goat confirmation when the empty-stock turn returns to the last mover and opponents have no legal placement. No hand data or new commands. Fresh scoped clients do not require every intermediate pass event; initial/recovered baselines are not replayed.
- Committed stock transfer events identify only seat and count; animate closed tiles from previous stock position to the avatar. Sweep remaining stock to the dock after dealing. Motion is non-blocking and respects authorization, scope, round, and reduced motion.
- Run backend and frontend checks before push; browser/CI and live production acceptance remain pending. D and E remain separate.

Authoring evidence: all 150 checked-in domain boards and their 2,890 nonempty prefixes passed the new primary geometry algorithm in a JavaScript harness (no compatibility layout needed). This is not the owner-local TypeScript/browser/CI gate. Existing manual geometry contracts, backend tests, native browser effects and production acceptance must also pass.

R03: R02 passed owner-local backend checks and 32 frontend unit tests; the browser fixture stopped at the obsolete constant-size assertion (20.5532 to 11.2440 CSS px). The approved automatic virtual-board fit changes this contract only when clipping would occur. Establish an adaptive 100% baseline from the actual viewport, keep manual zoom relative to that baseline, and return to 100% with Fit. During placement selection the requested magnification may be capped to keep legal targets visible. Use the same stock-presence policy for pointer and double-click targets. Browser regression verifies extent containment, root centering, room scale, manual zoom and Fit. No backend, game rule, animation or stage D changes. Local real-browser/CI and production acceptance pending.

R04: owner-local R03 passed 33 unit tests. Browser failure at line 133 compared horizontal SVG scale with the already foreshortened vertical artwork height (161.9134 px / 16 instead of the untransformed viewport height approximately 179.904 px / 16). The logged geometry is contained and centered. Measure the independent boardViewport rectangle for the expected scale, verify the actual projection and centered screen coordinates, and exercise all three artwork modes. Do not change the production scaling formula, game geometry, backend or animations. All original integration gates remain required; full owner-local browser, CI and production acceptance pending.

R05: R04 owner-local installation reached frontend:check after the complete Domino browser harness. Update the B2 source contract to the approved adaptive zoom call, explicit fit reset, SVG frame and unchanged room scale/height/reference checks. Update the legacy Domino flow contract to the approved fourth horizontal tile and verify real third/fourth placement choices in both directions. No production source changes; retain every original gate. CI and production acceptance pending.

## D - Gameplay Experience (complete implementation candidate)

Branch: `feat/sameplace-sp-ux2-d`. Source checkpoint: main `fbca424284892bff6d44f4ffbc32bfffc5b5eaab`, merged PR #431. CI run 50641011207 passed on the C head `1dc50557`. Delivery: SP-UX2-D-R01, one ZIP and one push. The installer creates three reviewable commits; the final SHA is assigned by the owner's Git.

| Requirements | Implementation |
| --- | --- |
| 2, 8 | Sound enabled at entry and at settings reset; browser activation unlocks local game audio. Authorized playable faces rise by 12.5%, including remaining eligible doubles. Selection adds an outline and the button hitbox stays fixed. |
| 14, 16, 17, 18, 24 | The counter control itself shows an hourglass. Confirmed active counters turn there, with static reduced effects. Ambiguous moves show a scoped five-second hand prompt. Status omits deal numbers and record verification. Undo requesters see a waiting message and separate withdrawal button. |
| 20 | Five-second host review. An active player can shuffle immediately or request one 180-second hold. The public projection carries the holder's seat and server time remaining. Only that seat can shuffle early during the hold. |
| 21, 22, 25 | Nonmodal results sit over the table with existing room media and controls available. Hide and reject new two-player Domino swaps in preparation and dealing. Keep existing pending proposals resolvable. Previous-match trophy sits at the bottom center of the avatar alongside the name. |

The host keeps its deadline and revision checks. Shuffle and expiry use the same settlement function. Final scores complete the match instead of creating another deal. Review corrections preserve the current deadline. An undo vote during the extended window cannot extend it. Successful undo returns to play. The host's existing technical pause/resume policy still applies. Old saved rounds may omit the optional hold seat. Social-only spectators receive no game projection.

Local authoring checks: 155 Python tests (Domino and room SDK), 69 Node contracts, host TypeScript, repository hygiene and the 336-blob freeze passed. The real React browser fixture passed all 180 layouts and the D controls, hitboxes, prompts, timer, trophy and video-element identity checks using Chromium 158. No production media transport was exercised. Existing frontend lint warning in MusicToolbar and the pages-directory diagnostic remain. The project's browser download was unavailable in the authoring environment; use the locked Playwright browser in owner/CI verification.

Next: install D, run the focused gates, push once, review the D PR and its CI, then merge. E remains the live acceptance of all 26 requirements with real participants, especially sound after user activation, independent AV during results, and review/hold across reconnects. No D remote CI or production result at packaging time.
