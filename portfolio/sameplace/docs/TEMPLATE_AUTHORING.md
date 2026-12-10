# SamePlace template authoring standard — V1 design contract

This describes the asset and layout handoff for future templates, not a browser upload schema. A template is a package, not one flattened image. Built-in templates remain source-controlled and use the same geometry for catalogue preview and live rendering. User-supplied shared storage is deliberately deferred.

| Component | Format / constraints |
|---|---|
| Background | 16:9, 1920×1080 master, WebP or PNG, preferably <= 400 KiB after optimization; no people, UI, watermarks, logos or baked-in participant frames |
| Layered objects | SVG with viewBox or transparent PNG/WebP, no executable scripts, foreignObject, remote URL, inline event handlers, external fonts or links; transparent assets cropped to their bounds |
| Participant frames | SVG or transparent PNG/WebP overlays plus declared normalized openings; no baked-in photos or avatars; 2–10 slots, stable IDs, mobile layout variants |
| Manifest | JSON design metadata: stable template ID, aspect ratio, normalized x/y/width/height (0–1), frame layer, opening mask, safe areas, z-order, desktop and narrow layouts, allowed capacities |
| Preview | WebP 960×540, generated from the same slot geometry and placeholder silhouettes, not a separate contradictory scene |
| Rights | Original or licensed assets, source/author/license documented; no copied commercial photos or marks without permission |

Interactive objects remain genuine DOM controls: catalogue at lower left, chat notebook next to it, AI object nearby, magnetophone at lower right, participant access and EXIT near upper right. Reserve about 12–18% of the stage height for lower interactive objects, 7–10% for top controls. Keep faces and video safe from decorative overlap. Use object-fit/masks rather than distortion. Background can crop on narrow viewports; preserve openings through responsive layouts. Avoid continuously animated expensive textures; respect reduced motion and automatic resource saving.

## Master prompt for an image-generation tool (copy and add the creative concept)

Create an original SamePlace room **background asset**, horizontal 16:9, 1920×1080. The image should convey the requested aesthetic and coherent light/shadow/perspective. Do not draw people, faces, video participants, text, browser chrome, UI, logos, watermarks or placeholder frames. Leave clear space for dynamic video/avatar slots at the middle/top, reserve the lower 15% for interactive catalogue/notebook/AI/music objects and upper 10% for controls. Background must be suitable for responsive crop and scaling. Produce a clean background on its own, not a screenshot. Provide any decorative foreground objects as separate transparent PNG/WebP assets when supported. If you cannot create real vector layers, provide raster images, not fabricated editable SVG. Supply a short textual description of intended frame arrangement and normalized approximate coordinates. **Creative concept:** [describe the room here].

The engineer translates those approximate coordinates into a validated manifest and actual DOM/SVG slot geometry; the generator is not trusted to create executable source. No shared media storage or asset publishing API is implied by this contract.

## Shared Classic 2D presentation primitives (Gazebo r02)

Use the existing Room Core, DecorPanel, TemplateStage, media controls and Activity SDK. The shared `decor/scene` primitives are incremental, not a complete Room Engine V2 or a new persistence format. `SceneViewport` observes the host allocation and provides uniform reference-space metrics and a bounded local scale. A trusted presenter supplies semantic geometry and art; `SceneImage` is decorative, `SceneObject` is a genuine keyboard-accessible button, and `SceneParticipant` keeps the video/silhouette region independent of controls. Use the shared modern toolbar style by explicit opt-in. No global CSS escapes; do not add executable manifest content, duplicate capture or new service clients.

For responsive-fill rooms declare reference dimensions, a top-center cover background, horizontally centered top anchors, bottom tabletop anchor, side wall anchors, live participant bounds and a narrow layout. Use percentages derived from a single measured geometry calculation, preserve source asset proportions via cover/contain, and consume the existing scale once. Preview retains the reference aspect. Keep required interactive controls reachable; large zoom requests may be capped by safety constraints or use compact reflow. No decorative hover captions are required when artwork identifies objects; keep accessible names and focus outlines. Use opacity-preserving contour shadows only for keyed video, not the original-background fallback. Color grading is renderer-local. Test original reference geometry, 4:3, 16:9, 21:9, portrait and 80–140% scale, with active counts from zero to capacity; do not change existing presentation defaults without a separate acceptance pass.

## Platform design boundary (2026-12-09)

The [Modern Spatial Glass contract](MODERN_SPATIAL_GLASS.md) governs platform controls and supersedes conflicting historical platform style instructions. It does not recolor scene artwork, replace the Room/Activity SDK contracts, or alter the protected Domino and Preferans presentation. Verify scope and baseline screenshots before acceptance.

## Retired built-in templates

Use the [Phase 4 retirement and inventory contract](LEGACY_CLEANUP_CHECKPOINT.md). The six retired IDs and their layout aliases remain readable for existing records but cannot be newly selected. Do not remove compatibility renderers, assets, histories or stored data before the separate dependency and cleanup approval. `memory_wall_v11` is active.
