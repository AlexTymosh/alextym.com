# ROOM01B — common location navigation and media acceptance

Base: `092a0412dce165f1696aed8d1d1f646fd0e2ab28` (merged PR #388).
Product authority: [Lifecycle Standard v2.0](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md).

## Scope

- A shared `LocationNavigator` mounted at the meeting shell, independent of the activity renderer. It derives the current location and permitted addressed invitations from the authorized snapshot, not from the selected game, route, or presence guesses. It lists the lounge, the current child or gossip/table location, and currently addressed invitations. Counts for the current location come from the viewer's scope. An unrelated gossip proposal or gossip roster is never rendered by this navigator.
- The existing activity and location endpoints remain authoritative; no new permission or Firestore operation is introduced. The existing lobby catalogue remains the route for choosing saved or new activities. No unsupported direct game-to-game switch is added while the parent has only one live activity slot.
- Explicit return to lounge and existing game-menu departure paths ask for confirmation when an unfinished session may be affected. Known spectators and terminal or unstarted sessions do not need a warning. If the authoritative game projection is unavailable, warn conservatively. The common navigator waits for a server snapshot, not a speculative UI or media move. Duplicate clicks in the navigator are locally fenced and the wait is bounded; the full unified server-side receipt/idempotency contract is still pending.
- A definite HTTP rejection restores the previous automatic child-reentry hint only while the same authoritative joined space and connection remain current. An uncertain result does not silently undo the voluntary leave intent. This is not full distributed reconciliation of every lost response.
- Automatic recovery of an unbound temporary preparation uses existing-only for all modules, not just Preferans; bound games still use authorized durable recovery. No change to game rules, persistence, access control, or publication policy.
- Browser smoke now connects transport before applying the scope fence; the previous fixture reversed those steps, while `transport()` resets its fence. Three actual MeshProvider instances with virtual devices test two-way growing audio/video RTP bytes, revocation/closure of an old connection, new destination connectivity, retained local tracks, stale A-B-A snapshots, retained authorized pairs and final teardown. The test uses synthetic authoritative snapshots and an in-page local signaling relay, not the real backend, physical devices, or internet. RTP counters prove receipt in allowed pairs; closing an RTC object and ending remote tracks is local cutover evidence, not a network-level measurement of packets after revocation.
- Documentation marks ADR 0016/0017 initial lounge retention and legacy shared audio as superseded. Approved specification remains unchanged.

## Verification

New navigation tests compile the pure model and actual scope fence with ES5 and run seven cases. The new generic preparation recovery test covers Preferans, Domino, Oligarch and a future module, both unbound and bound. The optional browser smoke and full application CI must be run against the complete checkout before claiming acceptance. Do not infer full typecheck from a syntax check. The package's PowerShell test runner uses npm, Node, uv and git without Task; Docker can be enabled explicitly.

## Outstanding ROOM01

- Server-backed complete location directory with stable IDs and closed-location metadata policy, including cross-scene entry to saved locations; current navigator is a viewer-scope UI plus existing catalogue, not a new directory service.
- Complete idempotent transition coordinator, expected-source binding, reconciliation across all endpoints, invitation reissue/cancellation race tests, multi-tab tests and recovery of gossip/restart/explicit exits.
- Independent authorized location chat and radio; shared common chat and legacy music remain unchanged.
- Metrics/Grafana and real end-to-end multi-client AV acceptance through the backend, delayed/reordered snapshots and authorization revocation. No guarantee of zero RTP interruption or network-level isolation is claimed.
- LAUNCH01: universal preparation, participant roles and consent, early termination, rating, rematch, invitation artwork, and cancelled preparation without eviction. ROOM02: handoff across independent parents. Parallel game locations remain deferred.

This checkpoint is not a certificate of ROOM01 completion. No additional infrastructure or paid service is required by these changes.
