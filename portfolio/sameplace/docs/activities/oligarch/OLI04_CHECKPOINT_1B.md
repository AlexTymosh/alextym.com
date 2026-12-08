# OLI04.1B — six-context protocol acceptance candidate

PR #369, branch `feat/sameplace-oligarch`. Reviewed HEAD `d32f3c23341e03d1bc85dca0604c5dccaa7ead57`; main `97a087554418bab7853ff3de59d3a36e5d4bc7e5` is an ancestor (29 commits ahead, zero behind). CI 47915999157 and dynamic PR checks 47915992410 completed successfully on that HEAD. The existing OLI04.1A production-host lifecycle tests are present. This package adds four files only (runner, policy, policy tests, this document). No engine, host, SDK, registry, publication, dependency, production or shared frontend change. Keep PR open.

## Reuse of the existing harness

`tests/multiplayer/run-oligarch.mjs` uses the existing `server.py` and `BrowserClient`, actual ASGI room/activity routes and WebSocket projections, compiled production `ReliableCommandDispatcher` and `ActivityReentry`, Playwright's existing root frontend dependency and isolated loopback-only synthetic store. The launcher is separate from the existing Preferans scenario runner so its established acceptance checks are unchanged. It filters inherited environment, uses a random nonce, a fresh temporary directory and a checked local server identity. Local test publication is an API action in this disposable store only; the actual module default remains coming_soon. No paid resources, real user accounts, production tokens or Firebase credentials are required.

The generic activity space enters its isolated table channel after invitation acceptance, unlike the special Preferans preparation-in-lounge path. Use current lobby configure/intent/select/promote and individual ready/start, not the old Preferans predeal roster or direct start API. The default immutable city configuration comes from the existing verified fixture; the short express profile overrides only the test duration to 1,000 ms, not the product default.

## Scenario coverage to execute on a full checkout

- Two active players, three public-board spectators, one room participant declining the game invitation; or six active players. All six contexts have distinct synthetic identities. Verify default unavailability, explicit local room opt-in/publication, invitations, media signaling isolation, exact rule acknowledgement and explicit readiness. Outsider cannot join/read game; spectators cannot act/read notebook. Six-player third party cannot accept someone else's offer.
- Natural initial-order dice, private bilateral cash offer, recipient-only acceptance and replay of the exact same receipt; compare every viewer's public economic state and both endpoints' private offers. Check balances, asset/seat identity, bank building conservation, reservations, no hidden deck/seed exposure and no duplicate held cards.
- Concurrent different request IDs at one revision: one commit, one stale conflict. Simulate lost HTTP response *after* server commit through Playwright routing; compiled production dispatcher replays exact same request, not a newly generated command. Check receipt and revision.
- Non-organizer socket loss: technical pause, reentry via compiled production ActivityReentry, explicit readiness/resume (Oligarch does not advertise automatic reconnect), economic snapshot/held/offers preservation, active counter budget, old controller rejection and media signaling regrouping. Restart only the disposable Python process, reconnect to the durable synthetic checkpoint and check the same game and unchanged economics again.
- Bounded legal progression, optionally idle soak, and separate short express completion/rematch profile with independent starting funds and immutable historical result. No direct staged state injection. Progression policy is deliberately simple, chooses advertised actions and uses public board/asset relationships for liquidation; the server remains authoritative. Natural bankruptcy is not guaranteed by bounded moves; staged bankruptcy coverage already exists in OLI04.1A. Dedicated real-browser retirement/replacement and full natural classic finish remain open.

## Evidence and remaining gates

Eight isolated Node tests of the projection/selection policy pass; all three new JavaScript files parse with Node. These tests use synthetic packet fixtures. Full checkout/Playwright/ASGI runner was not executed here: connector allows reading repository files, but direct clone is unavailable in this environment. Do not record browser pass or claim full protocol acceptance until actual local JSON reports exist. Failure in a scenario may indicate a harness assumption, unsupported policy action, or product regression; use failed stage and protocol code to investigate, not weaken the assertion by default. Report written in `.tmp/sameplace-multiplayer/oligarch-*.json`, with HEAD, dirty status, explicit skipped cases, timings and synthetic storage counters. These counters are not Firestore billing or production performance measurements. Real React rendering, six actual AV streams/RTP, replacement/retirement browser flows, current-build emulator recheck, load and provider reconciliation, security review, art and rights approval, 10,000 seeded simulations, and pilot/release authorization remain distinct gates. OLI02.4B's four emulator cases were reported passed previously by Owner, not repeated for this package. Manifest is still RU-only pending actual locale acceptance; the module UI translations are candidates. The published city edition is not yet approved for public use. OLI05 editor and new editions remain as in the approved plan; no scope change here.

## Run on the current worktree

Use the locked backend environment and the existing installed frontend/Playwright/Chromium dependencies. From `backend/`:

```powershell
node --test ../portfolio/sameplace/tests/multiplayer/oligarch-policy.test.mjs
uv run --locked --extra dev node ../portfolio/sameplace/tests/multiplayer/run-oligarch.mjs --players 2 --moves 12
uv run --locked --extra dev node ../portfolio/sameplace/tests/multiplayer/run-oligarch.mjs --players 6 --moves 12
uv run --locked --extra dev node ../portfolio/sameplace/tests/multiplayer/run-oligarch.mjs --players 2 --express-finish
```

Run sequentially and stop on first error. The express-only run intentionally skips recovery/soak. Use `--headed` for observation. Optional soak is bounded (up to 18,000 seconds) and defaults off. `--no-restart` explicitly skips the process restart. Do not use production URLs, credentials or emulator substitutes. After real reports pass, proceed to OLI04.2 monitoring and load evidence using the already installed shared game metrics, not duplicate infrastructure.
