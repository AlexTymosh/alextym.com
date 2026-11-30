# SP06 acceptance matrix and evidence

**Status at A1: isolated contract evidence only.** Full integrated checks remain NOT RUN unless explicitly noted. See A1 progress evidence for exact environment and command. See [plan](SP06_IMPLEMENTATION_PLAN.md), [progress](SP06_PROGRESS.md), [canonical T-IDs](SAMEPLACE_FULL_TECHNICAL_SPECIFICATION.ru.md), [SDK](ACTIVITY_SDK.md), [presentation](SP06_PRESENTATION_CONTRACT.md), [compatibility](STATE_COMPATIBILITY.md). Keep stable IDs; update each row's status and link actual test path/node ID, command, environment, exact counts/exit and date or a durable evidence reference. Do not mark based on syntax, documentation, merge or mock alone. Record deferred real game/bot/3D scenarios as FUTURE, not passed. A row may have separate evidence at domain, HTTP/WS, Emulator and browser layers.

## Contract and security (A1–A3, A6)

| ID / canonical | Observable criterion | Test layer | Evidence |
|---|---|---|---|
| C01 / T-066,068 | Existing v1 manifests accepted unchanged, unsupported versions rejected safely, no new required field without negotiation; old/new contract fixtures agree in Python/TS. | Contract | NOT RUN |
| C02 / T-066 | Strict unknown fields, invalid IDs/counts, duplicate registry IDs/locale/layout entries, invalid capability dependencies and missing loaders rejected. | Unit + build | NOT RUN |
| C03 / T-065,066 | Registry static and trusted; unavailable/unlicensed/unimplemented/test-only modules not listed or executable by normal users. No arbitrary remote loader. | Unit + HTTP + bundle | NOT RUN |
| C04 / T-067 | Room vs user grants, activation policy and membership verified independently on every mutation/projection; revocation/expiry doesn't delete saved activity. | Unit + HTTP | NOT RUN |
| C05 / T-070–073 | Other-room/unknown activity, blocked/removed users, wrong seat/generation, guessed ID, client-supplied role denied neutrally before receipts/reads. | HTTP + WS + store | PARTIAL: isolated revoked_member_cannot_replay_or_read passed; remaining layers NOT RUN |
| C06 / T-041 | Observer modes social-only / summary / public board; private hands/deck/secret events absent from every serialized view, including admin/organizer and spectator camera. | Unit + HTTP + WS | PARTIAL: isolated observer_join_does_not_mutate_or_disclose_private_state passed; remaining layers NOT RUN |
| C07 / T-040 | Module-specific non-playing master role: only permitted projection/actions; no global admin secret override. | Unit + HTTP | NOT RUN; PARTIAL: Required/nonprivileged master tests pass in isolated host; actual HTTP/WS still NOT RUN |
| C08 / T-035,070 | Unknown command, invalid payload, wrong version, stale generation/seat, replay after revoke, stale deadline rejected without state change. | Unit + HTTP | PARTIAL: isolated replay_and_wrong_version_stale_conflict passed; remaining layers NOT RUN |
| C09 / T-069 | Direct browser Firestore access to private activity data denied even authenticated; backend authorize independently of Admin SDK. | Emulator | NOT RUN |
| C10 / T-070 | Archive/block/remove/role transfer/revoke races with start and move; access invalidates old projections and client clears private state; state preserved. | Unit + Emulator + WS | PARTIAL: isolated archive_fence_is_atomic_with_room_change; actual room hook not wired passed; remaining layers NOT RUN |
| C11 / T-073 | No hidden data, email/UID, raw state or secrets in safe error, log, receipt, summary, notification, metric labels or assistant. | Unit + integration | NOT RUN |
| C12 / T-063,066,068 | Existing RU translation keys/fallback; unsupported UI actions hidden and API denies; old client incompatible mutation rejected with safe upgrade/recovery. | Contract + HTTP + UI | NOT RUN |

## Lifecycle, seats, observers and next game (A2–A4)

