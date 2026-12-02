# SP07.5.2 — reliability and presentation candidate

Base: b2aa68c37c1e4fefb8b55755850fe3bf7f79ad22 (#339 merged).

## Implemented candidate scope

- Explicit self-admission for the inviting organizer. Joined guests may wait before the organizer arrives. No new membership permission is implied by an invitation.
- Native modal for setup and measured table height in lobby. The organizer alone controls initial setup and start for the explicit invitation flow.
- One best-effort re-entry request after authenticated WebSocket reconnect in the same mounted parent room. Never reuse old private projections or auto-resume a paused session. No new periodic reads.
- Original undo icon, discard slots and labels, server-budget counter display, and phase-scoped misere offer. Show correction errors in the open dialog and do not dismiss on failed submission.
- Return exact notebook history when it fits existing AuthorizedView and frame limits. Otherwise retain recent values and remapped latest marks. Full paging for long histories remains unimplemented.
- Favorites first, basic favorites/all filter, smaller cards, concise directory heading, and outside-dismiss marked popup menus. Preserve directory privacy checks.

## Acceptance gates / remaining work

- Full CI, real ASGI socket tests, Firestore Emulator, and three-player browser acceptance have not been run in the authoring environment. Source patch anchors are pinned; no deployment or provider setting changes.
- Reproduce the reported defender claim with the exact contract, played tricks and postings; the added deterministic regression is not proof that the observed live failure is fixed. Do not change frozen rules based only on a reported symptom.
- Capture close reason, heartbeat lag, authentication and provider status for repeated disconnects. Same-tab re-entry is not automatic resumption, new-tab takeover, or restart recovery.
- Verify correction of hill/vist and legal open-pool entries; a closed pool cannot be reopened by a UI adjustment. Long ledger paging and original shared review parity remain follow-up.
- A separate social/directory scope should introduce all four real filters, room-scoped permission-checked aggregates, notebook binding and photo variants, invitation popularity and opt-in badges. No fabricated counts or additional polling. Privacy-hidden occupants remain hidden after manual refresh.
- Browser acceptance at 1366x768, 1920x1080, ultrawide and zoom 80–140%; verify modal covers media buttons, waiting message, counter and discard controls, and no private data after revocation.

The original `portfolio/preferans` project is frozen. No additional cloud services, fees, or schema migration are introduced by this candidate.
