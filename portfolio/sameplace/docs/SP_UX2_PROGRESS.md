# SP-UX2 — Production corrections and SDK improvements

Base: `2b2cd494585cb194f947322c9b1e33aae53cef3d` (merged PR #428).
Branch: `fix/sameplace-sp-ux2-a`.

## A — Critical stability (points 9, 23, 26)

Incident 2026-12-18 00:23 UK: production activity command returned 503 at 00:23:21 with provider exception `Aborted`, followed by 409 at 00:23:23; reconnect at 00:23:49. Activity space returned another 503 / `Aborted` at 00:30:13 and status 409 at 00:30:33. CPU and RAM metrics showed no spike. Exact transaction stage and source of contention were not recorded. Music causation is unproven.

- A1: bounded additional retry for proven provider-aborted activity transactions only. API stage diagnostics exclude command bodies and private state. Scoped maintenance restores orphaned controller links only when the old link is absent and precisely one replacement exists, with unchanged grants, entitlement, live proof and lock checks. Revision/generation advance atomically, without game-state edits or replay.
- A2: bounded reconnect budget (two attempts per incident, 20 seconds minimum spacing, reset after 20 seconds of healthy projection or different activity scope); no retry on fatal authorization errors. Domino waits for confirmed authority instead of claiming an actionable turn on a stale projection; unresolved receipts trigger the same recovery budget, not a new command.
- A3: declining capture joins the existing scoped media session with no device acquisition; separate spectator avatars use only authorized workspace people and media. Game seats, private hands, music and chat permission checks remain unchanged. Extend native browser RTP and recovery regressions.

R02: publish committed recovery policy through a ref in a layout effect; stable callback reads current policy and preserves the shared budget and live scope fence. Preserve A1/A2 commits on interrupted R01 migration.

Candidate gates: repository hygiene, Ruff, backend suite, frontend contract/typecheck, browser and build/E2E. Full owner-local and Linux CI verification required. Production multiplayer acceptance is not implied by these checks. Verify actual 2–6 users plus spectators; force network loss before, during and after a move; confirm once-only revision, recovery without lounge exit, no active-tab takeover, no unauthorized media and continued chat/music. Confirm receive-only with camera/mic denied and browser autoplay fallback. Check 503/409, latency and transaction retries in production.

## Remaining, not implemented by A

- B: Room SDK, navigation, materials (47% opacity / 12px blur), switches, invitations and responsive layout (1, 3, 4, 5, 7, 11, 12, 13, 15).
- C: Domino geometry and animations (6, 10, 19).
- D: Gameplay UI, settings, countdowns and round/match completion (2, 8, 14, 16, 17, 18, 20, 21, 22, 24, 25).
- E: integrated production acceptance of all 26 requirements.
