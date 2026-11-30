# SP07 E2/E3 candidate: private Preferans session adapter

## Scope and trust boundary

The independent rule engine from E1 is unchanged. `sameplace.games.preferans_activity`
wraps it without importing legacy Preferans or owning a room, identity, database,
network, media, clock or socket. This package is not registered in `PRODUCTION_REGISTRY`.
Its manifest version is a candidate `0.1.0`; no live rooms may activate it.

- A session uses three ordered logical seat IDs, an immutable validated numerical
  rules configuration, a round number, the current private `GameState`, and the
  complete immutable `ScoreState`. Host readiness and locks precede dealing.
- A server-generated 256-bit seed supplies HMAC-SHA256 counter-mode entropy and
  unbiased Fisher-Yates. A retry of the same start command receives the same seed
  and deck. The seed is not returned in a view or stored. This changes the shuffle
  source, not the 32-card packet dealing algorithm. Differential tests inject the
  identical shuffler into both the frozen oracle and the extracted rule engine.
- `ready -> playing -> settlement -> between -> playing ... -> final_review` is
  the module's inner session phase. `round_completed` is true only on settlement;
  it does not mean the outer activity finished. Dealer rotation, passout level,
  reward routing, and numeric postings come from the frozen domain. No second
  room state machine or persistence service is introduced.
- The frozen `online/commands.py` decoder and immutable domain functions determine
  legal moves, including auction, Here, declaration, defense, open control,
  claim/votes and misere. The new projection enumerates the available choices;
  it does not reinterpret card legality or scoring. The module does not expose
  the old command log, seat IDs of other accounts, raw codec, or hidden objects.
- `public_summary` is deliberately safe for the assistant; `public_board` adds
  played cards, not private hands, widow, temporary claim/misere disclosures or
  discard. Player views retain their own hand/discard and explicitly authorized
  open hands. The spectator policy is conservative until reviewed in E3/E5.
- The host retains authorization, revisions, idempotency, generation, locks,
  technical pause and final-review confirmation. This adapter does not alter
  those host contracts or public endpoints.

## Settlement decisions and known differences before activation

The options function is derived from pinned `online/table_experience.py`
(blob `45b6e667b76aedab03b950c62e0d7b46223265e7`); the actual postings use the
existing `domain/scoring.py` and `domain/reward_routing.py` unchanged. A reward
choice is never fabricated: an entitled declarer chooses `pool` or `hill_first`
when appropriate; eligible passout winners choose independently using the pinned
priority algorithm. Other completed deals settle automatically in this candidate.
Legacy had additional admin/manual/automatic settlement and countdown controls;
those timing/permission workflows need differential acceptance before activation.
Next deal is currently a semantic action by the selected next dealer only. The
outer host's organizer privilege does not travel through Viewer; do not infer
it from a browser field. Integrate the legitimate organizer override and the
legacy auto-deal scheduling in E3 through trusted server-side authority.

The numerical configuration permits the fields of the frozen ruleset catalogue
(`0f6a6c85ec51a20d4bf49390790530828b25de68`), default values from `Ruleset`, legacy
initial-start even pool targets 2..40 and the catalogue's other numeric bounds.
Structural defender obligations stay fixed. `policy` and `hide_under_sheet` are
not accepted yet rather than silently dropping them. Counter timing, undo,
score correction, sheet-discard and final punishment substitutions are E3 work.
The preview uses frozen placement and final arithmetic, not a new ranking formula.
The host's unanimous final review can be exercised in tests, but legacy final
correction and final punishment choice parity are not complete. Ranking and
replacement are deliberately advertised false. Do not expose these candidate
semantics to actual users before those features and differences are reconciled.

## Private storage and size

The legacy tagged codec exceeds the host's maximum JSON nesting. Schema v1 wraps
the two tagged structures in bounded canonical JSON strings (`game_json`,
`score_json`). They are server-only and validated through the explicit legacy
allowlist and session consistency checks. The outer snapshot remains JSON and
fits the existing Firestore storage port. A snapshot exceeding 256 KiB fails
closed. No ledger entry is discarded; no compression or schema migration is
silently introduced. Long-game/large-ledger capacity still needs measurement and,
if necessary, a bounded segmented ledger strategy before module registration.
Do not increase the host cap without measuring cost and transaction behavior.

## Tests

`tests/test_sp07_activity_adapter.py` adds seeded differential passouts, six
spades and no-widow ten (24 cases), strict config, state and privacy checks,
reward-choice checks, and a real ActivityHost/MemoryStore integration scenario
with three human seats, an observer and final result. They are registered by the
existing pytest testpaths. Run from backend with the locked environment. Legacy
source imports occur only in tests. Existing E1 tests and the 336-blob freeze
must also pass. These are not Firestore Emulator, three-browser or media evidence.
