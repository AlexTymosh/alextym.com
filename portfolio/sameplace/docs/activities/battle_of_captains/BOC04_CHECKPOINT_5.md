# BOC04 checkpoint 5 - first PixiJS compositor and Canvas2D fallback

Base PR370: `63b120b35666f1ca629e1d3399ebb29fa46b6a1a` (ROOM01B integration).
Main: `7b814c1634bbf8420e99f70ba038f8341d51b87d`. All five jobs in
CI run 48207453671 succeeded; backend 3534 passed, 18 skipped, one
warning; 792 Ruff-formatted files. No change to the ROOM01B contract.

## Renderer design

Introduce a lazily imported PixiJS 8.23.0 WebGL compositor only in the
Captains board adapter. Keep the current authorized projection, coordinate fit,
input controller, HUD, media DOM and original procedural paper-cut art.
The compositor uses a masked world with cached terrain, separately rasterized
net textures updated on authoritative snapshots, up to eight moving vessel
sprites, and vector protection/selection rings. Vessel textures are generated
from existing art, at most 128 textures of 128x128 pixels (8 seats, 16 headings).
Terrain and net textures each stay within the existing 2.4 million pixel
per-buffer budget; this is not an aggregate GPU-memory bound or a measured FPS
result. No new artwork, gameplay geometry, client simulation or AV ownership.
The previous canvas remains the focus/pointer target and fallback; no full CPU
frame is composited and then uploaded to WebGL on the successful GPU path.
The fallback canvas is cleared before drawing, so an old map cannot be
revealed when the WebGL surface is hidden. Use the same positions and size for
both backends. Video overlays remain authorized DOM media above the graphics.

One lifecycle owner adopts at most one optional renderer. Late initialization
after teardown is disposed rather than painted; loader or draw failure retains
Canvas2D. On scope denial, summary-only projection or a new authorization
fence, hide the old GPU surface and clear the fallback and avatar positions
synchronously. Release map textures and dispose GPU resources on exit. On
WebGL context loss, hide immediately and fall back on the next frame, without
reloading the room, adding a socket or switching media. The shared SDK's
inert workspace during departure also explicitly fences input and clears
pending keyboard/pointer intent. No change to shared navigation, Room SDK,
other games or production publication policy.

## Dependency and verification gate

Use exact `pixi.js@8.23.0` in the shared host frontend. Official release and API
reference: https://pixijs.com/versions and
https://pixijs.download/v8.23.0/docs/app.ApplicationOptions.html .
The isolated authoring environment cannot resolve registry.npmjs.org (EAI_AGAIN),
so no real npm install, lockfile, PixiJS typecheck or Pixi rendering result is
claimed here. Generate the lock in the actual checkout using npm; verify the
exact pin and that existing dependency versions/integrity/resolution remain
unchanged. Do not hand-author a lockfile or fetch a runtime CDN. The package
includes a guard for this. Link existing host dependencies to the portfolio
frontend using the repository's own link script.

Verified 33 unique replacement anchors and two restoration anchors, plus six
published source blobs. Reconstructed original board-view, board-model,
projection, and maritime-art with exact matching Git blob hashes. Patched
board controller compiled under strict TypeScript ES5 against the actual
model/art/projection and a structural channel double. Four isolated lifecycle
unit tests passed. Chromium smoke using the actual compiled controller and
a deliberately synthetic optional surface passed, including no CPU frame on
GPU success, keyboard, inert blocking, authorization clearing, fallback and
teardown. This is not a PixiJS browser test. Real browser replay in the package
loads the installed official Pixi browser build, verifies version, context,
rendered water pixel, avatar pose, input, loss-event fallback and cleanup.
The loss event is synthetic, not physical GPU failure. Run the new Node
board tests and actual browser replay before commit. Full React typecheck,
ESLint, CI and later real AV/device performance acceptance remain required.

## Remaining gates

First compositor migration, not finished final art. Net and terrain textures
are still procedurally rasterized on CPU when changed; verify actual GPU/CPU
cost, texture memory, resize and device support in BOC06. Add final artwork,
animations, tutorial, game-specific results, media acceptance and pilot
before any release. No paid service or infrastructure changes. Single PR370.
