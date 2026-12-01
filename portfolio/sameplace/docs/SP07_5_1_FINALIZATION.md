# SP07.5.1 — Preferans presentation and realtime finalization

Status: integration candidate based on `eb9afc7bd5f7c7bcbf319837a1d4a563fd492931` (PR #338).

## Room and communication invariants

- The room is the durable identity; the activity is a replaceable session. Presence and admission grants are independent. A new party reuses an admitted child room and never overwrites the previous result, ranking, or session record.
- Use the existing meeting WebSocket, Wakeups and per-recipient authorized projection. Successful media commands and inbox revision changes must wake the existing transport. Keep the timeout as a recovery/maintenance mechanism, not the normal delivery path. No extra provider, socket, paid service or periodic Firestore query is introduced.
- Chat still uses revision-driven authorized HTTP reads. This candidate does not move private or persisted chat payloads into generic broadcast frames. Measure the actual latency under stable and cold-start conditions; do not claim a guaranteed target.

## Invitation and setup contract

The joined room members receive a bounded invitation response list (joined, declined, pending, expired, left), not the uninvited population. Invitees outside the room see only their own invitation. Names are already-visible invitation participants and are retained for the life of the live invitation. The organizer sets the canonical validated lobby configuration through the space API; all joined members see the same configuration. The start transaction validates matching configuration, membership, permissions, licensing, distinct seats and live connections. No additional player readiness click is introduced. The existing exact-three fast path is retained. With more than three participants the organizer's explicit seat selection remains local until start; participants see the selected dealer number if the local seating proposal is not available. The full shared roster editor is not implemented here.

## Presentation and dialogs

- RoomDialog and DialogActions are shared presentation primitives. Native modal focus and escape handling are used for invitations, confirmations, votes and media settings; the start card is a nonmodal overlay so media controls remain accessible. Module-specific wording, choices and command authorization stay in the module. No new global game-state SDK.
- Preferans uses the existing GameTable and notebook. Counter start/cancel are controlled by the authorized projection and appear only at the target avatar. The same media controls and settings are used in lounge and game; no new media transport. The main menu includes game management, location return and appearance settings. The original nostalgic room image is the background; transparency is a local display setting.
- Correction, discard-sheet and punch replacement actions live on the paper. Final accounting is projected from the frozen settlement functions. For new UI, the organizer can confirm once when replacement elections are complete. A compatibility path for older saved final-review sessions and games with a non-seated organizer retains the existing SDK multi-player review. The generic SDK review policy is unchanged. Technical loss still completes the party atomically; the public sheet-loser anchor enables the existing resize-aware tear scene. No hidden cards or external historical statistics are copied.
- After completion, each joined user may stay for a new party, return to lounge or leave the permanent room. Restart requires the organizer and explicit stay decisions from other currently joined users. The child-room binding is reset only after verifying completed lifecycle; new request identity includes the setup generation. The result and ranking records are not rewritten. One live game per parent remains the supported limit.

## Acceptance gates (not yet executed in production)

1. Three participants: pending / accepted / declined / expired status, organizer-only editing, matching pool/dealer on both guest screens, one-click start, no name leakage to outsiders.
2. Three-player real game: continuous scene and media, bid/trick/counter propagation, counter cancel at target avatar, media gear opens while lounge is hidden.
3. Score correction and final punch election on the open sheet; no prepare-final/abandon UI; organizer confirms; verify immutable result and correct ranking exactly once. Legacy review still works.
4. Discard sheet from different seats, animation at original anchors on 16:9, 16:10, 4:3 and narrow viewport at 75–125% zoom; reduced-motion preference; technical loss and no leaked private hands.
5. Each terminal choice is independent. Same child room can host a new session; other users cannot force restart; stale requests and nonterminal rooms are rejected. Verify result history unchanged after rematch.
6. Real WebRTC and inbox notifications use immediate wakeups; fallback still works; monitor provider read count, no notification loop or additional connections.
7. Full repository CI, Firestore Emulator, and production acceptance with three human players before closing SP07.5.1. Visual and feature parity of every original dialog is not established by syntax tests. This candidate implements the main command, vote, accounting and media dialogs; complete original shared-object and historical-ledger fidelity remains outside the verified scope.

Original `/portfolio/preferans` remains frozen. No cloud setting, billing, public flag or production deployment changes are part of this candidate.