| ID / canonical | Observable criterion | Test layer | Evidence |
|---|---|---|---|
| L01 / T-026 | 4–6 present with 3-seat module; organizer selects eligible willing 3, others remain company/observer. Other allowed counts and team fixtures validated by module. | Unit + browser | NOT RUN |
| L02 / T-027 | Absent member reservation pending/not ready; no fake consent, no lock or presence; unsupported bot disabled/denied. | Unit + browser | NOT RUN |
| L03 / T-028 | Rules/roster/team/role change invalidates readiness, assignment consent exact revision; pre-start swap requires affected consent, after start ordinary swap denied. | Unit + browser | PARTIAL: isolated config_change_clears_consent passed; remaining layers NOT RUN |
| L04 / T-029 | Concurrent create/start claims one active room slot including preparation/final review; no duplicate active draft. | Store + Emulator | PARTIAL: isolated parallel_create_only_one_wins passed; remaining layers NOT RUN |
| L05 / T-030 | Same UID competing across rooms cannot hold two active human seats; multiple paused reservations allowed; second tab not a new controller. | Store + Emulator | PARTIAL: isolated cross_room_active_seat_lock_and_rollback passed; remaining layers NOT RUN; PARTIAL: Isolated new epoch cross-room recovery and inconsistent-lock rejection pass; Emulator NOT RUN |
| L06 / T-025,041,042 | Fourth authorized participant arrives during active three-person game, only observer/company; same activity ID, seats, turn, private data and layout. AV stays. | Unit + HTTP/WS + browser | PARTIAL: isolated observer_join_does_not_mutate_or_disclose_private_state passed; remaining layers NOT RUN |
| L07 / new | Newcomer display name in authorized notice and “propose next game with …” action; no repeat on second tab/reconnect/grace or every snapshot. | Unit + browser | NOT RUN |
| L08 / new | During game one next-game lobby is only a proposal; self chooses play/company/undecided; cannot start prematurely or acquire second slot, no roster auto-enrollment. | Unit + HTTP + browser | PARTIAL: isolated next_game_lobby_dedup_and_fresh_consent passed; remaining layers NOT RUN |
| L09 / new | After terminal, select all eligible present incl waiting guest; organizer selects willing players, pending/reserved not ready; change intent/reselection resets readiness; no automatic queue. | Unit + browser | PARTIAL: isolated next_game_lobby_dedup_and_fresh_consent passed; remaining layers NOT RUN |
| L10 / T-031 | Voluntary pause unanimous eligible humans (module master as required); reject/expiry leaves running; duplicate/stale vote no double transition; observers can't vote. | Unit + store | PARTIAL: isolated pause_requires_unanimity_then_resume_preserves_state passed; remaining layers NOT RUN |
| L11 / T-032 | Needed controller disconnect/explicit live exit/revoke causes technical interruption under lease/policy without fake votes or downtime penalties; room remains for others. | Unit + WS + browser | NOT RUN |
| L12 / T-033 | Resume same saved ID after restart/days, exact snapshot/score/phase/rules/remaining timer; reacquire slot/locks and reconsent. | Unit + Emulator + restart | PARTIAL: isolated restart_preserves_remaining_time_and_snapshot passed; remaining layers NOT RUN |
| L13 / T-034 | Pause game A, start B, pause/complete B, resume A; two independent saved snapshots; no data loss or cross-game state. | Store + browser | NOT RUN |
| L14 / T-039 | Organizer transfer explicit and authorized; departure without replacement leads safe pause; old privileges revoked; distinct master permission. | Unit + HTTP | NOT RUN |
| L15 / T-038 | Safe replacement port tests supported/unsupported boundary, occupancy audit and generation, no secret transfer; actual bot strategy and Preferans replacement FUTURE. | Unit | NOT RUN; PARTIAL: Isolated consented replacement and module safe boundary pass; actual integrated scenario NOT RUN |
| L16 / T-043 | Engine round/deal complete not necessarily session complete; terminal final review/confirm exact once (or direct completion where permitted), immutable result, release locks; room persists. | Unit + store | PARTIAL: isolated result_once_and_new_party_has_new_state; final_review_requires_all_players passed; remaining layers NOT RUN |
| L17 / T-044, new | Start new game opens lobby with new willingness, seat/rule confirmations, new ID/deck or fresh module state; no reuse of previous score/state/receipt. | Unit + browser | PARTIAL: isolated next_game_lobby_dedup_and_fresh_consent passed; remaining layers NOT RUN |
| L18 / new | Completed screen has new party / return lounge / exit SamePlace and available other/resume actions. Local choices independent; lounge keeps AV/chat/music; exit stops only that user's room resources, host route not site sign-out. | Browser + real-device | NOT RUN |
| L19 / T-045 | Unique immutable result + module/rules/scoring family, local/global derived application exactly once; mixed/bot/changed human excluded from main ranking; reconnect same UID eligible. Test synthetic module only. | Store + Emulator | PARTIAL: isolated rankings_committed_once_with_final_result passed; remaining layers NOT RUN |
| L20 / T-046,068 | History scoped/paged, read-only archived; missing engine/incompatible state preserved, no legacy import, template edit doesn't change saved state/rules. | Unit + HTTP + store | PARTIAL: isolated private_template_revisions_reusable_without_mutating_existing_rules passed; remaining layers NOT RUN; PARTIAL: Isolated template/result HTTP fixture and immutable revisions pass; full checkout NOT RUN |

