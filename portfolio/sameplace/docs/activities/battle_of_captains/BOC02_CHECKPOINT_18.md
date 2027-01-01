# CP18 - confirmed departures and bounded snapshot delivery

Base: CP17, PR381 integrated, then reviewed PR383 integration. The production
catalogue defaults are unchanged. PR383 retains explicit Domino exit recovery,
shared activity reentry changes and both games' complete CI commands. Captains
confirmed departures remain server-authoritative and independent of Domino UI.

- Explicit leave of a pinned human is recorded in the existing activity scope.
  Reentry in the same room does not erase the departure. Ordinary transport
  loss retains admission and the existing 30-second grace period.
- Until the scheduler persists retirement, pending confirmed departures fence
  inputs, grant issuance, reconnect and snapshot delivery. Retired humans
  may observe only with the existing authorized spectator policy. A new
  match starts with an empty departure marker. No new storage or wire fields.
- Expiration and explicit retirement of the same binding at the exact grace
  boundary settle once rather than interrupting the other players.
- An optional snapshot may survive a small scheduling delay: up to 100 ms
  since creation and two simulation ticks at 30 Hz. Authorization, controller
  generation, retired roster and phase still have exact checks. Pause/resume
  increments an internal phase revision, preventing delivery after a phase
  cycle even when the tick does not change. In-flight bytes remain nonrevocable.
- No extra WebSocket, media subscription, Firestore tick writes or ranking.

Acceptance: deterministic kernel tests, real Hub/MemoryStore owner tests,
existing production-registry ASGI launch test with explicit leave/reentry.
Run the complete repository CI before acceptance. These changes do not
implement organizer transfer, an automatic unpause, final art or AV load tests.
