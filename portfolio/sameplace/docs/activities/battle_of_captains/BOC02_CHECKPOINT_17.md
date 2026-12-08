# BOC02 checkpoint 17: shared avatar presentation

## Scope

- Registering Captains in CP16 exposed two older Domino tests with hard-coded installed module sets / a per-module access predicate applied to every module. Keep the exact installed-games invariant and use the real per-reference policy in the pilot test. No Domino gameplay changes.
- The realtime workspace passes only the existing room media projection and ordered session roster to its presentation. Captains uses the SDK `PlayerAvatarMedia` introduced by PR 378 for both locations; no new media connection, capture, signaling, device ownership, audio sink or storage.
- Human seat index is frozen by the host; bots follow the human roster. Reject mismatched roster, duplicate participant IDs, mismatched self seat, summary-only projection and missing scope. No DNF face. A missing admitted participant has no media binding. A disconnected or camera-off current participant falls back through the shared component to the approved profile image, then name.
- Two local display switches allow panel, floating faces, both or neither. Default panel only limits duplicate video rendering. Floating positions use the same interpolated boat coordinates and canvas fit; no React state updates per animation frame. CSS clips the circular face and makes the overlay pointer-transparent. No bot videos. Hide invalid poses synchronously on revoked snapshot, scope change, summary or dispose.
- Existing server-authoritative match timer stays tick-derived; do not reuse Domino's decision/penalty clock. Existing PlayerAvatarMedia and ThinkingClock from PRs 378/379 remain unchanged.

## Verification

Run the existing Captains board contract tests, browser fixture, and full CI. Contract tests cover seat mapping, denial, camera/peer changes, and CSS coordinate conversion; the browser fixture exercises the real canvas pose callback, including immediate revocation and summary-only mode. A hosted multiplayer AV acceptance is still required: camera on/off, mute/unmute/ended, profile photo fallback, disconnect/reconnect, all four local display combinations, 6/8 players, no extra peer connections, FPS and decode cost. Full production publication remains coming_soon / room_opt_in.

## PR 381 integration

The reviewed main adds Domino-specific automatic continuation, recovery overlay,
quality notices and automatic round progression. The merge preserves the
realtime channel callback and workspace prop, the realtime lifecycle fence,
and the new Domino-only recovery conditions. Captains does not inherit the
turn-based deadline or Domino recovery overlay. No change to the shared avatar
media component. The installer verifies the complete three shared-file deltas
against pinned source blobs before merging, and rejects further shared edits.
