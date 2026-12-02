# SP07.5.3 r03 — integration candidate

Parent: `faa30c2afaad9d7fc55805c484c0e6124d4ec274` (PR #343, five GitHub CI jobs passed on that parent only).

- A06: server-owned pre-deal roster and three-party unanimous swap. Revision fence, expiry, denial, departure, start guard, dealer identity preserved. No deck transfer, no change to active or saved game seats.
- C07: local raise and shared ephemeral cues from intersection of two current authorized projections. No new durable writes, provider calls, game revisions or polling. Single-connection scope, rate limit, membership/revision invalidation; no cue metadata to declarers or observers.
- E07: on-demand paginated authorized parent-room session history and immutable result details. No other portfolio's history.
- E08: on-demand existing room ranking metrics of current table's three players, exact scoring family. Not a global or all-member leaderboard. Existing ranking writes exclude non-human-only results.
- B11: room field color uses the existing published table decor view. Local field opacity remains independent. B12: published decor color and local preferences separated; a dedicated durable game-specific appearance preset editor for every game setting is NOT implemented.
- D07/D08: contextual settlement waiting messages and passout help labels; full word-for-word parity and visual avatar acceptance remain open.

No migration, original Preferans edits, paid dependencies, billing, automatic provider enablement or deployment changes. Added tests must pass full CI; isolated model tests are not a substitute for real three-player acceptance. The remaining live gates include reconnect during vote/overlay, exact card scale, discard/next-deal animation, menu layout, privacy and quality recovery. Do not treat r03 as a completed production release. No global rankings or extra default editor claimed.