## Durable consistency and recovery (A2–A3, A6)

| ID | Observable criterion | Test layer | Evidence |
|---|---|---|---|
| R01 | Same request ID/fingerprint duplicate (including after lost response) returns committed receipt only after fresh auth; different payload conflicts. | Unit + Emulator | PARTIAL: isolated replay_and_wrong_version_stale_conflict; revoked_member_cannot_replay_or_read passed; remaining layers NOT RUN |
| R02 | Stale expected revision, wrong session, controller generation or old timer cannot mutate or change score. | Unit + HTTP | PARTIAL: isolated deadline_is_server_authoritative_and_stale_callback_noop passed; remaining layers NOT RUN |
| R03 | Atomic create/activate/seat locks/receipt and release on committed pause/terminal; competing starts in one and across rooms; no orphan lock. | Store + Emulator | PARTIAL: isolated cross_room_active_seat_lock_and_rollback passed; remaining layers NOT RUN; PARTIAL: Isolated restart generation recovery and cross-room locking pass; Emulator NOT RUN |
| R04 | Retryable transaction reuses deterministic clock/RNG inputs; no external side effects in callback, no duplicate seed/deal/result. | Unit + retry harness | NOT RUN |
| R05 | Commit succeeded, WS publish/HTTP response lost; snapshot recovery and idempotency restore state; no duplicate move. | Store + HTTP/WS | PARTIAL: isolated failed_publish_never_rolls_back_committed_command (API fixture) passed; remaining layers NOT RUN |
| R06 | Two tabs/reconnect takeover requires current controller generation and explicit consent, fences stale client, no double seat. | Unit + WS + browser | PARTIAL: isolated takeover_fences_old_tab passed; remaining layers NOT RUN |
| R07 | Lobby promotion duplicate/stale/competing start; fresh config and ready; restart loses intents only, promoted durable draft preserved. | Store + Emulator | NOT RUN |
| R08 | No unproved active interval charged after restart/storage outage; deadlines frozen/remaining restored; stale deadline/repeated deadline safe. | Unit + restart | PARTIAL: isolated restart_preserves_remaining_time_and_snapshot passed; remaining layers NOT RUN; PARTIAL: Isolated epoch fencing and prior remaining-time preservation pass; actual restart NOT RUN |
| R09 | Voluntary pause vs command/resume or technical pause vs vote; no duplicate transition, fixed voter set. | Unit + Emulator | NOT RUN |
| R10 | FINAL_REVIEW interrupted; retain pending review, result not fabricated; resume exact phase, required confirmations. | Unit + store | NOT RUN |
| R11 | Storage failure/quota denies mutations and reports only last acknowledged state; no speculative lock release, restore on recovery. | Fault-injection + HTTP | NOT RUN |
| R12 | Unsupported version, missing module, failed migration, old scene/manifest remain read-only/compatible as allowed; originals preserved. | Fixture + store | NOT RUN |
| R13 | State/index/journal/receipt/result bounds, paused cap rejection, history paging; no deletion of unfinished games or data on restart. | Unit + budget trace | NOT RUN |
| R14 | Finalization/ranking crash before/after apply, correction audit and terminal repeated request; result uniqueness survives receipt expiry. | Store + Emulator | PARTIAL: isolated rankings_committed_once_with_final_result passed; remaining layers NOT RUN |

