# BOC04 checkpoint 3 - unified maritime scoreboard and video strip

Base PR370 `2543844d43ca1e96519358594847f34f15a939ce`; main
`092a0412dce165f1696aed8d1d1f646fd0e2ab28`. CP2 three paths present.
CP1 run 48201704177 passed all five jobs. CP2 CI is not yet complete.

## Scope

The production React candidate has one wooden HUD above the water, rather
than a separate human-only video strip plus duplicate diagnostic score pills.
Every authorized seat has a stable card with identity color/number, score,
cuts and status, with an optional circular face. Bot difficulty is visible on
full board projections. Human media and names still come only from the existing
`avatarRoster` / `avatarSource` scope checks and shared `PlayerAvatarMedia`.
Both visibility checkboxes remain local; disabling faces does not remove
scores, stop shared tracks or change voice transport. Summary-only spectators
receive anonymous seat numbers and cell counts, not inferred identities or
percentages. Mark only a unique current area leader among alive/respawning
seats; never declare a winner from this HUD or use cuts as an area tie-break.
The authoritative timer is rounded up to seconds; no local countdown.

Keep the existing diagnostic mount API compatible; optional external HUD
presentation hides the two redundant legacy DOM rows and skips their per-tick
score reconstruction. Localize controls through the existing Russian message
dictionary. Memoize stable seat cards and media inputs; no additional network
or provider requests, no changes to control/authority or simulation. Bound the
candidate canvas height to min(62dvh, 720px) to leave room for the HUD; existing
aspect fit, pixel cap and pointer letterboxing remain in charge. Narrow windows
wrap score cards without clipping or changing the board geometry. This is a
layout policy, not a full-screen acceptance guarantee.

## Verification

Seven input paths pinned to published Git blob hashes. All nine replacement
anchors checked against exact GitHub sources. The new pure HUD function was
compiled under strict TypeScript ES5 with the same timer/water denominator
and relevant structural projection types in an isolated harness. Four scenarios
passed (water denominator/timer, summary anonymity, ties/retired seats, eight
seats/bot/mine). TSX syntax transpilation passed. Four new Node regression
cases use the repository's actual parser/model; the existing browser replay
adds three assertions for external HUD suppression, localized help and teardown.
A Chromium layout smoke check of the actual CSS with synthetic eight-seat markup
passed at 1366x768, 1920x1080, 600x800 and 320x640 (no horizontal overflow,
all eight cards, bounded canvas height). It is not a real React/AV replay.
Full React typecheck, repository lint, browser fixture replay and CI remain
required. No Python repository changes.

## Remaining gates

PixiJS is still not installed; npm registry DNS failed in the isolated environment.
Do not invent a lockfile or claim a Pixi migration. Final art assets, animation,
tutorial, actual AV, browser target sizes and 60/30 FPS profiling remain open.
No production activation, new paid services, shared SDK or other game changes.
Continue on PR370; do not run full local task ci.
