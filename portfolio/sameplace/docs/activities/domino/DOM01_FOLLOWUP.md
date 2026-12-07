# DOM01 follow-up — SDK lifecycle and rules memory

This is a private candidate for PR #363. See the latest section in `IMPLEMENTATION_STATUS.md` for limitations and required gates.

## Optional SDK policies

| Policy | Trusted module behavior | Host behavior |
| --- | --- | --- |
| `supports_seat_retirement` | Emit cumulative `Transition.retired_seats` on committed state transitions. Never remove an ID from the set. | Check exact initial seat IDs and monotonicity, release matching locks and invalidate generations atomically; preserve original historical roster. |
| `requires_organizer_controller` | Provide administrative actions for the selected organizer, and optional designated game master without private tiles. | Require organizer in player/master roster and transfer only to an existing controller. Use current room policy. |
| `requires_explicit_ready` | Freeze normalized rules and require explicit readiness. | Child creation binds a configuring session; each current controller must explicitly ready before start. Remember only last confirmed config content per user/module. |

The fields are internal optional Python policies. They do not change the required ActivityModule methods, generated TypeScript contracts, production module catalogue or old saved records. Modules without these policies retain their original behavior. A retirement declaration must be determined from the new authoritative state, not from the client payload. It cannot revive retired seats or coexist with controller replacement without a separately reviewed policy.

## DOM02 integration contract

- After accepting a room invitation, create/bind the activity and render configuring state. Explicitly display roster/team assignments and full frozen rules if the current user's non-streamed view has `rules_confirmation.previously_confirmed=false`. A true value only means the content was previously acknowledged. Ready is still mandatory. Start only after all required controllers are ready. The game master is an additional person in the room, not an additional domino seat. Do not add a second socket.
- The owner can act as organizer while playing or as designated non-playing game master. A designated non-playing game master can correct scores, with reason, through the existing command envelope. An arbitrary spectator cannot. The game master's actions do not disclose any hand. The current organizer alone (or authorized owner controller under the existing policy) can confirm the round or start the next round. A retired organizer can transfer authority to a currently admitted controller with the appropriate room role before leaving. The normal player who retires is a spectator and no longer required for continuity.
- A portable template is a data-only JSON object containing `name`, `module`, `player_count`, `config`. Export from the current authorized TemplateLibrary read; do not include user IDs, source template ID, revision, grants or request ID. On import use the existing `template_create` with a fresh request ID. Strict server validation and recipient's own room permissions apply; copying never grants access to the original. No automatic cross-user publication. No new provider reads during gameplay.
- Use the existing notebook request with `notebook_offset` and exact `notebook_revision`. A page has `exact`, `offset`, `total`, `next_offset`, `rows`. Rows are detached data. If the revision changes, discard the previous page sequence and refresh. Do not poll. The live view contains recent rows and `journal_limit`, `journal_can_start_round`. A false capacity flag is a safety guard, not game completion; do not invent a winner. Full immutable archival pagination beyond the bounded state needs a separate implementation within DOM01 before merge.

## Resource and test gates

- Healthy accepted action uses the existing atomic state/metadata/receipt transaction, same WebSocket projection mechanism, no extra acknowledgment I/O. Only newly retired controllers cause matching lock operations in that transaction. Rules memory is one bounded per-user/module document, read/written on explicit ready and queried only by explicit configuring view. No positive authorization TTL.
- Domain: 65 isolated tests passed. Actual full SDK/MemoryStore tests and all SamePlace regressions need local checkout. Execute full `task ci` and review scope/lock/revision invariants. Emulator and actual room acceptance remain required before release; no production testing with real data or credentials here.
- Remaining DOM01 gaps: durable long-match archive and its reversal/rollback policy; remaining full specification-vector coverage (including special alternative openings/redeal reachability as applicable); actual complete SDK regression and integration verification. The sharing dialog and frontend readiness flow are DOM02, not evidence of already implemented UI. Do not merge until DOM01 acceptance gates are met.

## Archive continuation

The bounded journal paragraph above is historical. See [DOMINO_NOTEBOOK_ARCHIVE.md](DOMINO_NOTEBOOK_ARCHIVE.md) for the new total count, immutable pages, reversal index and null match-level `journal_limit`. The existing revision-fenced API remains unchanged.
