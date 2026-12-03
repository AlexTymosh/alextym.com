# SP07.5.3 r05 — runtime stability candidate

Base: `2e4a85c8a1fde1da91e65afde6ff16ce8b7ada21` (PR #344 merged).

## Scope and verification boundaries

- A01–A02: preserve a same-scope presentation on ordinary revision lag; sanitized display-only envelope for retryable errors; render a public waiting table during reconnect or missing view. Private projections are still cleared at connection, room and scope fences. The waiting shell can replace the renderer across those fences; continuous component identity across every fence is not claimed.
- A03: independent bounded socket reader handles ping while the authorized command loop awaits storage; one socket writer lock. Authentication and game command validation remain unchanged. No additional provider calls.
- A04–A05: narrow SamePlace identity adapter distinguishes expired/invalid credentials, revoked/disabled identities and retryable provider failures. A stale WebSocket credential requests a new ticket; an HTTP 401 on a new ticket displays a separate authentication-required status. Explicit sign-in may still be necessary; no silent renewal of expired HttpOnly session cookies.
- A06: media re-consent prompt returns after loss of an established media session. Automatic restoration of prior device selections and processed camera backgrounds is not implemented; no unconsented raw capture.
- A07: missing seated participant message; A08 needs integration and real reconnection acceptance.
- B01–B07: compact seat preview border/heart, first dealer label, geometry-based widow flight, hide discarded slots and eye while preserving bidding, remove cancel button in without-three confirmation. Visual acceptance outstanding.
- C01: video element transform reset; actual mirrored source not reproduced. C02–C04: immediate effects and image selection, styled selects. C05: diagnostic overlay in self controls. C06: hide game channel control and reject game-room channel changes on server.
- D01–D06: not implemented. A new consent-isolated system location requires a separate full review of location contracts, ACL, media routing, scene ownership and invitations. Existing lounge channel control remains in place.
- E01–E09: isolated unit tests included; full CI, emulator, fault injection and live 60-minute three-player acceptance not run here. No claim that the exact 100-second disconnect has been eliminated.

## Acceptance

1. Start a game, execute bids, discard, play, pause/reconnect; record whether any white technical screen is visible. Test same-scope revision lag and access-fence changes separately. No private cards or actions on a revoked scope.
2. Block provider verification for a bounded interval in emulator/testing; verify heartbeats respond without game data being newly authorized. Verify expired credential and revoked account separately.
3. Three clients converse without moves for 60 minutes. Compare UTC close stage, ping age and browser diagnostics. Include disconnect and fresh ticket/rejoin; do not treat green CI as evidence of a stable production hour.
4. Verify discard and widow flights at 80–140% and common desktop/mobile sizes. Reconnect during a flight and after it finishes. Verify without-three confirmation and no discard-eye after hiding.
5. Confirm background processing never exposes raw video on failure, media remains off without consent, and room-channel changes from game clients are denied.
6. Run full CI and inspect the Git diff; no changes to frozen legacy Preferans or paid-provider configuration.
