# SP07.4 acceptance and delivery gates

Base: `40375e8c2ec98a21813b8b9573a420229972238f` (PR #336). Candidate branch `feat/sameplace-room-sdk`.

## Scope and status

Implemented candidate: bounded durable child descriptors and grant lifecycle, parent-revocation pruning, stable session binding in create transaction, direct join/re-entry, lazy legacy unfinished-room adaptation, scoped directory and saved-session list, presence mutation reservation, modal matching the approved layout, room navigation entry, visible pre-game controls, four locally selectable palette foundations, versioned public presentation-event envelope with revision-local ordinal, normative architecture and module guidance. No new dependencies, production settings or paid services.

Limits / decisions: existing root ACL schema and ActivityHost retained; one live activity workspace and one active session per root. Durable child rooms allow multiple saved sessions, not parallel running rooms. The `primary` module slot is the only executable child template in this candidate. Global cross-root unfinished filter, complete room template/loader generalization, repeated invitation management for an already open room, durable invitation receipts, full visual parity, complete setup simplification, remaining Design System migration and authorized event delivery/animation runtime are not completed here. Personal theme is browser-local. Legacy saved spectators without persisted grants cannot be recovered from old records; only current organizer/controllers are recoverable. A draft rule form not yet committed to an activity is transient. Completed game state is never removed by descriptor retirement. Existing server constraints on active session, storage and exact versions remain.

## Automated gates

- Exact base and every modified blob verified by preflight; untouched legacy freeze check before and after apply. No direct production deployment.
- Repository hygiene, locked backend pytest, generated contract equality, Python formatting, frontend lint, typecheck, localization, unit tests, build, Playwright and Docker CI. Run `ci-no-task.py --format --workers 1`. The installer itself is not a passing CI result.
- Unit/contract cases: accepted grant survives leave and empty live cache; decline/expiry/nonrecipient cannot join; root membership and entitlement deny; stable legacy child ID, no duplicate binding; transaction failure does not partially bind; grant prune; terminal descriptor retirement preserves sessions; event envelope bounds and identity; invalid palette fallback.
- Integration: actual Firestore Emulator with same transaction boundaries, actual authenticated HTTP and existing BFF, status/list privacy, exact root/child scope, session proof and lock generations. No new external provider required.

## Private acceptance (blocking before merge/pilot)

| ID | Scenario | Expected |
| --- | --- | --- |
| R1 | Five authorized people in parent lounge; invite two others and organizer to Preferans | Centered modal with approved card motif, short name/activity sentence, exactly two main actions; no rules before admission |
| R2 | One declines or expires | Remains in lounge; no grant, guessed ID denied |
| R3 | Accepted guest leaves game room | Location changes, granted room appears in Locations without new invitation |
| R4 | Last person leaves; room meeting eventually evicted | Same stable child and session ID on return, no duplicate state |
| R5 | Refresh/restart with an unfinished game | Parent reauthorization, directory shows original game; players rejoin and resume safely with existing readiness protocol |
| R6 | Uninvited parent member / other root / removed member / revoked licence | No grant or private projection, direct HTTP cannot bypass scope |
| R7 | Concurrent accept/leave/start, duplicate request, stale status, lost create response, close race | No duplicate activity/seat lock; safe retry and recovery, no cross-room leak |
| R8 | Player leaves running game | Technical pause; other people remain in the intended room; spectator departure alone does not pause |
| R9 | Two users stay in lounge, three in isolated game room | Correct audio/video channels, no duplicated WebSocket; 20 repeated transitions and cleanup |
| R10 | Controls before table at 1366x768 and 1280x720 | Ready/start accessible without scrolling below playing surface |
| R11 | Switch warm/cool/dark/neutral, reload | Preference persists locally; palette not shared; game artwork unaffected; check modal and location list against approved examples |
| R12 | Existing legacy unfinished game with old module ref | Compatible saved engine and correct admission; no duplicate room alias or altered score |
| R13 | Complete game and retire room | Historical session/results remain available according to policy; directory slot freed |

Record actual browser screenshots, test logs, relevant revisions and results. Do not mark an unrun gate passed. If CI is green but acceptance fails, fix within this PR rather than advancing to SP07.5. If real deployment is required for private acceptance, Owner explicitly approves the private environment; Vercel and Render must match the commit. Do not modify billing or global publication.

SP07.5 additionally requires one readiness action per final rules/roster, full original Preferans UI/menu/animation/score history, media under own avatar, shared scene anchors/animation runtime with authorized events, and complete shared UI theme migration. Bots and Domino follow only after both PRs' private acceptance.
