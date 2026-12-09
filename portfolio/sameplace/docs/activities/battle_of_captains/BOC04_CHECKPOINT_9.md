# BOC04 checkpoint 9 - maritime materials and miniature art pass

Base PR370: `6c10089d50e57a471cb7b21d81ce057a6f335817` (guided tutorial).
Main reviewed: `08f04d4f19be0ec913f1bee6616fc0532fcf34ab` (ROOM01C).
No shared SDK, media, chat, gameplay, protocol, dependency or release-policy change.

## Art pass

Retain the approved eight seat colours and eight nautical motifs, the full
world fit, exact territory masks, and the existing GPU and Canvas2D adapters.
Refine the common art source: a periodic 256x256 water signal with seeded fine
texture; a 128x128 paper-grain overlay; staggered 192x192 motif tiles with
independent transparent stamps; light shading and raised cream edges; more
faceted rocks, clustered greenery, deeper hull sides, wood benches, highlighted
pennants and clearer floating nets. The water signal is periodic; the random
fine grain is not claimed to match the opposite edge pixel for pixel.
All authored drawing remains inside the existing grid and board clipping
rules. No new collision geometry, path smoothing of actual nets, or ownership
logic. No art is cropped from the reference. Do not use a rendered concept as a
runtime background. See the preliminary procedural resource inventory
`MARITIME_ART_ASSET_MANIFEST.json` for dimensions, masks and source checksum.
The retained material tile cache grows to 376832 RGBA pixels (about 1.44 MiB
of raw pixel data before browser overhead), separate from terrain and GPU
textures. Temporary stamp canvases are not retained. No aggregate GPU memory,
frame time or loading-time improvement is claimed; measure in BOC06.

## Verification

The source art blob was reconstructed byte-for-byte and checked against
published Git blob d6f2687d72cefadeabf523d11a338aaac3c29a2c. The modified art
compiled under strict TypeScript ES5. One isolated Node test passed (1089
periodic signal samples and resource-size checks). Actual Chromium rendered
both enlarged material samples and a synthetic full board. Twelve artwork
checks passed, including repeated identical repaint within the browser,
unchanged ownership, distinct colours, opaque terrain, suspended net endpoint,
and alpha/centre checks on 128 separate vessel variants. The new Node and
browser checks are integrated into the existing repository suites. Local
Chromium tests run the actual Canvas2D art source, not the complete React,
PixiJS or multiplayer application. The full repository and WebGL regression
remain to be verified in the checkout and CI.

## Remaining gates

This is a material pass, not approval of final artwork. The square logical
map and stepped territory boundaries differ from the artistic concept; no
change in map or collision rules is justified solely by visual preference.
The enlarged samples are not the actual in-game scale, and synthetic preview
uses demonstration territories and two islands rather than the server map.
Remaining: independent high-detail raster assets if needed, full-scene visual
acceptance, audio cues, measured FPS, result presentation and live AV/pilot.
No separate services or production activation. Continue in PR370.
