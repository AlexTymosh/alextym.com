# BOC03 checkpoint 4 - measured bot balance and Guest steering

Base PR370 `3ac2e1d26bc6263a0bd1e6a2ae274dd4363af68a`; main
`b76a6d963cff26c1e14dc03ddc29aa1ff405d1cd`. CP3 all four paths present.
CI run 48186334713 passed all five jobs. Backend job 147902236849:
2841 passed, 13 skipped, one warning; Ruff lint and format passed.
This is evidence for CP3, not the candidate CP4.

## Baseline and reproducible audit

Added `tests/benchmarks/captains_balance.py`, a standalone offline diagnostic,
not a full pytest workload, with no new dependencies. It uses the real domain
engine at 30 Hz, runs as fast as possible, and writes JSON with per-match,
per-seat and per-mode/slot/difficulty metrics. The reported capture ticks
count ticks with a positive change of ownership, not individual closures.
Acquired cells count net transfers visible across tick boundaries; transient
within-tick captures that are overwritten are not counted. Stranded means an
alive, non-immune boat outside owned water without an active trail. Record
both the numerator and eligible active ticks. Measure advance() only, not
report processing, network, snapshot serialization, or render.

The synthetic human changes heading deterministically every 35 ticks and
requests boost every 300 ticks. This is not human-level play. Seeded spawn
assignment and difficulty rotation help vary matchups, not prove equal
spatial fairness. Each game has a 120-second limit and disables early win to
compare equal observation windows. Default rules and game physics remain
unchanged. The four exact baseline domain files were copied and checked
against their Git blob SHA values (stored in the report).

## Baseline findings

12 full matches (43200 ticks): 4 and 8 total seats, Aggressive and Guest,
seeds 0, 1, 2. In 4-seat Aggressive mean final territory by Easy/Normal/Hard
was 19.36/32.64/40.71 percent of water; in 4-seat Guest 17.49/26.68/39.31.
In 8-seat Aggressive it was 10.56/11.83/14.94. In 8-seat Guest it was
12.21/11.53/11.51: difficulty ordering was not achieved. Hard spent 9.84%
of eligible active ticks stranded in the latter configuration. Do not claim
that the existing bots are balanced.

## Candidate policy

Guest cannot claim foreign water. The old normal exploration/return score
rewarded any non-own cell without recognizing this distinction. Add a soft
penalty of 600 for a lookahead foreign-owned water cell when the boat is not
already suspended. All three difficulties can still choose foreign water
when their other score terms warrant it. Aggressive scores and suspended
return behavior are unchanged. No privileged movement, speed, physics,
extra database or network use. This is a heuristic, not exact path planning
or a guarantee of monotonic difficulty. The numeric weight is provisional.

Guest comparison at seeds 0,1,2 (6 matches): 8-seat Hard final area 11.51 ->
12.07%, wins including ties 1 -> 2 of 7 boat-matches, stranded 9.84 -> 8.16%,
mean deaths 1.14 -> 1.57. In 4-seat Guest Hard territory 39.31 -> 41.15%.
Independent 8-seat Guest holdout seeds 17,29,53, both old and new (6 matches):
Hard area 11.52 -> 12.37%, wins 1 -> 2 of 9 boat-matches, stranded 7.70 ->
8.21%, mean deaths 0.89 -> 0.89. Normal holdout territory 13.10 -> 13.22%,
so Hard still does not exceed Normal. Mixed outcomes, small samples, no
statistical significance claim. Keep the limited rule-aware heuristic and
use the audit for future tuning. Do not artificially change scores, speeds,
or bot win probabilities to force a desired result.

## Evidence and limitations

Full runs: 24 matches, 86400 ticks, Python 3.13.5. Baseline maximum per-match
p95 5.78 ms, maximum tick 37.56 ms, one over 33.33 ms. Candidate calibration
maximum per-match p95 5.89 ms, maximum tick 30.84 ms, zero over budget.
Holdout old maximum per-match p95 5.16 ms, maximum 15.24 ms, zero over;
new p95 4.97 ms, maximum 77.46 ms, three over budget. These are not matched
CPU-profile samples, so do not attribute the rare peak to the scoring branch
without profiling. Flag for BOC06, including adversarial captures and combined
runtime. Raw results: `benchmarks/BOC03_CP4_BOT_BALANCE.json`.

Six new regression tests on exact base domain: 3 failed and 3 passed before
patch; six passed after patch. Together with CP3's eight recovery cases,
14 passed in the isolated domain fixture. Full repository Ruff and CI for
CP4 remain required. Actual browser/network, AV, gameplay difficulty
calibration and spawn fairness remain open. No production activation.

Optional reproduce from root `backend` uv environment (not required before
push; full CI still only on GitHub):

```powershell
uv run python ../portfolio/sameplace/tests/benchmarks/captains_balance.py --seeds 0 1 2 --slots 4 8 --duration 120 --output ../.tmp/captains-balance.json
```

Keep the approved maritime art direction for BOC04. Do not block visual
work on exact difficulty tuning indefinitely; retain the open balance and
performance gates for the pilot. No changes to other modules or shared SDK.
