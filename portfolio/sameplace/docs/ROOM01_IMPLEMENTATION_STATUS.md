# ROOM01 — implementation candidate and acceptance status

Base: `0d2791b7dc2c94ce73733d926fdceb1d2fc81f8a`.
Normative product specification: [SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md). The approved specification is copied unchanged. This candidate does not certify its implementation in full.

## Rebase after Oligarch (PR #369)

The Oligarch merge changed `Taskfile.yml` and `ActivitySpaces.tsx` in the ROOM01 source set. The revised installer uses the new exact blob IDs, preserves the Oligarch session adapter and new test commands, and migrates the Oligarch multiplayer mode assertion and synthetic browser fixture to scope protocol 2. All touched existing files are pinned. The Oligarch engine, registration, entitlement and edition-authoring files are not modified. The specification is byte-identical to the approved document. This rebase does not establish application CI or Oligarch end-to-end acceptance.

## Included in this candidate

- One authoritative, viewer-scoped media projection from the existing meeting and activity-space state. Strict equality of media scopes replaces the legacy shared-room mode. Existing admission ACLs and child grants remain authoritative.
- Revision- and meeting-fenced media state, synchronous pruning of disallowed client peer connections, and rejection of old client media joins that do not support scope protocol 2. Existing media provider and permitted peer connections are retained where possible; local capture is not normally restarted for a location change.
- Media delivery before game projection work in the WebSocket loop. A newer meeting sequence must not cause signaling to be drained against an older room snapshot.
- Individual game and gossip invitation acceptance; organizer entry is separate. Game invitation TTL becomes 120 seconds. Preferans preparation no longer holds accepted participants in the lounge. Existing game start authorization is retained.
- Preparation UI follows confirmed location rather than waiting for the game projection. Loading fallbacks include media controls.
- Session-storage hint for recovering a previously confirmed child location; existing server authorization and explicit leave suppression remain in force. A hint cannot grant admission. This is not full gossip or restart recovery.
- Stop the existing lounge music player in gossip; this is not implementation of a per-location radio controller.
- New unit tests and updated expected behavior for the existing media, invitation, game-room, and browser harness tests. New scope tests wired into Taskfile.

## ROOM01B follow-up

The original candidate was merged in PR #388; application CI passed before merge, not the optional real media transition acceptance. See [ROOM01B](ROOM01B_NAVIGATION_AND_MEDIA.md) for new scope, remaining limitations and checks. This historical document is not a claim of full ROOM01 completion.

## ROOM01C follow-up

PR #389 was merged after successful application CI. The next checkpoint [ROOM01C](ROOM01C_LOCATION_CHAT.md) implements candidate B09/R12 local chat; common history remains intact. Independent radio, complete transition coordination and actual backend AV acceptance remain outstanding. See that checkpoint for verification limits.

## ROOM01D follow-up

PR #390 merged with successful application CI. [ROOM01D](ROOM01D_LOCATION_RADIO.md) adds the independent location radio candidate (B10/R12). Remaining work includes full transition coordination, complete recovery, metrics and actual backend AV acceptance. No new paid infrastructure.

## ROOM01E follow-up

PR #391 was merged after successful application CI. [ROOM01E](ROOM01E_TRANSITION_RELIABILITY.md) adds explicit transition guards, bounded receipts and backend transition metrics. R12 chat and radio candidates are merged, not hosted-certified. Full recovery, directory, cross-endpoint reconciliation and real AV acceptance remain open.

## ROOM01F follow-up

PR #392 merged with green application CI. [ROOM01F](ROOM01F_RECOVERY.md) fences automatic child re-entry and deferred leave. This does not certify R11 or the full ROOM01 release gates.

## ROOM01G follow-up

PR #393 merged with green application CI. [ROOM01G](ROOM01G_GOSSIP_RECOVERY.md) adds bounded private conversation return, without reviving an empty conversation or a lost process. Hosted acceptance, cross-tab races and full lifecycle coordination remain open.

## ROOM01H follow-up

PR #394 merged with green application CI. [ROOM01H](ROOM01H_MULTITAB_MEDIA.md) addresses surviving-tab endpoint cleanup and adds concurrent transition/publisher regression coverage. It does not certify actual browser RTP, cross-tab recovery hints or the complete ROOM01 lifecycle.

## ROOM01I follow-up

PR #395 merged with green application CI. [ROOM01I](ROOM01I_RTP_ACCEPTANCE.md) supplies an opt-in four-context real ASGI/WebRTC acceptance harness and updates the six-client recovery adapter. PR #396 also merged with green application CI. The integrator supplied a passing local RTP report for seven scenarios, captured on the working tree before merge. See [LAUNCH01A](LAUNCH01A_CONSENT_FOUNDATION.md) for the evidence boundary.

## Not complete — do not certify ROOM01 or deploy as accepted

| Specification acceptance | Status |
|---|---|
| R01–R05 | Candidate changes; end-to-end behavior not verified. Invitation reissue and all cancellation cases still need verification. |
| R06–R08 | Scope fence unit tests pass; actual UI and WebRTC cutover tests pending. |
| R09–R10 | Existing authorization reused; concurrent revoke/transition, lost-response and idempotency tests not complete. |
| R11 | Child recovery and bounded same-conversation gossip return supplied; all-empty/restart fallback, cross-tab races and end-to-end acceptance remain open. |
| R12 | Local chat and radio implemented in #390/#391; hosted acceptance pending. |
| R13 | One-publisher policy retained; server-side concurrent join/move and disconnect/expiry regression tests added. Real multi-tab browser and recovery acceptance pending. |
| R14 | Seven local real ASGI/MeshProvider RTP scenarios passed on the pre-merge working tree. Packet-level cutover measurement, WAN/TURN and hosted acceptance remain pending. |

Other open work: shared LocationNavigator across all scenes; unified transition receipts/coordinator, scoped room metadata and source/target reconciliation; bounded transition metrics and Grafana panels; compatibility audit of all legacy consumers; document migration (ROOM_SDK, ROOM_LIFECYCLE, REALTIME_AND_MEDIA, superseding ADR 0016/0017 where necessary). LAUNCH01 and ROOM02 intentionally out of scope. No infrastructure expansion.

## Engineering and release gates

New and old frontend/backend cannot be mixed for media publication. Deploy a matched pair, not a mixed-version release; protocol mismatch must fail closed. A P2P application cannot guarantee revocation of packets already transmitted or enforce behavior of malicious endpoints by signaling alone. Verify isolation using actual audio/video RTP statistics and receiver-side measurements with ordinary clients, including delayed snapshots, reconnect and authorization revocation. No latency guarantees are claimed.

The package was prepared from GitHub source inspection, without a full local checkout. Installer dry-run validates source commit, blobs, anchors and payload digests before any writes. A complete application and CI run against the full repository is required. The isolated scope tests passed 4/4; TypeScript scope helper strict compile and installer Python syntax check passed. Full Python tests, application TypeScript build, Ruff, real browser/harness and hosted acceptance are pending. Chromium localhost smoke was blocked by the execution environment; it does not constitute a test failure in the application or evidence of a passing AV transition.
