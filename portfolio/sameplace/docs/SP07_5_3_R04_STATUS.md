# SP07.5.3 r04 — live acceptance follow-up

Base: `d335d05a1824d57424cd7403e1ca73e2aeb8c89e` (merged PR #343).

## Scope

- Compact pre-deal diagram and a single real two-seat transposition proposal. A cyclic rotation would not change relative seating in the own-seat-at-bottom renderer. Preserve dealer identity, unanimous vote and existing server guards. Numeric pool input retains the existing even 2–40 range; commit on blur or Enter.
- Stable Preferans setup status key; prewarm the classic renderer. Include registry-authorized descriptors in the existing live projection and skip the additional presentation HTTP request when descriptors are supplied. Keep mixed-version fallback and authorization fences. Actual first-view latency still needs measurement.
- Restore widow markers, hide redundant widow review for declarer during discard, local illegal-card notice derived from the legal moves of the controlled hand, no highlighted legal-card border. Existing play and scoring checks remain authoritative.
- Local full 1.4-second flight for a newly observed discard marker in an already-mounted fresh game; initial snapshot must not replay old hidden-discard marker. Verify successive redeal and reconnect visually.
- Use one center offer placement for claim and misere; preserve existing separate undo modal and current private projection rules.
- Preserve numerical correction entries and audit reason in history, omit reason text from the paper itself.
- Add explicit final-choice acknowledgements to the bounded live space projection, leave/exit only after the completed-session request is accepted. No inference of a deliberate farewell from a lost socket. No new persistent records.
- Set default field transparency to 10% for new preferences (preserve explicit saved values). Four sort modes retain manual sorting. Remove the ornament from the menu, map old ornament preferences to classic, cycle the other backs.
- Direct game-management drawer, dark video settings with icons and opt-in outside dismissal. Passout auction copy uses authoritative level 7/8.

## Observability and open cause

Render production service free plan; deploy completed 2026-12-02 23:02 UTC. No failure/restart event in checked window through 2026-12-03 11:00 UTC. No warning/error logs in the checked 2026-12-03 window. Status requests measured 4450–4562 ms and presentation requests 1398–2130 ms around 10:54 UTC; these are separate request durations, not necessarily additive. Browser 1006 is an abnormal close observation, not a diagnosed cause. Client reported last pong age 8880 ms, timer lag 0 ms, socket age 2083935 ms. This does not demonstrate a heartbeat timeout or 15-minute Render idle shutdown. Existing heartbeat is 25 s, lease 90 s, authorization every 60 s. Add bounded termination-stage logs without raw IDs, frames, secrets, or storage writes; do not change heartbeat timing blindly.

## Acceptance required

Full CI, browser three-player acceptance, first authorized frame timing, animation at low latency and >1.4 s backend latency, manual correction history, seat consent, end-of-game notices, responsive layouts, 45-minute passive conversation with media plus idle and visibility scenarios. Correlate UTC disconnect times with server close logs and provider events. Root cause of 1006 remains unconfirmed. No changes to billing, infrastructure settings or frozen legacy Preferans.
