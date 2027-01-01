# BOC04 checkpoint 2 - connected coastlines and miniature maritime scenery

Base PR370 `c1cfe77c96b38d7ff9fcc2dc45061638d9689bac`; main
`092a0412dce165f1696aed8d1d1f646fd0e2ab28`. CP1 seven paths present.
CI run 48201704177: backend 3534 passed, 18 skipped, one warning; project,
Docker and RAG passed. Frontend was still running when work started.

## Scope

Keep the approved paper-cut maritime direction, the exact server territory
fill and unchanged simulation. Connect all exposed directed cell edges into
closed loops (right-turn priority at diagonal junctions), then round only the
visual outline by 0.20 cell at corners. Holes and disconnected territories
remain represented. This is not smooth arbitrary polygon ownership, a new
collision geometry or a guarantee of a fully natural-looking coastline.
Add a second warm bevel stroke and stronger shadows. Retain protected-base
markers. Place at most two miniature procedural landmarks, lighthouse and
cabin, on separate components with an interior 3x3 land patch; everything
inside the exact land clip. The current real tropical map contains a single
central 3x3 island, so only the lighthouse appears; the cabin is demonstrated
on a synthetic map and is available for later maps. Refine the hull side,
wood detail, wake and float sizes without changing authoritative positions,
net endpoints, input, avatars, or network. The existing board cache and
resolution limits remain unchanged. No third-party art, font, package,
production enablement, shared SDK or changes to other games.

## Verification

The CP1 source extracted from the delivered package matched the published
Git blob `b9ad8e2b7319419c3d7c0323903a9cd89bdc86e0`. Strict TypeScript
5.8.3 compiled the actual new art module (ES5, ES2020/DOM). Node checked all
512 binary 3x3 ownership masks: every directed exposed edge is represented
exactly once and each loop closes. New CI tests cover the same enumeration,
empty owners, a hole and diagonal separation. Seven standalone Chromium
checks passed (grid immutability, ownership repaint, hole/diagonal topology,
suspended endpoint, synthetic large grid immutability and opaque paint).
The supplied screenshot is a synthetic procedural drawing, not a live game,
not the React HUD and not a production asset. Full CI remains required for
CP2. No Python repository changes.

## Limitations and next gate

The current square server map, small real boats, exact stepped area fill and
procedural vector scenery still differ materially from the approved reference.
PixiJS dependency/lockfile and final renderer are still outstanding; the
package is not installed in the host and was not available in the isolated
authoring environment. Do not claim final art, FPS, live AV or production
readiness. Continue with renderer technology and asset/HUD integration; do
not alter rules or add dependencies without a verified lockfile. Balance and
CPU peaks remain BOC06/pilot gates. Keep single PR370. No local full task ci.
