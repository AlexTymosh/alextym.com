# BOC07 — Firestore Emulator acceptance

ROOM01H integrated at `0361e5922b08924e5e14f9c551e851a4eab1969b`, tested
browser tree `ce213fca3d2ba1660e8dc568f9a8fdd92985fe28`.
Report `report-2026-12-09T16-34-25-290Z.json` passed all 25 component stages
for 2, 6 and 8 participants. Previous 12 local repeated-round windows are
component evidence, not an actual multi-device session.

## Provider gate

Reuse the production-registry ASGI multiplayer scenario (6 humans + 2 bots,
8 humans, observer and two rounds). MemoryStore remains the default. For
explicit opt-in, seed an isolated randomly generated `demo-captains-*`
project using the production FirestoreStore and AnonymousCredentials, with
loopback emulator only. Read-only provider assertions bypass the runtime
adapter solely to check persisted records; no alternate runtime cache.
The existing scenario verifies actual start, acknowledged input, scope/chat,
multitab signaling, rebind, result, rematch, lock release and retained result.
Only the game deadline is accelerated; synthetic identities and no actual
browser or RTP in this provider test. Existing MemoryStore profile is not
run for the emulator. Cleanup targets only the unique demo project.

Run both normal regression cases and both emulator cases explicitly; require
zero skips/failures in the opt-in cases. No production configuration changes,
public release, or automatic PR merge. Emulator evidence does not certify
Firebase quotas, WAN, real media, Firestore security rules (Admin adapter),
full app, hosted monitoring, artwork or 4–5h physical-device acceptance.
These remain mandatory gates unless explicitly deferred by Owner.
