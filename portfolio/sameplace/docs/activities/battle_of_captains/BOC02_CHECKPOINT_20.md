# CP20 - retirement cause and organizer handoff regression

Base: PR370 `569267a157c3418adc5abd8682d73b9a79842003`, main
`9944f736b0005ec12c8cedad857c66a4f7c7e4c6` (PR384 integrated).
CP19 contains all eight intended files. Backend CI run 48117965723, job
147660428046: 2817 passed, 1 failed, 13 skipped, 1 warning. The failing test
is `test_transport_disconnect_handoff_at_grace_deadline`: at the deadline the
old organizer remains recorded instead of the authorized successor. This is a
real failure, not a formatting or runner problem.

## Root cause and fix

A disconnected controller is retired by the kernel after the grace deadline.
CP19 then treated every retired controller as a naturally eliminated organizer:
any remaining live tab could satisfy `_organizer_present`, reset the absence
clock and prevent handoff. The same distinction matters for orphaned pauses.

- Add an internal, monotone `retired_by_departure` flag to the generic runtime
  controller. Only the host retirement path (explicit DNF or grace expiry)
  sets it. The existing pure-engine retirement hook does not set or reset it.
- Organizer presence and confirmed departure now also use that flag. A second
  tab does not restore a forfeited administrative role. Ordinary reconnection
  before expiry still retains the original organizer; natural elimination with
  an admitted live tab preserves administration, without restoring steering.
- With an authorized successor, use the existing CP19 transaction, exact role,
  binding and lock checks. With no successor, preserve the existing orphan
  pause timeout and deny old organizer control at the runtime boundary. The
  durable organizer identity can remain historical until a successor exists;
  a status summary alone is not authorization to pause. Improving the no-
  successor UI state belongs to presentation/integration acceptance.
- No persistent schema change, new wire field, per-tick provider operation,
  extra connection, role grant, catalogue override or change to tabletop games.

## Tests and evidence

Preserve the previously failing assertion. Strengthen it to check the second
lease is actually alive, that the former organizer can receive only the
spectator projection, and that pause is denied. Add owner/MemoryStore tests for
an expired organizer with no successor and for a naturally eliminated organizer
who remains present. Extend the production-registry ASGI catalogue test with
an explicit departure of a paused organizer, a successor's fresh snapshot in
the same epoch, lock release, and resumption through the existing socket.
The original one-human and non-organizer departure cases are preserved.

Local verification: nine exact patch anchors checked against the pinned GitHub
source. A small isolated regression harness using the fetched CP19 controller,
retirement and presence method fragments, CP19 continuity policy and fake
Hub/engine reproduces the old deadline failure and passes the corrected handoff,
no-successor, natural-elimination, reconnect and explicit-departure cases.
Installer syntax checked. This is not a full checkout, Ruff or full integration
run. Execute scoped Ruff in the target repository and await actual CI on the
new head; the added ASGI and owner tests have not been run locally.

## Scope and next gate

Use existing PR370 and normal synchronization with main; a concrete anchor
conflict or actual Git merge conflict requires review. No full local task CI.
BOC02 is not accepted until exact-head CI and remaining lifecycle/transport
acceptance are established. Do not start a separate feature branch, weaken
security tests, or change the approved maritime visual references. Browser
handoff, repeated matches, real network/media load and renderer acceptance
remain later work. No production publication or paid service changes.
