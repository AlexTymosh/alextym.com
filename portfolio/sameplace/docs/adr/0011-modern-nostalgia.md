# ADR 0011 — Modern Nostalgia and presentation-only room layouts

Status: Accepted for SP05.5 candidate (Owner approved mixed postcard/envelope/photo template and both layouts).

## Decision

Use a modern graphite shell, neutral surfaces, context-specific project navigation, and postal ornament only for dialogs and messages. Move EXIT inside the actual stage column. Room Access replaces the redundant participants/friends/invite menus; present membership uses the realtime snapshot; offline membership is disclosed only within the existing owner/moderator projection. Do not introduce global account enumeration or raw identifiers in this list.

Extend the existing version-one scene with optional-on-read layout, ambience, opacity and background color. The existing publish/template commands validate and persist these through the existing owner/designer checks and revision fencing. Older stored scenes resolve to table/original/25 percent/graphite. Local browser preferences may override only opacity/color. Keep media transport, pair ownership, channels and capture limits unchanged. No pre-entry camera streams. Render alternate window and Polaroid frames over the existing media streams. Use the browser's animation frame timing and available RTP stats; no new telemetry, storage or servers.

## Trade-offs

Large tiles adapt to viewport and participant count; small screens may scroll the scene. Missing RTP fields display an unavailable indicator. The photo greeting template is reserved until an actual special-event workflow exists. Alternate ambience is a presentation background; the original scene editor retains existing furniture. The optional World Map needs separate visibility policy and design before implementation. No game SDK work in this candidate.

## Verification

Run the full repository CI, geometry regression fixtures, designer permission tests and the real two-account media regression. Real production visual acceptance, Firebase and multi-network WebRTC are not implied by isolated CSS fixtures.
