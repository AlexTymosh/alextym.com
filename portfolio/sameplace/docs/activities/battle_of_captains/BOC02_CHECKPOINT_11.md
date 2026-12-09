# BOC02 checkpoint 11: transport fairness and ASGI acceptance candidate

Base `a658af79427b937a6d897007a0871bfa0863bb08`. Main `cecdeed3cfe4a80566759dbf04c958567f5b012e`. CP10 backend CI: 2746 passed, 13 skipped, one warning, including 13 transport tests. No new registry entry or publication.

## Changes

- Repeated cancellation of a socket coroutine must not release the serialized worker lock before the in-flight thread returns. Wait on the shielded worker until completion, consume exceptions, and propagate cancellation. No new task per tick beyond the existing worker and scheduler.
- Optional game snapshots skip an already occupied socket send lock and skip delivery revalidation when the driver worker is busy. Do not enqueue obsolete physics for a control/heartbeat sender. A skipped send does not advance the cursor.
- Use a one-second ASGI send timeout for game snapshots only. A timed-out socket follows the existing close/error path (stage `game_snapshot_send`). This is a conservative candidate setting, not a measured WAN throughput target. No lock held during network I/O other than the existing per-socket send lock. Once bytes are handed to ASGI they cannot be revoked. A client with a blocked send may still miss its own heartbeat and reconnect; other clients and simulation are independent of that send.
- Add direct ASGI two-client test with real room router, real Hub tickets and admission, shared ActivityRuntime, actual ActivityHost and MemoryStore, test-only Captains registration. The test creates a synthetic child scope, uses host ready/start, pauses one peer's ASGI game send, checks another peer's ping and input acknowledgement, then reconnects the original controller and checks generation and epoch. Identity and storage provider are injected; no actual network or media transport. The test includes bounded waits and shutdown. This is not hosted acceptance.

## Gates

Six focused fairness cases and existing protocol cases cover busy locks, cancellation, send ordering, denied packet, and timeout. Run the actual ASGI test and full regression suite in GitHub CI. The full repository is not available in the authoring environment. No proof of actual slow WAN behavior, WebRTC fairness, authorization coverage outside the existing policy paths or production readiness. Continue with real multi-client acceptance, organizer lifecycle and frontend protocol before trusted production registration under ADR 0016. No new service, socket, provider or environment flag.
