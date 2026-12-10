# LAUNCH01F — acceptance ledger and release gates

Candidate base: `d186c040a88bbf54491c8417962b3928f218774b` (PR #398, merged design foundation from PR #399). This ledger supersedes obsolete implementation-status tables in earlier checkpoint documents. It does not certify acceptance. Requirements: [Lifecycle Standard v2.0](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md), L01–L23 and ROOM01 regression. Keep #398 Draft until the gates below are met. ROOM02 is separate.

## L16 corrective change

Preferans early rated remains on the existing atomic invalidation strategy, rather than introducing a second pause mechanism. An offer cannot start while a game countdown is active. The opt-in module flag checks the persisted Host deadline without adding provider reads; the trusted evaluator also refuses any active module clock, including one suspended by a shared overlay. A new clock started during an existing offer is a state mutation and atomically invalidates the offer. No time spent on an active rated vote is counted toward a subsequently started penalty clock. Existing normal/technical pause, penalty ledger and cooldown are unchanged. This is a conservative eligibility restriction, not a new rating rule. Domino and Oligarch remain unranked. The existing generic policy is unchanged for modules that do not opt into this restriction. Existing UI already explains timer-related unavailability. No game presentation or design token changes.

## Evidence ledger

Each row has code/test references, but a reference is not a passing result. Mark PASS only with actual evidence on the final candidate commit. Automated tests operate on synthetic storage and identities. Check UI in a private test room, using test accounts. Do not mutate production rankings, perform provider cleanup, or run load against deployed systems just to fill this ledger.

| ID | Automated evidence to collect (existing unless marked new) | Additional browser/manual acceptance required |
|---|---|---|
| L01 | `test_launch_invitation_lobby.py`, `launch-preparation.test.mjs` | Organizer private editor; another account cannot see draft; card/domino artwork, no design regression |
| L02 | `test_launch_invitation_lobby.py`, `test_sp075_atomic_start.py`, multiplayer | 3 real users confirm in different order; one organizer start, no extra mandatory Ready clicks |
| L03 | `test_domino_activity.py`, `test_domino_flow.py`, `domino-flow.test.mjs` | Launch Domino with 2, 3, 4, 5, 6 players; allowed team formats; compare rule editor, roster and table |
| L04 | `test_launch_invitation_lobby.py`, multiplayer | Five willing, three seats: organizer selects; rejected seat remains allowed guest/watcher, no hidden cards |
| L05 | `test_launch_policy.py`, `test_launch_invitation_lobby.py`, `launch-preparation.test.mjs` | Too few players, disabled unsupported bots, useful reason and recovery |
| L06 | `test_launch_invitation_lobby.py`, multiplayer (partial) | One invitation unanswered; start without that guest; late click requires explicit spectator consent, not silent enrollment |
| L07 | `test_launch_material_consent.py`, `test_launch_consent.py` | Change material rules then theme/light mode/appearance and dealer; verify targeted consent and no accidental reset |
| L08 | `test_sp0753_r03_predeal.py`, `test_launch_material_consent.py` | Swap seats, turn watcher into player by consent, compare first dealer and each private hand |
| L09 | `test_launch_invitation_lobby.py`, `test_launch_discard_retention.py`, `launch-preparation.test.mjs` | Slow/incompatible client, no camera/mic permission; technical readiness automatically recovers or blocks with useful explanation |
| L10 | `test_sp075_atomic_start.py`, `test_activity_host.py`, multiplayer | Simultaneous start / lost response; no duplicate activity; room/media preserved |
| L11 | `test_launch_invitation_lobby.py` | Cancel preparation with guests; revoke invitations without evicting guests or changing their media scope |
| L12 | `test_preferans_maintenance_reentry.py`, multiplayer, RTP (partial) | Player leave warning; watcher leaves without pausing game; exact location and AV recovery |
| L13 | `test_sp07_table.py`, `test_activity_host.py`, multiplayer (discard rematch only) | Complete a genuine normal full-pool party; immutable result, same/new roster rematches, same room/media, new activity ID |
| L14 | `test_launch_discard_retention.py`, `test_discard_notebook_retention.py` | Organizer discard warning; non-organizer denied; no visible history/rating; everyone stays; no physical backup-erasure claim |
| L15 | `test_preferans_early_settlement.py`, `test_launch_early_rated.py`, **new `test_launch_final_acceptance.py`** | 3 player votes with scores and explicit punch elections; rating once; proper terminal dialog; unfinished deal not scored |
| L16 | `test_early_rated_policy.py`, `test_launch_early_rated.py`, **new `test_launch_final_acceptance.py`** | Decline, 120s timeout, absent player, late vote, timer restriction and retry outside active clock; no vote penalty |
| L17 | `test_early_rated_policy.py`, `test_launch_early_rated.py`, `test_activity_completion.py`, **new `test_launch_final_acceptance.py`** | Move or score change during vote; controller replacement/reconnect; normal finish beats stale vote; duplicate final accept |
| L18 | `test_sp0753_r04_finish_choices.py`, `test_launch_cross_activity.py` (partial) | Watcher opts in and withdraws next-game wish; running roster unaffected; next roster includes intended candidates |
| L19 | `test_launch_cross_activity.py`, `test_retained_scope_contract.py`, `test_retained_social_locations.py` | Domino to Preferans and back; only accepting guests move, others retain chat/radio/RTP; no second live slot |
| L20 | `test_launch_organizer_handoff.py`, `test_activity_controller_handoff_sdk.py` | Deputy accepts, organizer transient loss vs voluntary leave; fallback requires explicit consent and ACL; no seat transfer |
| L21 | `test_preferans_lounge_entry.py`, `test_preferans_maintenance_reentry.py`, multiplayer | Empty unfinished room, reload, reenter with same activity/score, fresh controller, no repeated ready |
| L22 | `test_activity_completion.py`, `test_launch_early_rated.py`, **new `test_launch_final_acceptance.py`** | Player, spectator and social-only terminal UI; no hidden hand/score details outside policy |
| L23 | `test_activity_sdk_contract.py`, `test_activity_runtime.py`, `test_launch_discard_retention.py`, design tests | Old compatible saved session, old wire without new readiness/elections, current design modes; fail closed on incompatible data, no destructive migration |

## Ordered gates

1. Run new focused Python tests and existing frontend contract tests. No long soak here. If a failure is a product defect, fix it rather than weakening the test. New tests are authored against the real Host and PreferansTable, but have not been executed against the full checkout in the package environment.
2. Commit acceptance tests and L16 corrective guard; run `task ci`, then push the same branch. CI must be green for the final candidate HEAD. Confirm PR #399 appearance and pending-space fields remain present. Do not treat CI as a complete L01–L23 pass.
3. Execute the remaining manual UI rows above and ROOM01 regression. Record commit, date, environment, scenario ID, pass/fail/blocked and sanitized evidence. A missing test account or device is BLOCKED, not PASS. Test actual cross-activity media, not only game scope signaling. Verify the actual normal full-pool finish as distinct from discard/rematch.
4. Once all functional blockers are resolved, on the final clean commit run the existing local RTP harness and six-client 120-move / 1800s idle soak, not after every intermediate change. Keep the report files untracked. The report checker shipped in the delivery ZIP verifies exact commit, scenario status and options; it does not assert UI, WAN, TURN or production storage quality. Any fix after this gate invalidates final-commit evidence; rerun affected gates and re-evaluate long soak only if warranted by changed runtime behavior. Release and hosted 5-hour acceptance from FIRESTORE_EFFICIENCY_STANDARD remain distinct, with approved test environment and quota budgets. No production writes authorized by this document.
5. Review final PR diff and manual/automated evidence, update PR body truthfully, then Owner decides merge. The production release is separate. Never use the passing soak on `5ef2973` as evidence for the new rated or retained-location implementation.
