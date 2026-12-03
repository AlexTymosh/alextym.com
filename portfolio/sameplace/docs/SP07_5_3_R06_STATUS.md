# SP07.5.3 r06 — Recovery and gossip candidate

Base: `db27c398aa092a7c6b7b5326211c8208720e11eb` (PR #345 merged).

## Changes and boundaries

- Media: retain an in-memory, five-minute resume plan for the same meeting and authorized conversation scope only, only for tracks that had been enabled. Stop capture and close peer links on transport loss. Fresh media admission and recovery of the original conversation scope precede restoration. An unavailable device/effect fails closed; no raw preview or raw outbound video while a saved effect loads. No persistent device consent or file upload. Recovery of gossip media also requires the same participant set; re-entering the lounge or a different conversation requires manual consent. New meeting, explicit leave, disabled media, occupied endpoint or disposal cancels recovery. A real browser may still require permission or manual device selection.
- Presentation: cache only an allowlisted public seat/renderer envelope, not private card state, events, history, hints or connection credentials. Render it through the same activity workspace during recovery, with empty connection and commands disabled. On definitive denial clear it. In-flight command responses are cancelled at the client connection/recovery boundary; the server remains authoritative for a command already accepted. The existing safe lobby remains the fallback before the first authorized render. Test component continuity and absence of animation replay in a real browser; a security fence may still require an inner subcomponent reset.
- Realtime: a suspended browser receives one bounded 8-second ping probe on wake rather than immediately closing an otherwise live socket. This does not renew a server lease by itself, bypass identity verification or extend an expired server lease. Ordinary missing pong still closes. The source of 1006 is not conclusively established.
- Gossip: one non-deletable built-in location per active meeting, no new stored room records. The sender and accepting guests move atomically; others remain in lounge. Invite only from lounge, never from a game. Direct entry is not allowed. Existing conversation prevents unrelated proposals. Media pairing and client peer selection exclude cross-gossip links even with room-wide mode. Room chat is not a private gossip chat. Closing an unrelated activity leaves gossip participants in their system location. The existing assistant context still does not support gossip; no private assistant context is added. A system preset is available in every parent room. The platform Owner can publish its scene preset, color and opacity through the existing versioned decor endpoint and record; ordinary room owners and designers are denied. The setting is per parent room, not a global cross-room theme. No delete operation exists for the system location.
- No scheduled Firebase reads, new service or paid dependency. Existing on-demand location commands retain room access checks; the explicit media reconnect uses existing signaling.

## Production observations (UTC, 2026-12-03)

Render deployment of #345 succeeded at 14:16:40. After the deployment, logs contain peer disconnects (1005) at 14:54:44 and 15:16:44, with last ping age 76,005 and 80,006 ms. Earlier logs are not evidence about r05. This is consistent with missing client pings or browser timer suspension, not proof of the cause. Compare browser diagnostic timestamps, visibility, timer lag and server stage for the same incident.

## Acceptance gates

1. Three clients converse without moves for 60 minutes; include a background-tab interval and wakeup. Record UTC close reason and ping/pong age. Disconnect deliberately and confirm the same user rejoins the same activity; verify the exact remaining counter time.
2. With microphone/camera enabled, test transport loss with no effect, blur, and local image. Verify raw video is never sent during effect restoration; test explicit disable, new meeting, device permission denial, revoked access and disposal. Verify no capture when not consented.
3. Inspect actual DOM identity of table on same-activity outage and recovery. Check no stale private cards on room/connection/revision fences or denied access; no animation replay; preserve responsive table at 80–140%. Check new activity creates a new scene.
4. Four clients: two accept a gossip invitation, one declines, another remains in lounge. Confirm both directions of A/V are isolated, old pair IDs fail, and game members cannot propose/accept. Return to lounge and verify pair rotation. Confirm no second unrelated group can intrude. Treat compliant-client WebRTC isolation as a functional boundary, not a malicious-client cryptographic guarantee.
5. Full CI and review of all changed code. Owner-only scene publication and live acceptance remain release gates.

## Checks executed during packaging

Four isolated Node tests (including mock media-device restoration), and four Python gossip-policy tests using a stub of the existing room-service guard passed. Full service integration tests, frontend typecheck, ESLint, real browser WebRTC, and full CI are not executed in the packaging environment.
