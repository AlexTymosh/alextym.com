# BOC04 checkpoint 8 - guided local onboarding

Base PR370: `bc38c340f3896127db61c9658828dd5c210edec6` (ROOM01C merge).
Main: `08f04d4f19be0ec913f1bee6616fc0532fcf34ab` (#390).

## Scope

Add an optional, repeatable teaching panel to the existing Captains rules
review in shared preparation and pre-start readiness. The local component
has no session or channel prop, no provider, storage, timer, media or request.
It neither starts nor pauses a real game, changes the rules, sets readiness,
nor blocks other participants. It is removed with its owning review. No
first-run tracking or forced modal is introduced. The ordinary solo practice
match remains the place for actual continuous-motion practice.

The lesson uses a deliberately fixed 7x5 diagram, four base cells and nine
adjacent moves. Incorrect moves do not advance the route. The illustration
changes ownership only after the last move returns to the base; no client
capture algorithm or speculative game state. Two question steps explain
cutting an opposing active net and resuming the suspended net in guest mode.
Final guidance explains actual WASD/arrows/mouse focus and Space boost,
protected bases and reviewing the current configuration. The lesson is not
an independent physics implementation and must not be used as one. The
instructional SVG is not a final runtime artwork or texture asset.

Keyboard handling is restricted to the focused teaching field; physical key
codes support non-Latin keyboard layouts. Buttons are non-submit, have text
labels, and support use without keyboard steering. No animations, sound,
network traffic, new dependency, Firestore operation or SDK change.

## Verification

The installer validates exact reviewed source blobs, unique anchors and
all new paths before writing; accepts later compatible merged main. Add
four tests to the existing Captains rules suite (no Taskfile changes):
closure, incorrect moves and answers, key mapping/restart, and route geometry.
The isolated suite uses the published rules model and test source and a
structural JsonValue type declaration. Full application typecheck, actual
React/browser integration, current CI and pilot acceptance remain required.
No publication or infrastructure change. Remaining art assets, real AV,
performance and results presentation are not closed by this checkpoint.