## Presentation contract (A5, A6) — supplied brief §16, all 13 requirements

| ID / brief criterion | Observable criterion | Test layer | Evidence |
|---|---|---|---|
| P01 / 1 | One deterministic test-only engine supports two distinct independent presentation adapters. | Contract + browser | NOT RUN; PARTIAL: Two synthetic adapter contract tests pass; actual browser NOT RUN |
| P02 / 2 | Switch adapter without changing activity ID, authoritative state/revision, seat/controller/rules/score. | Browser + store | NOT RUN; PARTIAL: Synthetic presentation switch preserves semantic command; actual browser/store NOT RUN |
| P03 / 3 | Two clients use different presentations concurrently in same activity, same legal command API. | Browser + WS | NOT RUN |
| P04 / 4 | Same seed/config/commands through both adapters produce equal results; input gestures map to semantic commands. | Contract + unit | NOT RUN; PARTIAL: Synthetic adapter commands equal; real game seed/score/browser NOT RUN |
| P05 / 5 | Skipped animation, renderer exception, hidden tab/suspend or context failure doesn't corrupt/block authoritative game; fallback safe. | Browser + unit | NOT RUN; PARTIAL: Synthetic load/update failure fallback passes; actual browser NOT RUN |
| P06 / 6 | Duplicate/gap/out-of-order events/reconnect restore latest authorized snapshot, no full animation replay; stale commands denied. | Contract + WS + browser | NOT RUN; PARTIAL: Synthetic stale revision and old callbacks rejected; actual WS/browser NOT RUN |
| P07 / 7 | No private state via events, camera, observer, raw objects or presentation contract; authorization is server-side, not renderer hide. | Unit + HTTP + WS + browser | NOT RUN |
| P08 / 8 | Switch presentation/return to lounge/game selection without remounting room AV/music provider, socket or interrupting voice. Test resource identity and actual two-user AV separately. | Browser + real-device | NOT RUN |
| P09 / 9 | Network/bundle trace: ordinary lounge/2D does not fetch unselected game/3D assets, no heavy library added. | Build + browser | NOT RUN |
| P10 / 10 | Teardown on 20 switches releases owned listeners, timers, workers, render loops, mock GPU resources; no growing peer/room subscriptions. | Browser + resource counters | NOT RUN; PARTIAL: Synthetic 20 switches balance mount/dispose; actual browser resource trace NOT RUN |
| P11 / 11 | Existing scene v1, IDs, old manifest, API, room/book/movement/media/assistant regressions pass; new layout seat IDs stable with observer join. | Contract + repo CI + browser | NOT RUN |
| P12 / 12 | Frozen Preferans 336 blobs and other site modules unchanged; existing host/dependency tests pass; no runtime legacy import. | Freeze + full CI | NOT RUN |
| P13 / 13 | No additional mandatory paid infrastructure/dependencies, no 3D renderer service, no billing/environment changes. | Diff + deployment/budget review | NOT RUN |

Actual 3D Table/Immersive rendering, personalized models, WebGL/WebGPU/VR performance and asset licenses/storage: FUTURE. Synthetic adapters do not prove these.

## Assistant (A5, A6)

