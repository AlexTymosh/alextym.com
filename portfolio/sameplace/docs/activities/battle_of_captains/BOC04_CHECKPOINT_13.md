# BOC04 checkpoint 13 - authoritative own-vessel HUD

Base: `607be055ef0d02e25dafaf94603175568792aa33` (CP12).

The visual specification requires readable respawn and protection state and
feedback for boost. The server already projects these counters. Surface them
in a compact, localized status row before the map: remaining/unlimited lives,
respawn, protection, boost active/cooldown/ready, suspended guest net, pause,
finished and pending location transition. No new transport, simulation, timer,
audio, media, or navigation authority. A respawn timer at zero still waits for
an actual alive snapshot. Use ceil(ticks / 30) from the server; never advance
countdowns on the client. Do not show readiness during protection, pause,
respawn, pending departure or completion. No private own-boat data for a
spectator or invalid/revoked view. Remove stale status synchronously when the
existing authorized board is cleared. The current board keeps its own input
and renderer lifecycle. No extra React subscription or global listener.
The DOM row wraps and changes only when its displayed state changes.

Reuse the existing Russian dictionary and the warm wood/paper palette. This
is presentation only; no additional game rules or control commands. The
renderer accepts optional localized labels, retaining a deterministic English
fallback for isolated harnesses. Existing score and map elements retain their
DOM order for the current renderer checks. The four media-display modes and
ROOM01B/C/D contracts remain unchanged.

## Verification

Six new deterministic model tests and fourteen actual board-DOM browser
assertions added to the existing suites. The exact base board model and
controller were verified by Git blob hash, and compiled with strict ES5
against the local structural channel type (full generated wire types are
checked by checkout CI). The six tests passed locally. The new browser
fragment passed using the actual compiled controller, CP9 maritime materials,
and actual realtime channel runtime with synthetic snapshots, in Chromium at
1366x768, 1920x1080, 600x800 and 320x640 (56 assertions, zero page errors).
This is not a hosted or actual AV test, nor a rerun of the full PixiJS suite.
The repository browser check includes the new fragment and retains the
existing real PixiJS checks. Run it and the board/localization contracts in
the actual checkout before committing. No production activation.

## BOC04 acceptance status

Rendering, HUD, local tutorial, audiovisual feedback and saved result
presentation are implemented, but final art parity and full end-to-end
presentation acceptance are not certified. Next, verify all four avatar modes,
shared radio/chat, rejoin/rematch, result display and actual video/audio in
real rooms; record actual device FPS and resource budgets in BOC06. Do not
claim BOC04 final acceptance from these isolated tests alone.
