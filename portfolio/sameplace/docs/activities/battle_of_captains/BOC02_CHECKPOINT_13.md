# BOC02 checkpoint 13: generated realtime contracts and Captains projection boundary

Reviewed base: `bbe427eac169a49ca8e47b12e5ced5a6f2f2d9e3`, main `cecdeed3cfe4a80566759dbf04c958567f5b012e` (ADR 0016 and ADR 0018 included).

CP12 backend CI: 2755 passed, 13 skipped, one warning. The two-client ASGI test and both shutdown tests passed. All five CI jobs subsequently passed.

## PR376 synchronization

Main advanced to `4dc608b66c1c396c4fc9c95bab030d4759628d2a` after the original package was prepared. The sole overlap is the SamePlace contract test command in Taskfile.yml. The revised installer merges the reviewed main and retains both new Domino tests, the existing realtime-channel test and the CP13 projection test. No Domino source is changed by CP13.

## Changes

- Eight closed, strict realtime DTOs in `contracts/realtime.py`. Existing wire names and fields remain unchanged: start, attach, pause, input, player snapshot, spectator snapshot, unavailable and error. No new socket or endpoint. The transport validates control frames using these DTOs, and MatchOwner validates steering and outgoing snapshot shape before existing bounded serialization. Socket identity, fencing, byte limits, sequencing and recipient-specific authorization remain outside the DTOs. Player and spectator envelopes are disjoint; no authority is accepted from an input message. Generic `JsonValue` payloads still require game-specific validation.
- The existing `activity_contract_types.py` generator includes the eight DTOs. `wire.generated.ts` gains the generated declarations in its existing sorted order; RealtimeChannel consumes the generated structural types instead of independently authored envelope types. Runtime browser parsing remains mandatory.
- The Captains-specific frontend projection parser rejects malformed dimensions, ownership arrays, seat references, coordinates, net indices and invalid boat metadata. Summary-only spectators never receive a board from this parser. This is the boundary for the future renderer, not a rendered game or a registered client adapter. No UI code receives a new game registration or an availability override.
- The existing `frontend:sameplace-contract` task includes the new projection tests. No new configuration or provider.

## Local verification and limits

- 39 Node tests passed: 21 existing RealtimeChannel tests and 18 Captains projection tests. Strict TypeScript compilation used the local generated realtime declarations and the existing JsonValue alias, without the full frontend dependency tree.
- 34 isolated Python tests passed: 16 new DTO/control tests plus 18 existing transport, fairness and shutdown tests. The harness used a strict Pydantic Contract equivalent to the reviewed base and import stubs for inaccessible host infrastructure. Full generator equality, Ruff, actual ActivityHost and production frontend builds are CI gates, not locally proven.
- Separate synthetic eight-boat domain run: 600 ticks, 200 sampled real board projections. All 200 passed both the player wire DTO and the Captains frontend projection parser. Additional DTO validation alone: median 0.690 ms, P95 0.965 ms, maximum 1.977 ms; largest compact sample 19,315 bytes. This excludes serialization, full lock contention, network and AV costs. Re-measure on the target server; validation occurs under the existing snapshot owner/Hub locks.
- The patch installer validates exact HEAD, main, branch, working copy, source blob hashes and anchors before writing. It does not modify GitHub or deploy. The generated TypeScript insertion uses the same existing generator algorithm with the new schemas; CI verifies the full file against the complete generator.

## Remaining work

The gameplay renderer, keyboard/pointer controls in ActivityWorkspace, launch/attach UI, reconnect UX, terminal results UX and actual browser-to-server play remain outstanding. Do not publish Captains or claim BOC02/BOC03 acceptance from isolated tests alone. The server snapshot schema remains intentionally generic; future changes to module-specific projection fields require a coordinated adapter revision. Continue using ADR 0016 registration and ADR 0018 lifecycle; no separate per-game flag. No production registration, ranking, Render configuration, or changes to other games.
