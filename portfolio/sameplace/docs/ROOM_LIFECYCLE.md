# Room lifecycle, consent and recovery

> [Lifecycle Standard v2.0](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md) is normative. Current implementation is incremental: see [ROOM01 status](ROOM01_IMPLEMENTATION_STATUS.md) and [ROOM01B](ROOM01B_NAVIGATION_AND_MEDIA.md). Invitation acceptance moves only the accepting participant; organizer entry is a separate action. Automatic child recovery uses fresh authorization; an unbound preparation is recovered only if it still exists. Legacy close/rematch/start behavior is subject to LAUNCH01 migration.

## 1. Independent state machines

- Durable child: absent -> created (draft) -> bound to an ActivitySession -> retired (only empty/terminal; session retained). A descriptor may persist with zero occupants.
- Invitation: pending -> accepted / declined / expired. Invitation state is process-local, bounded and expires after 120 seconds. Acceptance persists a grant; pending and decline do not. A retry after a lost response should inspect the directory.
- Presence: lounge -> joined(child ID) -> lounge / disconnected. Leaving is not grant revocation. Reconnect starts with fresh root authorization; choose the saved child in Locations. A server restart cannot make someone present from a durable record.
- ActivitySession: configuring -> ready -> running -> paused/final review -> completed/abandoned/archived, under the existing ActivityHost. Ready consent and controller generation are specific to rules, roster and connection. No animation or room navigation starts a game implicitly.

## 2. User flow

1. Parent organizer selects an available activity and recipients (all eligible people by default, excluding the organizer who enters directly). Send one invitation. There is no rule form in the invitation. The native modal has the approved card artwork, short text, primary enter and secondary stay actions. It is independent of drawer state.
2. Each acceptance validates current parent membership, module entitlement and sender authority, then records the durable grant and moves the person's live presence. Decline keeps the person in the lounge. Nonrecipients cannot enter by guessing the invitation ID.
3. Inside the child room, the organizer configures the game. Current SP07.4 retains the existing setup/roster/ready protocol, but the controls are rendered before gameplay, not below the table. SP07.5 consolidates setup into configuration, one readiness per final roster/rules and explicit start, with automatic default seating for exactly the allowed number of players. Do not bypass readiness to reduce clicks.
4. During play, the server authorizes commands against the bound activity and live child scope. If a player exits, existing technical pause and seat-lock release protect the saved game. If a spectator exits, a pause is not required solely for that spectator.
5. From the lounge Locations panel, filter All, Games or Unfinished and select a permitted saved room. The same durable room ID and activity ID are reopened; no new invitation. If another foreground space/active game occupies the root, display the constraint and do not silently switch the others. Resume the existing game after required players rejoin and complete the host readiness protocol. Other people remain in the lounge.
6. Organizer close returns live people to the lounge. Draft/terminal descriptors may be retired; an unfinished game is not deleted. Revoking root membership is separate from leaving or closing. A user may not use a stale grant after the parent membership changes.

## 3. Concurrency and failure handling

Hub owns one meeting-local mutation reservation for durable create/accept/join/leave/close/watch. Existing lobby promotion has its own bounded reservation. No Firestore I/O is under Hub.lock. Capture the server proof, space reference, room epoch and activity revision, reserve the local mutation, run the authorized transaction, and revalidate the captured live facts before applying presence. Always release reservation in finally. A process failure after durable commit may leave an empty child or a grant without live presence; this is safe and recoverable from the directory. Do not fabricate a successful live transition. A close that committed before its live update can be retried/left even when the descriptor is gone. A stale or missing response is a reconciliation case, not permission to replay private state.

Activity Host create has its existing deterministic receipt key; bind the child in that same transaction. If the response is lost, status recovers the binding. New invitation creation currently uses server-generated stable child IDs per transaction, not a client request receipt: an ambiguous network retry after a process loss may leave a bounded extra empty draft. The directory exposes such a draft to its grant holders; organizer can close it. Durable invitation receipts and concurrent room maps are future improvements, not claimed as implemented.

Root ACL mutations use the existing host fence to prune grants for removed/blocked members and pause/release incompatible active games. Every new admission still rechecks the parent and licence. A stored grant does not overrule a revoked entitlement. The epoch and response reauthorization protect the parent scope. Full concurrency acceptance must test simultaneous join/leave/start, close during setup, revocation during an HTTP response, lost responses, reconnect, multiple tabs and backend restart; passing the pure model tests does not establish race-free operation.

## 4. Navigation, media and privacy

One root WebSocket and existing WebRTC provider remain mounted while switching rooms. An isolated room uses its stable child ID as media channel; guests still in lounge do not get its streams. Returning restores lounge routing. The old `lounge/table` marker survives only as a compatibility projection for decor/music/assistant, never as authorization. Shared cross-location audio is no longer permitted (scope protocol 2); private card/seat permission is independent of audio. Child directory returns counts only for accessible rooms, and never exposes grant lists. The current room list is inside the parent meeting, not a global aggregation across all roots. The public root directory and account-wide unfinished filter are planned for SP07.5 with bounded authorized reads.

## 5. Acceptance and resource bounds

No periodic database polling for every room, no automatic recreation of all rooms at startup. Stored metadata uses the existing bounded store, and game state retains existing transactional limits. Before production promotion, run the gates in SP07_4_ACCEPTANCE.md with a matching frontend/backend commit and real authenticated browsers. Do not start bots or Domino if re-entry, privacy or session recovery fails.
