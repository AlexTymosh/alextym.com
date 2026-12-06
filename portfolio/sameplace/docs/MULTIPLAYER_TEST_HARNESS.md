# SamePlace Multiplayer Test Harness

Status: R01 implementation candidate on merged `fb4f69e1d5715ee84f7da30e21cf3e482e399b13`. Opt-in local developer tool. No production runtime, game engine, UI, schema, authentication, storage, or deployment changes. Full integration execution is required on a complete checkout.

## Purpose and trust boundary

The launcher creates six separate Chromium browser contexts. Each receives a synthetic identity valid only in the isolated child Python process. The real `make_room_router` composition, production Preferans registry, Hub, ActivityHost, activity/room HTTP endpoints, WebSocket snapshots and media signaling run on a random loopback port. The browser-side client uses the actual HTTP/WS contracts and advertised legal actions. It does not render the Next.js site or execute React components; its diagnostic page shows only role, phase, revision, location, peer/hand counts and errors. Reentry in this tool is a real protocol join, not proof of frontend automatic reentry.

The server uses the repository's test transaction SDK adapter, serialized with a lock. Atomic JSON checkpoints in a launcher-owned temporary directory preserve only synthetic records through the explicitly requested test-process kill/restart. The server is never imported by production code. It cannot bind to a non-loopback address. The launcher passes a minimal environment, verifies its nonce at startup, blocks external browser HTTP origins, configures no ICE servers, assistant or external mail, and does not accept an external URL or production credentials. This is not a Firebase Auth test, Firestore Emulator, or a measurement of billed operations. The local transaction/write counts are fixture diagnostics, not quota estimates. No microphone or camera is opened and no media is sent; the real signaling scopes and peer rosters are tested.

## Running on Windows or another full local checkout

From the repository root, install the already locked frontend dependencies and Playwright Chromium if not present:

```powershell
cd frontend
npm ci
npm run e2e:install
cd ..
```

Run the opt-in target (Task uses the existing locked backend environment):

```powershell
task sameplace:multiplayer
```

Or from `backend`: `uv run --locked --extra dev node ../portfolio/sameplace/tests/multiplayer/run.mjs`.

Options (after `--` with Task): `--headed` shows the six browser contexts, `--moves 36` selects the number of progression commands (1 to 120), `--delay-ms 500` adds deterministic response delay (0 to 5000), `--soak-seconds 0` selects an optional idle game soak (0 to 18000), and `--no-restart` explicitly skips the process-restart scenario. The full default runs 36 progression commands plus the race/lost-response moves, and asserts a full deal was settled. Longer runs may naturally hit a final review or another unexpected state; the tool fails rather than invent an action. Real server rate limits are retained; on explicit HTTP 429 only, the client waits one rate window and retries once. No uncertain mutation is automatically repeated except the intentional exact-receipt test. A 5-hour soak is opt-in, local, and idle rather than five hours of continuous play.

Reports are written under `.tmp/sameplace-multiplayer/report-*.json`, with commit, scenario status, duration, sanitized diagnostic messages, count of fixture operations and skipped tests. A failed scenario stops dependent scenarios and exits nonzero; the remaining scenarios are not reported as passed. All browser contexts and the owned child process are closed at the end; synthetic checkpoint removed after successful cleanup. Do not commit reports or temporary files.

## Scenario coverage

| ID | Scenario | Checks |
| --- | --- | --- |
| M01 | Six distinct accounts, real create/invite/redeem and WS tickets | Six participants, all in lounge, five signaling peers each |
| M02 | Invite, decline, organizer accepts last, select three out of five | Confirmed seats, unchanged lounge location and signaling group |
| M03 | Guest loses socket before launch | Rejoin existing preparation using `existing_only`, rebuild invalidated roster |
| M04 | Atomic start | All five joined at table, three players and two spectators, one declined guest still in lounge, isolated signaling groups, forbidden outsider view/join and spectator command |
| M05 | Concurrent commands with same revision | One commit, one conflict, exact idempotent receipt replay |
| M06 | HTTP response intentionally discarded after commit | Same request ID returns same receipt; one revision change |
| M07 | Player loses socket and goes offline | Technical pause, disabled commands, same game and private hand after rejoin, stale generation rejection, signaling restoration |
| M08 | Organizer loses socket and goes offline | Same assertions |
| M09 | Full browser navigation/reload | New connection, explicit protocol reentry, preserved private hand |
| M10 | Kill isolated Python process and start a new process on same local port | Persistent synthetic checkpoint, new runtime epoch, recover same game and hands/score |
| M11 | Automatic legal passout/playing/settlement actions | Compare exact current fences, roles, public state, score and disjoint private hands at each revision; settle a full deal by default |
| M12 | Optional bounded idle soak | Periodic in-browser consistency and socket check, local transaction/write deltas |
| M13 | Intentional sheet discard and rematch | Real terminal result, explicit agreement, same table location/signaling, new activity ID, previous immutable result |
| M14 | Spectator explicitly leaves | Lounge location, signaling group membership, game continues |

No simulated client's action is derived from another player's hand, server storage, or engine internals. The harness controller can inspect all synthetic views only to compare them and check privacy. A spectator must not receive hand, discard, widow, command choices, notebook, controls or stored engine JSON. Legal open-hand disclosures to players are intentionally not treated as a leak.

## CI and remaining gates

The fast Node policy tests are included in `frontend:sameplace-contract`. The Python fixture storage tests run in the usual backend pytest discovery. The multi-browser suite is an explicit command, not part of every push. At packaging, Node policy tests (4) passed, JS syntax and Python bytecode checks passed. The full checkout was unavailable; an attempted Chromium transport smoke was blocked by local browser policy. Ruff, full CI, real six-browser suite and actual Next.js/WebRTC acceptance remain unverified. Run these separately, and investigate failed gates rather than weakening assertions.

Actual front-end rendering, automatic `ActivityReentry`, reconnect/leave UI consistency, microphone/camera, TURN/NAT, emulator contention, and hosted 5-hour Firestore/CPU/memory measurements remain separate acceptance gates. Existing `media-browser-check.mjs` tests local real media in its own loopback harness; no inference from signaling to RTP quality. Future modules can reuse the browser protocol client, fences, runner and reporting; supply a new module-specific action policy and scenario set instead of duplicating game rules.

## Reliable delivery extension

See [RELIABLE_GAME_COMMANDS.md](RELIABLE_GAME_COMMANDS.md). M06 now executes the compiled production dispatcher inside the initiating Chromium context, intercepts the real committed response, and asserts exact automatic replay. An additional scenario injects a 503 before the server receives the command. M07/M08 now execute the real ActivityReentry controller in the disconnected browser; no manual protocol join is substituted. Other scenarios and isolated storage remain unchanged. Full harness execution and actual React/AV acceptance are separate gates.
