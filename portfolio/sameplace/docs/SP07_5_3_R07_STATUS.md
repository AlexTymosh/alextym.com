# SP07.5.3 r07 — Live acceptance refinements

Base: `58510e53025a449c00f49f2c700029ad24806f5d` (PR #346).

## Scope

- Light green pre-deal exchange panel; two overlapping, outlined suit cards.
- Explicit passout level and declared-contract play status; required-trump warning derived from authorized legal moves.
- End optional widow review at declaration, and remove passout replay while preserving the required opening widow cards.
- Restore the display-only three-minute activity ring and elapsed thinking time using the accepted server decision timestamp. The penalty counter remains host-authoritative. The display timestamp can include elapsed wall time across technical interruptions; active-time display across pause/resume requires live verification.
- Improve missing-player marker, status and widow labels, action alignment and bottom trick stack geometry.
- Share center-card presentation across claims, misere and private discard/widow reviews. Never disclose discarded cards to other participants.
- Sort equal-length suits by all descending ranks; scope manual ordering to the current deal, mode and known cards.
- Expose the other defender's hand in open defense only to authorized participants; preserve spectator restrictions.
- Permit repeated rejected claims in eligible play phases, never while another claim is pending. Offer one to four additional tricks to the sole vister where the declared contract remains achievable. This is a deliberate SamePlace rules extension, not a change to frozen legacy Preferans. Existing actual tricks remain unchanged. No split-allocation offer in passouts: no declarer or unique recipient exists, so a separate rule must be agreed.
- Reduce the automatic next-deal delay from 5000 to 2500 ms; retain existing dealing and gag animations.

## Realtime observations (UTC, 2026-12-03)

Render reported deployment of PR #346 at 16:53:31. Two subsequent close records were observed in the inspected period: 16:57:51 (peer disconnect / 1005, online 72901 ms, last ping 11187 ms) and 17:30:46 (peer disconnect / 1005, online 2043165 ms, last ping 72505 ms). These do not establish a single root cause. The former does not resemble a missing-heartbeat timeout; the latter is compatible with missed pings, browser suspension, or a transport failure.

Add a short SHA-256 connection correlation token to client diagnostics and the existing server close log, bounded ping-count and max-gap measurements, browser maximum timer lag, last ping age and queued bytes. Intentional reconnects now attempt a bounded application close code/reason; an interrupted transport may still prevent delivery of the close frame. No raw connection credentials, media content, or additional persistent metrics storage. No new scheduled Firebase polling or paid services. Existing recovery and timeout budgets are retained.

## Verification

Four isolated TypeScript model tests passed with the existing source blob identities verified. Added backend regression cases for turn timestamps, widow review expiry, open defense disclosure, feasible trick allocation and rejected claims. The full backend suite, frontend typecheck/lint, and live browser acceptance have not been run here. Validate all tests locally before merging. Run a three-client 60-minute idle conversation, a deliberate network outage and a hidden-tab wake-up; compare the client trace and UTC timestamp with Render logs. Verify private hands remain private, the table geometry at different zoom levels, and exact active-time penalty budget after reconnect. The cause of unexpected disconnects remains open.
