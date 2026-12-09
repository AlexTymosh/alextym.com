# OLI04.4 — release gate review and regression integration

Audit baseline: PR #369, head `f6f35338b15b0dfc5cbde757faaac33455e963bd`,
main `9944f736b0005ec12c8cedad857c66a4f7c7e4c6`, 2026-12-08.
Status: technical acceptance in progress. Not release approval.

## Confirmed regression and correction

CI run 48122778845, backend job 147677590197: 3 failed, 3148 passed,
17 skipped, 1 warning. All failures are in
`test_oligarch_production_lifecycle.py`: two trade/recovery cases (2, 6)
and bankruptcy/rematch. Existing fixtures publish a game without the explicit
room grant now required by OLI04.3; Registry correctly denies the new session.
Do not bypass policy, seed a fabricated permission, or relax production code.
Use the real CatalogueService and LicenceChange with a platform-owner actor;
initialize the room version required by that service. Assert denial after
publication alone and in a different ungranted room. Grant the second room
before testing publication disable, then revoke the first room's grant and
exercise saved recovery. Preserve the bankruptcy/rematch assertions. Add a
prepared-session start denial after grant revocation, unchanged record, and
successful start after regrant. Integration execution is still required.

## Permanent regression coverage

`frontend:sameplace-contract` previously omitted all ten Oligarch Node suites.
Add seven board/camera/city/finance/localization/rules/scene suites, two protocol
policy suites, and the browser policy suite as a separate explicit node --test
command. Existing legacy checks and lint remain unchanged. Both frontend CI
and local task ci consume this contract task after dependency installation.
No full browser, provider, hosted, or 10k campaign is added to every PR.
No runtime code, SDK API, lockfile, game rule, deployment, or billing change.

## Release evidence and remaining gates

| Gate | Evidence / status |
|---|---|
| Economic invariant campaign | Committed OLI04_CAMPAIGN_REPORT.json: 10,000 scenarios, 0 errors, 5,000 express complete, 1,385 classic caps. Heuristic policies and sampled bounds only; natural classic liveness and human balance not proven. |
| Local protocol | OLI04.1, 2A and 3: exact replay with budget available, recovery, grants and strict idle passed. HTTP 429 reproduced before fresh window; issue #380 remains open. |
| Local React / AV | OLI04.2C functional pass, six synthetic peers, 300 s soak, all observed tracks released. Active AV ~30 FPS, target 50–60 unmet; issue #385 remains open. Not real internet acceptance. |
| Access policy | Default coming soon, explicit room selection and room grant, owner-only grant/revoke; saved access retained under free policy. Firestore rules deny all direct client access. This is source review and local evidence, not a production penetration test. |
| Full CI | Baseline backend failed; must rerun after fixture correction and test integration. Record exact SHA and workflow results. |
| Firestore Emulator | Repeat all four opt-in provider tests after latest integration. Loopback and anonymous demo-project credentials only. Do not count skips as acceptance. |
| Hosted pilot | Pending separate approval and isolation. Use OLI04_CHECKPOINT_3.md runbook. Two then six real participants, express 30 min, 1h then 5h, budgets, recovery, browser/AV and UX. No production writes from feature preview. |
| Security / dependencies | Full current dependency/security review and provider authorization/revocation acceptance pending; no new dependencies in this checkpoint. |
| Edition/content | Draft Zaporizhzhia, original placeholder design; historical naming, artwork provenance, commercial-use rights and human locale review remain open. No public-release claim. |
| OLI05 | Editor, private library, versioning, sharing, export/import, bounded assets and second-edition proof pending. |

Local protocol counts are based on the supplied report summaries, not proof of
cloud provider billing. The 2-player OLI04.3 test uses 6 protocol contexts
(2 players, observers/declined invite); 6-player run passed 10/10 performed
scenarios; 2-player fresh-window run passed 9/9. Preserve failed report as
rate-limit evidence. Do not mark hosted pilot, FPS or full CI as passed.

## Repeatable checks

Run scoped Ruff check and format --check for the changed lifecycle test,
then pytest for production lifecycle and pilot policy, and
`task frontend:sameplace-contract` with installed host dependencies. Run full
GitHub CI on the updated feature branch; do not claim local task ci unless run.
For opt-in provider acceptance, start from repo root:

```powershell
firebase emulators:start --only firestore --project demo-oligarch --config infra/firebase/firebase.json
```

In a separate terminal, from backend directory:

```powershell
$env:SAMEPLACE_FIRESTORE_EMULATOR = '1'
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:18080'
try {
    uv run --locked --extra dev python -m pytest -q -s ../portfolio/sameplace/tests/test_oligarch_firestore_emulator.py
    if ($LASTEXITCODE -ne 0) { throw 'Emulator tests failed' }
} finally {
    Remove-Item Env:SAMEPLACE_FIRESTORE_EMULATOR -ErrorAction SilentlyContinue
    Remove-Item Env:FIRESTORE_EMULATOR_HOST -ErrorAction SilentlyContinue
}
```

Expected four passes; record actual stdout. Stop emulator after completion.
Keep publication default off and do not merge PR #369. OLI04.4 review is
not an authorization for public activation or for skipping OLI05.
