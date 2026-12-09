# OLI01 checkpoint 6 — simulation harness and edition liveness

PR #369, `feat/sameplace-oligarch`, baseline `69ee22d69c2d410c6cbbf797408fb7d6a13460cc`, main `1080fae5b2d7ce433b085c3b100432ce3f87499e`. Checkpoint 5 backend, project, Docker, RAG and CodeQL jobs passed; frontend was still running when inspected. Local source reconstructed from prior packages; comparison against the fetched domain and tests used whitespace/punctuation-stripped fingerprints to account for Ruff formatting, not byte-identical checkout. No production registry, SDK, other games, cloud, or dependency changes. This checkpoint does not authorize merging.

## Fixed issue: card-path liveness

Earlier custom edition validation admitted a deck with two cards repeatedly moving the player onto the same deck cell. Runtime `CARD_CHAIN_LIMIT` prevented unbounded recursion but the entire command failed without mutation; deterministic retries could never advance. `edition.validate` now builds a conservative directed graph of possible deck-to-deck transitions over every deck cell and every absolute/relative movement card, including wrapping and zero-distance moves. Reject any directed cycle with `CARD_CHAIN_CYCLE` before creation. Nearest transport/utility cards always terminate on an asset. The four-deck schema bound ensures acyclic paths fit the existing landing cap. The runtime limit remains defensive. This intentionally disallows even some finite shuffle-dependent paths; proposed v1 authoring constraint, not a change to the approved draft board. Tests cover self-cycle, relative cycle, cross-deck cycle and existing legal backward movement/chain scenarios. Persisted editions must undergo validation before adapter start/decode; no migration is needed for the unpublished module.

## Simulation and reproducibility

`tests/oligarch_simulation.py` runs ordinary `clocks.create/apply/expire` calls, not fabricated money balances or direct ownership edits. Uses deterministic per-match policy and per-command seed, two economic fixtures (40/42 cells), both mortgage interpretations, 2–6 players, two reserve/bid styles, classic and express modes. It handles order rolls, jail, purchases, auctions, building, redemption, debt, mortgage, group liquidation and bankruptcy; optional `--trades` proposes a bounded group-completion property sale and accepts through a separate legal command. No production bot, no network or database I/O. The policy is heuristic: trades are consensual in this artificial policy, not representative of human bargaining. No intentional pause/counter sampling in match runner; those remain covered by existing targeted tests.

Every completed or capped run reconciles the entire financial archive plus active tail. The engine validates each transition. Errors report seed, phase, turn, command, exception; process exits nonzero if any occur. Caps are explicit right-censoring and never counted as completions. Run settings and all per-match outcomes are in [OLI01_SIMULATION_REPORT.json](OLI01_SIMULATION_REPORT.json). The extra exploratory 10 express samples overlapped the baseline seeds 10–19 and are not counted twice.

| Run | Seeds | Cap | Completed | Capped | Errors | Commands | Ledger rows |
|---|---|---:|---:|---:|---:|---:|---:|
| Baseline, no trade, before fix | 0–39 | 1500 | 30 | 10 | 0 | 26901 | 10476 |
| Post-fix, trades enabled | 40–59 | 600 | 15 | 5 | 0 | 7779 | 3154 |
| Total | 60 unique | mixed | 45 | 15 | 0 | 34680 | 13630 |

All 30 express games completed; 15 of 30 classic games completed within their respective command caps. Total 46 bankruptcies, 48 accepted trades (second run), 886 constructions. Peak sampled compact domain state 18475 bytes and archive page 10696 bytes across the runs. These are not maximum possible configured payloads, SDK envelopes, Firestore sizes or billing. Samples used ordinary fixture identifiers and do not replace earlier worst-case trade tests. The two runs differ by seeds, cap, strategy and trade policy; they are not an A/B test. No assertion of economic balance from this small sample, and no real match-duration estimate from synthetic command delays. Classic games can legitimately take many turns; capped traces do not establish deadlock. A formal liveness proof is not supplied.

Observed runtime: 64.359s (40 samples) and 21.022s (20 samples), four worker processes in this environment. Existing 175 tests passed before the fix; 182 tests passed after the fix, including seven new smoke cases. No full repo CI, Ruff, emulator, host, AV or browser test for this new patch. Scoped Ruff must run on Owner's locked environment before push. The large simulation gate remains OPEN: target 10,000 seeded matches, with separate accounting for completed and capped cases. No new heavy default CI job.

## Run the large campaign

From `backend/`, set `PYTHONPATH` to the absolute SamePlace backend `src` directory, preserving any pre-existing value. Use the locked repository environment:

```powershell
uv run --locked --extra dev python ../portfolio/sameplace/tests/oligarch_simulation.py --matches 10000 --start 0 --max-commands 2000 --workers 4 --trades --output "$HOME/Downloads/oligarch-simulation-10000.json"
```

Optional separate nonoverlapping shards via `--start` and `--matches`; retain all outputs and do not silently exclude failures. Default full CI only runs seven added smoke tests. Compare strategies with identical seeds/caps and explicit trade-policy variation before balancing. Full target has NOT run; large campaign is necessary before marking OLI01 fully accepted. No blanket claim all configurations are safe. Provisional rules from checkpoints 1–5 (rounding, mortgage/ranking, scarcity, counter priorities) still require final confirmation; scarce-building bidding currently only covers last unit. SDK codec/limits, deadline lifecycle, retirement/replacement, ACL and archive integration remain OLI02 gates. The new main game-scoped Firestore observability should be reused by OLI02, not duplicated. Begin adapter design in parallel only while keeping acceptance gates open.
