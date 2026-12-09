# LAUNCH01A — common preparation consent foundation

Base: `6bd461445e813ad2279105fe29f0ae847e3c951a` (#396 merged with green application CI). Product authority: [Room & Activity Lifecycle v2.0](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md), A03/L01/L07. This is a first, intentionally narrow LAUNCH01 checkpoint, not the full launch contract.

## ROOM01 evidence

Integrator report `report-2026-12-09T16-41-04-183Z.json`: seven of seven local real-ASGI/MeshProvider RTP scenarios passed, 8.715 seconds elapsed. The report references `722d86eed176b9fc51d2a06d96682eea188a8714`, dirty working tree (the acceptance harness before its merge). The later merge of #396 passed application CI. The report shows nonzero inbound audio and video byte growth on all expected directions: 12 in the four-participant lounge, 6 among the three remaining lounge participants during guest cutover, 4 across the two separate groups, and 12 after return. Scenario durations are not media-only latency or percentile measurements. No TURN, WAN, production authentication, Next.js UI or hosted acceptance. R14 is partially verified locally; other outstanding ROOM01 gates remain open.

## Changes

- Reuse NextGameLobby rather than introduce another lobby or persistent state. Reapplying a canonically identical validated configuration preserves the existing consent, selected roster, proposal identity, revision and original expiration. Revision and authority checks remain mandatory. Object order does not change the comparison; JSON scalar types remain distinct. No new provider I/O.
- Actual configuration differences still require fresh consent. At this stage all configuration differences are conservatively material; module-specific difference presentation and incremental consent are not implemented. Same-configuration submission does not extend TTL. The existing proposal ID is preserved for exact create retries; no new cross-endpoint receipt policy is introduced. The space adapter no longer clears spectator preferences on an unchanged submission. Game-master willingness is enforced by the shared lobby, even when the legacy caller does not check it separately.
- Preparation controls respect the inviting organizer boundary already used by the server, rather than displaying the editor to every room organizer. Invitations use the supported module's local artwork: cards for Preferans, drawn domino tiles for Domino, trusted adapter art for other registered compatible modules, neutral fallback for unsupported modules. The artwork does not authorize admission.
- No generated wire schema changes, no Firestore writes/listeners introduced, no game engine or media provider changes.

## Verification and remaining work

Eight focused pytest cases cover unchanged config, actual config changes, typed JSON values, authority/version/expiry, game-master consent and exact promotion retry. Run full contract, integration, RTP regression and application CI before merge. The checkpoint is not full L01/L07 acceptance: private setup before invitation, role-aware invitation consent, material diffs, automatic readiness, one-click launch across modules, late entry rules, seat authorization, rated early finish/voting and next-game lifecycle remain subsequent work. Hosted ROOM01/TURN and multi-client long soak remain mandatory before release certification.