| ID | Observable criterion | Test layer | Evidence |
|---|---|---|---|
| A01 | Actual active session and module/version, exact rule snapshot/version, role-safe summary and result; catalogue selection alone never treated as gameplay. | Unit + integration mock | PARTIAL: isolated assistant_context_public_only_and_actual_rules passed; remaining layers NOT RUN |
| A02 | Versioned rule registry serves only approved bundled sources and bounded relevant excerpts; missing/incompatible rules no invention. Two rule fixtures. | Unit + mock | NOT RUN |
| A03 | Room, speaker, current scene/location, participants with individual name consent; non-consenting anonymous, revoke/departure clears invalid context. | Unit + HTTP mock | NOT RUN |
| A04 | No hidden hands/deck/raw state, secret result detail, chat transcript, audio/video, email/UID or private notes sent externally; observer/requester scope checked. | Unit + mock inspection | PARTIAL: isolated assistant_in_transaction_port_never_reads_private_player_projection passed; remaining layers NOT RUN |
| A05 | Ten prior pairs retained under existing byte bound (clipped if needed), bounded rule excerpts/summary, quotas/timeout/disabled paths; no automatic call or retry. | Unit + mock | NOT RUN |
| A06 | Rule text/context treated as untrusted; prompt injection does not grant tools or mutate; no game mutation capability or live AI bot. | Contract + mock | NOT RUN |
| A07 | Assistant unavailable/rules unknown/budget fail does not break room or game; no real provider call in CI. Future voice/tamada/host explicit consent separate. | Fault + browser | NOT RUN |

## Resource, integration and release gates (A6)

| ID | Observable criterion | Test layer | Evidence |
|---|---|---|---|
| B01 | Idle/reconnect: no new periodic heartbeat/presence writes, no per-frame transforms or extra game sockets, bounded reauth/recovery and coalesced projections. | WS + operation trace | NOT RUN |
| B02 | Measure per-command reads/writes, bytes, contention/retry cost, room/active/paused limits and storage headroom; shared Firebase quota not guaranteed by local counters. | Emulator + controlled trace | NOT RUN |
| B03 | Current capacity and rate/circuit behavior; safe denial and pause when budget exhausted, existing site unaffected; no auto-pay. | Fault + resource review | NOT RUN |
| B04 | Metrics bounded finite component/module/mode/outcome labels, no UID/room/activity/avatar IDs or private data, no per-frame server telemetry. | Unit + config review | NOT RUN |
| B05 | Warm latency and resource trend measured against current resource budget; actual device AV and render load measured separately; no claims based solely on mocked tests. | Browser + real-device | NOT RUN |
| G01 | Exact branch and docs-only A0 diff; no tracked helper artifacts, docs links valid; review canonical addendum. | Installer + Git review | NOT RUN (Owner checkout) |
| G02 | SP05.9 baseline admission and bidirectional AV, earlier asymmetric issue resolved/dispositioned; real private acceptance evidence, no false green. | Real-device + Owner | NOT RUN |
| G03 | Full locked repo CI (`task ci` or exact equivalent), actual host + frontend typecheck/lint/build/Playwright, all relevant tests, CodeQL, freeze, no suppression. | Full CI + hosted | NOT RUN |
| G04 | Actual Firestore Emulator transaction races, restart/authorization and direct-client deny; distinguish MemoryStore from Emulator. | Emulator | NOT RUN |
| G05 | Docs current, all stages evidenced, temporary files cleaned safely, no new required paid resources, explicit limitations and rollback, final PR scope only SP06. | Review | NOT RUN |

## End-to-end scenario script (synthetic test module, private test environment)

