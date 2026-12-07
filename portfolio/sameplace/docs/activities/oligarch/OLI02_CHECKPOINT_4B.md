# OLI02.4B — bounded private projections and emulator acceptance

Existing product PR #369; base `e117d994aa73ca0f58875f4d7c1b0a840d57a3a3`, main `cecdeed3cfe4a80566759dbf04c958567f5b012e`. Both CI and CodeQL completed successfully for the previous checkpoint. No change to the shared host, provider, registry, game rules, state codec or production configuration. Apply this incremental patch only to the clean CP4A branch. The product remains unpublished and the registration remains disabled except for explicit test activation.

## Found projection defect and fix

The valid synthetic stress edition has 80 cells (72 assets), four 64-card decks, 48-character identifiers, six active seats, 236 release cards retained by one seat and 20 by the others. Thirty simultaneous bilateral offers each contain 12 assets and eight cards. The old authorized view exceeded the SDK text budget (34,654 text bytes versus 32,768; initial scenario before adding 39 journal-heavy trades). This is an actual rejected projection, not an observed production incident. Firestore state fits, so increasing the stored-state limit would not resolve it.

Use a lossless, revision-scoped projection encoding. For an active player `offer_assets_format="asset_index_v1"` identifies the new shape. In each visible offer's `give.assets` and `receive.assets`, an item is a three-element JSON array `[index, mortgaged, redeem]`. `index` is zero-based into the `assets` array of **that same authorized view revision**, not a board position or an index carried across revisions. `assets[index].cell` gives the original cell ID. The boolean terms are the offered terms, even if the current asset mortgage or ownership changed. All other fields of offers, including card IDs, remain exact. Do not use an index in a command: trade input continues to require the original cell ID and exact booleans. No hidden offer data is exposed; the offer projection is still only for the sender and recipient. No truncation, paging of offers, additional provider reads, schema migration, or change to common SDK limits. A future frontend adapter must explicitly support this projection contract and discard stale revisions; not yet used in a published game.

## Measured isolated checks

On restored local files, the normalized source fingerprints of the prior adapter, handoff and four relevant test files matched the inspected remote HEAD (formatting excluded; not a byte-for-byte full checkout verification). Four contract/registry files were previously verified against SDK blob hashes. Three new direct tests exercise the actual adapter and SDK `AuthorizedView` validator: full offer graph after 39 accepted 12-asset/eight-card exchanges filling the live tail to 47 entries; lossless decode of stale mortgage terms; a large estate with 42 assets and 240 held cards in the receiving seat. All financial evidence reconciles. Fixture setup uses synthetic ownership and held-card assignment, not a full simulated game. Measurements from actual test run:

| Item | Observed maximum in this fixture | Relevant limit |
|---|---:|---:|
| Serialized snapshot with all 30 offers and 47 journal rows | 199632 bytes | 262144 bytes |
| Largest encoded player projection | 32733 bytes | SDK validates text separately |
| Largest player projection text (keys and string values) | 26647 bytes | 32768 bytes |
| Large estate snapshot | 48115 bytes | 262144 bytes |
| Large estate journal view | 13578 encoded bytes | SDK validates text separately |

Direct isolated suite: 293 passed (290 previous + 3 new), in 25.15 seconds, Python 3.13. Python 3.11 grammar checked for new tests. The tests validate the actual bounded JSON and Pydantic envelope, not all theoretical legal states. The common state/event/metadata limits are unchanged. No claim of provider billing or production latency. Ruff and the real full checkout are not available in this isolated runtime.

## Opt-in emulator tests

`tests/test_oligarch_firestore_emulator.py` uses the existing real `ActivityHost` and `FirestoreStore`, with the previously accepted MemoryStore boundary fixture (47 postings) transferred into a unique synthetic `demo-oligarch-*` project. All tested commands, archive writes and recovery then use the actual provider adapter. A local loopback endpoint and `SAMEPLACE_FIRESTORE_EMULATOR=1` are mandatory; anonymous credentials only. No live credentials, production project, external endpoint or new dependency. Cleanup only deletes documents within that isolated demo project and collection. Existing SDK aggregate operation telemetry is measured in the test; the uninstalled module has no game-specific label yet. Four tests cover:

- concurrent identical request IDs, one durable posting and archive, exactly three committed document writes (metadata, state, archive), receipt replay without new writes/archive reads;
- distinct request IDs competing at one revision, one committed result and one stale command;
- injected failure after staging state/archive, no visible state/receipt/archive changes, successful subsequent retry (this tests buffered rollback, not a forced network failure after a provider commit);
- 33 accepted trades, two immutable archive pages, no archive reads on ordinary view, 2/1/0 page reads across page boundaries/live tail, read-only projection, financial reconciliation after restart and reactivation.

Concurrency tests synchronize submission, not internal provider reads; provider retries may or may not occur. The tests do not assert a minimum retry count. They are skipped by default in ordinary CI. Source reviewed and syntax checked; not executed here because neither the Firestore client nor emulator is available. If explicitly opted in, missing dependency/unsafe address/connection failure must fail, not count as a pass. The full suite is expected to collect 310 cases (306 ordinary and four emulator cases), subject to actual collection. Prior CP4A CI is green; no claim for the new full suite before execution.

## Local acceptance (Windows)

Start the existing repository emulator configuration from the Oligarch worktree root in a separate terminal. Its Firestore endpoint is 127.0.0.1:18080, as declared in `infra/firebase/firebase.json`. Use the installed Firebase CLI, with a demo project only:

```powershell
firebase emulators:start --only firestore --project demo-oligarch --config infra/firebase/firebase.json
```

In the backend terminal, after installing the locked repository dependencies, run:

```powershell
$env:SAMEPLACE_FIRESTORE_EMULATOR = '1'
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:18080'
try {
    uv run --locked --extra dev python -m pytest -q -s ../portfolio/sameplace/tests/test_oligarch_firestore_emulator.py
    if ($LASTEXITCODE -ne 0) { throw 'Emulator acceptance failed' }
} finally {
    Remove-Item Env:SAMEPLACE_FIRESTORE_EMULATOR -ErrorAction SilentlyContinue
    Remove-Item Env:FIRESTORE_EMULATOR_HOST -ErrorAction SilentlyContinue
}
```

If no Firebase CLI is installed, obtain the existing project-compatible tooling separately. Do not substitute a cloud Firebase project for the emulator. After completing tests stop the emulator with Ctrl+C. No additional Grafana label or paid provider. Next: actual emulator results, paired static registry/frontend adapter under ADR 0016 with `coming_soon` default; then city assets and multiplayer acceptance. Ten thousand simulations and hosted acceptance are still open. Do not merge #369 at this point.
