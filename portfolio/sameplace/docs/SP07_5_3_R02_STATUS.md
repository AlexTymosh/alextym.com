# SP07.5.3 r02 candidate

Base: `0fed0f4c1bc994fd1275ede978365a468f7db634`.

## Implemented candidate changes

- A01–A04: hide voluntary pause and repeated ready/resume controls in the scoped Preferans game, attempt server-authoritative activation only when all three controllers and organizer are admitted and entitled. Refuse ambiguous multiple connections and conflicting global locks. Freeze active timer budget on technical interruption; retain authorization and recovery fences. Existing generic activity SDK lifecycle remains available for other modules.
- A05: show configuration status to guests.
- B01–B10, B13: shared dark menu styling, icons, lounge/exit controls, cycle controls, card-back previews, circular-table toggle, separate opacity controls, darker felt candidate.
- C03–C06, C09: non-scrolling discard layout, eye control, declaration beside discard, shared review metadata. No private discard cards are sent to opponents.
- C01–C02: clock sampling candidate only; actual animation must be accepted live.
- D01–D06: regular contract declaration undo before the next accepted decision, two-opponent consent, original claim layout candidate, vote feedback and countdown. Existing misere restrictions remain.
- E01–E04: optional 0–30 character correction note, preserve undo note rules and historical append-only accounting, visible toolbar in history.
- E06: shared widow review only when both cards have already been revealed by the authoritative player projection.

## Not closed / acceptance gates

- A06: unanimous pre-deal seat swap still outstanding.
- B11/B12: personal `room` selection falls back to felt; authoritative room-wide default editor remains outstanding.
- C07: synchronized defensive card hints still outstanding.
- D07/D08: remaining settlement and avatar-message parity audit and implementation outstanding.
- E07/E08: full history and ranking presentation not yet connected.
- B14, C01/C02/C08, D02–D04, E05 and F01–F07: real three-player, desktop/mobile, zoom, reconnection, privacy and responsive visual acceptance pending. Do not claim closed scope based on isolated tests.

No new polling, service, paid provider, billing or production configuration changes. Do not merge before the remaining scope and full CI are addressed. The archive is an incremental candidate, not a complete implementation of the approved backlog.
