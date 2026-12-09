# BOC04 checkpoint 1 - maritime art foundation

Base PR370 `e2af13faad9b606f5a253f53e03bb0a6820c984e`; main
`b76a6d963cff26c1e14dc03ddc29aa1ff405d1cd`. CP4 five files present.
Backend CI run 48188123831, job 147908477652: 2847 passed, 13 skipped,
one warning; Ruff passed. Project, Docker and RAG passed, frontend in progress
at last check. This is evidence for CP4, not the new BOC04 files.

## Art direction and scope

Use `BATTLE_OF_CAPTAINS_PRESENTATION.ru.md` v1.0, both previously approved
references, especially `reference/approved-concept.webp` (wooden maritime
board, paper-cut coloured territories, water and islands) and
`reference/territory-pattern-reference.webp` (eight separate maritime motifs).
Do not use either reference as a runtime background. The new checkpoint
implements an initial procedural art layer and integrates it in the current
Canvas2D adapter, not a finished match to the reference. PixiJS remains the
specified final renderer, and is not in the current host package.json.
Defer its dependency and lockfile migration to a separate visual checkpoint
so that the visual layer can be inspected without rewriting input,
authorization, or media at the same time.

- `maritime-art.ts`: one shared eight-seat palette, original procedural anchor,
  fish, shell, tropical leaf, waves, wheel, compass and life-ring tiles. Water
  texture, faint chart grid, paper grain, solid owned-area masks and exposed
  edges. No internal borders between same-owner cells. Exact land components
  clipped to authoritative land; shaded rock facets and foliage. Wooden boat
  hulls, planks, colored sides, flags and static wakes; color-coded float/rope
  net strokes. Suspended net ends at the actual last path cell. No decoration
  changes ownership or collision geometry. Motifs use Canvas paths and locally
  generated bounded textures, not external assets or the concept art.
- `board-view.ts`: uses these drawing functions within the existing fenced
  renderer. Preserves full-map aspect fit, pointer mapping, existing steering,
  interpolation, snapshot clearing, frame subscription and avatar placement.
  Terrain cache resolution up to 16 pixels per cell (reduced at larger maps),
  no more than 2.4 million backing pixels per terrain cache or visible canvas.
  Existing revision and owner-grid invalidation retained. Score pills moved
  visually above the map while keeping DOM order for existing tests. Warm
  wooden frame and round upper-panel avatars; same shared PlayerAvatarMedia
  and local visibility toggles. No change to AV publication or default modes.
- `board-model.ts` re-exports the single palette used by all boat and avatar
  presentation. No changes to input logic, game rules or parser.
- Existing Node test runner gains two checks for palette/motifs and exposed
  edge topology; existing Chromium harness gains five checks (seat identity,
  exposed boundaries, grid immutability, ownership repaint, suspended net).
  Custom test bundler now includes the art module. No Taskfile changes.

## Source manifest (procedural assets)

All source paths live under `frontend/src/activities/battle-of-captains-ui/`.
Original code-authored vector/raster-in-memory assets under project license;
no third-party artwork, external downloads, embedded reference pixels or fonts.

| Resource | Source | Format/dimensions | Anchor and logical mask |
|---|---|---|---|
| Water | maritime-art.ts water() | generated RGBA tile 128x128 | repeat 8 world cells |
| Paper grain | grain() | generated RGBA tile 64x64 | clipped to owned/land mask |
| Eight motifs | pattern(), motif() | generated RGBA tiles 96x96 each | repeat 2.7 cells; seat-specific mask |
| Land | paintLand() | procedural paths | exact connected land-cell mask |
| Boat and pennant | paintVessel() | procedural paths | authoritative center and heading; flag upright |
| Floats and rope | paintNet() | procedural paths | server anchor/path, suspended endpoint |
| HUD | board-view.ts, captains-avatars.module.css | CSS + DOM | same authorized metadata and media |

## Verification

Pinned GitHub source checked for all 30 installer anchors in five modified
existing files. Installer validates every anchor and both new paths before
writing, requires the correct branch and a clean working tree. The actual
new maritime-art.ts compiled with TypeScript 5.8.3, strict, ES5, ES2020/DOM
libs. Ten independent Chromium checks of the actual compiled art module
passed with no page errors: distinct motifs and colors, exposed edges/no
internal boundary, immutable grid, deterministic repaint, changed ownership,
suspended endpoint/no extension, full synthetic grid immutability. A local
illustrative screenshot was rendered at 1366x800 using the real art module
with a synthetic 48x48 grid and eight vessels. That screenshot is not a live
match, not the actual React HUD and not an art asset committed to the repo.
Full existing fixture replay, React typecheck, ESLint and application tests
must run via GitHub CI on the new head. No backend Python changes in this
checkpoint, so no scoped Ruff run needed; CI still verifies the backend.

## Remaining visual and technical gates

- This checkpoint intentionally preserves square server maps; the board is
  letterboxed, not stretched. Current render uses exact stepped boundaries,
  small boats, simple procedural island forms and no lighthouse/dock/sprite
  atlas. It does not yet meet the approved 2.5D concept quality. More natural
  contours within a strict geometry tolerance, richer separately layered
  islands and wooden vessels, upper HUD integration, and PixiJS are next.
- No final animated capture effects, particles, audio, tutorial, adaptive
  quality, full-screen or 60/30 FPS claim. No client-side physics or
  prediction added. Test real 1366x768 and 1920x1080, actual live AV, scaling,
  resource lifecycle and performance before release. Preserve media ownership.
- Existing bot balance and rare CPU-peak risks stay open for BOC06/pilot.
  No publication, production enablement, shared SDK or other game changes.
  Continue on PR370, merge only origin/main into feature branch; no full
  duplicate local task ci per Owner policy.
