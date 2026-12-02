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

## r02 recovery and diagnostic acceptance

Same-tab recovery tracks the last server-confirmed child-room membership only. It re-enters using the current connection proof, with at most four requests per outage and ten-second request deadlines. Transient failures are retried after 1.5, 3 and 6 seconds (or a longer bounded Retry-After). Successful HTTP responses wait for the authoritative joined snapshot; a missing snapshot allows another bounded admission attempt. Terminal access errors, an invitation, explicit leave, unmount and scope changes stop retries. A late snapshot must not reverse explicit leave intent. No automatic resume or capture is permitted. After failure, use the activity directory manually. This does not resolve restart or tab-takeover behavior.

Use an authorized three-player test room. Record the visible last-disconnect code, WS close code, pong age, timer lag and online duration during the reported periodic failure. Diagnostics remain in browser memory; no raw credentials or provider data. Enable FPS diagnostics to see the last disconnect after reconnection. Compare with backend logs at the same wall-clock time. Disconnect one player briefly and verify bounded re-entry, preserved score, no duplicate moves, no automatic camera/microphone activation, and host-authorized resume. Test an explicit leave, a denied grant, a changed activity, a 429 cooldown, and a hidden/background tab. Record observed results and never treat a green CI as proof of a fixed live incident. The six isolated controller tests pass; full CI and live acceptance are still required.

## r03 notebook and score acceptance

A player opens the expanded paper and explicitly opens the full journal. The existing activity/view POST accepts paired notebook_offset and notebook_revision fields. The host checks current room, activity scope, player seat, module entitlement, revision and durable child grant; it rechecks the ACL and grant before returning an AuthorizedView with no actions and only notebook_page content. Each page contains up to 20 postings with their exact cumulative cell balances. No client-supplied identity, stored private cards, new endpoint, polling, dependency or provider is introduced. The journal is discarded on revision, connection, role or activity change; reopen it for the latest revision. Existing inline notebook navigation remains for short exact histories; the paged journal is a separate read-only table, not a complete historic SVG reconstruction. Older records lacking ordered corrections remain explicitly incomplete. The existing state-size ceiling remains in force.

Verify a long sheet with manual hill, pool and directed vist corrections, including negative adjustments and rejected values; compare journal values with the final paper and ledger. Verify a defender claim after actual completed tricks and a partial trick, rejection and repeated voting; do not modify the original rules without an exact reproducible incident. Open the journal as a player, then change the activity revision or remove access; stale pages must be discarded and spectator requests denied. Validate the modal and scroll at the target laptop viewport. Full repository CI, authenticated HTTP/Firestore Emulator acceptance, live network diagnostics and functional/visual parity are still required before merge.