1. Verify room A permits 4–6 attendees and test module requires 3. Accounts 1–3 join with actual current membership and media opt-in; 4th not yet in room. Organizer proposes module/rules, each declares play, choose 3, confirm seats/rules, start. Assert one activity ID/active lock per player, room and meeting stable. Use two different presentations, including fallback after renderer failure; assert equivalent legal commands and no AV remount.
2. Fourth account joins room during running game, see authorized display name/newcomer notice and next-game action; no seat/turn mutation. Observer view lacks private hands/events and cannot command/vote. Fourth chooses play next; one current player chooses company. Verify no second active session or automatic start. Test denial after revocation without leaking receipt.
3. Finish a round, verify same ID if module hasn't finished; then finish session and confirm result (repeat confirmation and simulate lost response). Result unique; locks released. Each participant makes independent result choice. Organizer selects new party from willing people incl newcomer, exact fresh consent; someone returns lounge and remains in chat/media; someone exits SamePlace and others continue. Ensure new ID/fresh state, no copied score or auto-inclusion.
4. Pause second session with explicit unanimous vote; freeze timer, start another compatible session, pause or complete it, resume same saved session after process restart. Inject stale command, duplicate, missing module, network failure, quota failure, unauthorized view. Verify recovery and unchanged snapshot/score/rules. Test two competing rooms for same human lock and actual Emulator race.
5. With mock provider, ask assistant about exact active rules and room; inspect payload for consent and byte bound, versioned excerpts and no secret state. Render mode switch, twenty teardown cycles, network trace for lazy loading and one room transport; real two-account audio/video check separately. Verify freeze and full CI. No production game fixtures, real 3D, live AI billing, or real private data in logs.

Record results under stable IDs. Full SP06 readiness means generic contracts verified, not real Preferans/Domino parity, bots, 3D or public release. Any remaining blocker must be explicit and approved before progressing; never waive hidden-state/transaction/authorization/freeze failures.

## A1 isolated evidence (2026-11-29)

- `tests/test_activity_manifest.py` (20 existing) + `tests/test_activity_sdk_contract.py` (33 new): 53 passed; Python 3.13.5/Pydantic 2.13.5, reconstructed source subset. `tests/activity-wire.test.mjs`: 1 passed, Node 22.16.0/global TypeScript. Actual locked checkout and host tests not run.
- C01/C02: isolated PASS for v1 unchanged, DTO strictness, known version/loader validation, structural shared fixture/type generation; runtime browser schema and full build still NOT RUN.
- C03/C04: isolated registry and access-policy PASS only. Production registry empty; real API membership, grants and revocation NOT RUN.
- C06/C07/C08/C11: fixture projection, event default server-only, bounded payload and receipt shape PASS in subset; actual HTTP/WS privacy, stale generation/revoke, logs and integration NOT RUN. No claim of full criterion pass.
- P01/P04: deterministic engine fixture and two descriptor metadata choices only; actual presenters and switching NOT RUN. A02: exact-version/config-specific bounded rules excerpt PASS in isolation; actual assistant integration NOT RUN. All other rows unchanged; no full gate cleared by mocks.

### Partial continuation evidence

78 focused Python tests passed (53 A1 and 25 new); 7 Node tests passed (1 A1 and 6 new), with strict TypeScript compilation. Python 3.13.5, Pydantic 2.13.5, pytest 9.0.2, FastAPI 0.128.2, Node 22.16.0. Reconstructed isolated source subset, real MemoryStore and synthetic ACL/HTTP/meeting fixtures, not a full repository checkout or Firestore Emulator. Owner reported A1 full local CI green and push; remote branch HEAD verified. No full CI, Ruff, CodeQL, actual browser/media or provider calls for this package.

`test_activity_host.py` and `test_activity_api.py` contain the new Python tests. `activity-presentation.test.mjs` covers local mode changes, command equivalence, stale loads, fallback, cleanup and individual post-game actions; P01/P02/P04/P05/P10 and L18 have partial local evidence only. No real browser, room, provider, network, Emulator or full-repository acceptance is claimed. G02–G04 remain open.

## Final candidate test evidence

The 91 Python and 10 Node focused checks were run only in a reconstructed isolated subset, using MemoryStore and synthetic authorization/transport adapters. Three TSX syntax checks passed; not a React typecheck. Actual composition dispatch extensions, real Hub four-guest and AssistantService mock tests are supplied for Owner full checkout; not run here. Local Firestore Emulator test skipped. G02, G03, G04, G05 remain unverified; no row is promoted to complete on the strength of an isolated pass. Actual module-specific games and renderers remain future. See current progress and test strategy for commands.
