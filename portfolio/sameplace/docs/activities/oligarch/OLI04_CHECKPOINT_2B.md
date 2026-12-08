# OLI04.2B — reproducible economic acceptance campaign

## Previous checkpoint evidence (OLI04.2A)

Local browser protocol reports dated 2026-12-08, base `2e1d0a6bc9169f40ca21dbe135439dcea541bd7e`, dirty checkout:

- `oligarch-6-2026-12-08T05-56-05-988Z.json`: 10 passed, one explicitly skipped soak, 12 progression commands.
- `oligarch-6-2026-12-08T05-58-50-042Z.json`: 11 passed, 60 progression commands, 300-second soak.
- Both 120-second idle windows: 12 authorization transactions, 24 reads, zero writes, no other transactions, no game-attributed reads. The 300-second soak: 30 authorization transactions, 60 reads, zero writes and zero game-attributed operations. This confirms periodic authorization (`AUTH_SECONDS=60`, one transaction per connection, two room lookup reads) in the synthetic provider. The security mechanism stays unchanged; its optimization is separate SDK work.
- Progression P50/P95/MAX: 247.40/502.75/502.75 ms and 246.73/271.38/301.74 ms respectively. Both reports show zero HTTP 429. Issue #380 remains open; this is not proof of resolution.
- 60-command progression: 360 synthetic transactions, 120 writes, 2,460 reads across disjoint global categories (780 activity_host, 780 game_projection, 900 recovery). Game-attributed metrics overlap those totals; do not add twice. These are synthetic measurements, not production billing, not evidence that all recovery reads can be eliminated.

Full browser UI, AV, cloud Firestore/Grafana and security acceptance remain open. No production setting changes. At inspection the PR is 1 commit behind main and mergeable=false; resolve the actual merge conflict before installing this checkpoint, without taking wholesale ours/theirs on shared host code.

## Campaign design

The existing `oligarch_simulation.py` is retained with a backwards-compatible keyword-only `edition_override`. Its default fixture-based behavior remains unchanged. New `oligarch_campaign.py` uses the actual production city edition factory for every match and the original legal-command policy and financial reconciliation. No duplicate engine or production bot. Each of 10,000 unique seeds maps to one of 40 strata: 2–6 seats × classic/express × aggressive/conservative × trades enabled/disabled; 250 samples per stratum. Mortgage policy variations follow the existing simulator's seed-based policy and are not a fully crossed experiment. Seeds and heuristic strategies are not human play; comparison is descriptive, not causal. Cap 2,000 commands; express timer 1,800,000 logical ms. Every successful or capped match runs the original archive reconciliation. Classic caps remain unfinished; no arbitrary winner is assigned. Errors and capped express matches fail the completed campaign gate; classic caps must be reviewed before final liveness/balance acceptance. This is a sample-run gate, not proof of balance or absence of all deadlocks.

100-match atomic shards, exact seed ranges, source SHA256 (domain/edition and simulation sources, normalized CRLF), Python version and edition digest prevent mixing different code/config. Single-writer lock; after abrupt termination manually inspect the runner before deleting `.running`. An interrupted shard may need re-execution; completed shards are retained. Stop on recorded domain error, retaining all rows. Separate output directory for any changed code/settings. `summary.json` aggregates strata, outcomes, action counts, commands, journal, retirements and sampled sizes. It is not a physical latency or Firestore benchmark. Partial runs exit 0 if no recorded engine errors but `campaign_passed` remains false until the full requested sample count and express gate are met. A successful small smoke run does not satisfy 10,000 samples.

## Execution (from repository backend/)

The locked environment must be able to import SamePlace; set `PYTHONPATH` to `../portfolio/sameplace/backend/src` as an absolute path if necessary. Run scoped Ruff and pytest first. Use an output directory outside the repository. Smoke with `--total 80 --shard-size 20 --max-commands 2000 --workers 4 --output-dir <smoke-dir>`; full `--total 10000 --shard-size 100 --max-commands 2000 --workers 4 --output-dir <campaign-dir>`. Add `--max-new-shards 1` to run only the next pending shard; remove it to continue without this limit. Keep the same source/settings/Python for resume. Adjust worker count for local hardware without changing sample definitions. No cloud usage, no paid services, no heavy automatic CI job. The existing simulator may take substantial local CPU time; no completion-time claim is made.

## Verification and limitations

12 pure campaign integrity tests passed locally (balanced strata, atomic output, malformed/mismatched shards, outcome gates). Three real production-edition smoke cases are included but not run in this environment, since the full checkout is unavailable (DNS blocked). Full 10,000 campaign has NOT run. Ruff and full CI remain checkout gates. Installer pins the existing simulator's Git blob `d72f8a4514beb8cc9b201ebc08bae31584dc017b` and refuses incompatible local modifications, including post-format reinstallation; it adds three files and updates one. No shared SDK/host changes. The previously approved OLI04.2A package should be committed first, then main merged and conflicts resolved, before installing 2B. Do not merge PR #369 or publish the game yet.

Next after campaign acceptance: browser rendering performance (desktop/mobile), actual AV, controlled closed pilot, final acceptance, edition editor. Preserve all unresolved shared SDK work as separate issues.

## Follow-up: seed 155 — simulator deadline dispatch

The first campaign (source SHA256 `8058fff4226af7ff932b7eab89d0378313391124ff461edfd39613c9d88abd62`) stopped at 200 samples: 164 completed, 35 classic capped, one error, 139699 commands. Seed 155: four seats, conservative, trades enabled, express 1800000 ms, phase auction, 212 accepted transitions, AssertionError, command null. Preserve the entire original output directory as diagnostic evidence. All 35 classic caps had no retirement and no trades enabled; this is a liveness/balance observation, not a confirmed engine defect.

Source review: `choose` may return None when no bid is affordable. The simulator incorrectly asserts the next deadline must be an auction and hardcodes the reported scheduler action. The production clock chooses the earliest deadline across express, auction and counter, with express winning ties; the game finishes only at a legal turn boundary. This patch keeps the no-command auction invariant, dispatches the actual earliest deadline through `c.expire` and records its kind. No engine, SDK or city economics changes. The seed-155 real-domain regression must pass before starting a fresh campaign; its result was not measured in the patch creation environment.

Use a new directory `oligarch-campaign-10000-v2` after formatting and tests. Never edit the old manifest or delete its failed shard to resume with changed source. Re-run all seeds from zero, initially two shards (200 samples). Full campaign remains an open gate; classic caps are not completed games.

