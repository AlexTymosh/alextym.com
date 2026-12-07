# BOC02 checkpoint 5: Hub-backed start proof and live authorization scope

Base PR #370 head `1a47f7bd60cc7606ce93f684075f13be3afd8333`, main
`1080fae5b2d7ce433b085c3b100432ce3f87499e`. Same branch and same PR.

## CP4 CI correction

Backend on run 47803257933 passed (2,519 passed, 13 skipped, 1 warning;
25 CP4 start-owner cases executed). Project failed the repository raw Cyrillic
check at `games/battle_of_captains_activity/module.py:111`. Convert Russian
rule excerpt characters to Unicode escapes; preserve the decoded text exactly.
Normalized previous source fingerprint matched the GitHub blob; Python AST
comparison before and after conversion was identical. Do not modify repository
policy or add an exemption. Run `task repo:cyrillic-check` before commit, in
addition to scoped Ruff. Full CI remains the GitHub gate.

## New internal bridge

`activities/realtime/hub_access.py`:

- `HubStartAuthorization` supplies actual `HubPresence`-backed callbacks for
  `StartOwner.prepare` and `confirm_and_activate`. Pin actor connection,
  room, meeting, child space, activity, global Hub epoch, room and activity
  revision, and the complete start proof. A changed ready proof or policy
  revision rejects activation; a committed but unconfirmed start must be
  cancelled or recovered through the existing lifecycle owner.
- `HubAccess.issue` performs an authorized read transaction outside Hub.lock.
  Check the current process/epoch, active marker, room ACL and entitlement,
  bound child and durable grant, module, exact human seat connection/generation
  and seat lock. Spectators have no binding and only the allowed spectator
  scope. A social-only participant receives no board grant. Recheck the live
  stamp after the transaction. No browser input can supply a LiveGrant.
- `LiveGrant` is an internal, process-local, bounded authorization capability,
  not a wire token. `check` uses the current Hub lease, scope and revisions
  without a storage call. Expiry is a hard upper bound (60 seconds maximum,
  aligned with the existing AUTH_SECONDS value), not permission to ignore
  revocations. Reissue requires a fresh authorized transaction. An unrelated
  global epoch change conservatively invalidates grants. `controller` checks
  the current RAM binding and phase. `viewer` returns only authorized role and
  scope, not the game state; summary is not full-board permission. Terminal
  results remain on the durable authorized result path.
- `disconnected` is only for a trusted serialized owner handling an ordinary
  dead transport lease. It will not disconnect a replacement controller or
  infer grace across a changed room/space/policy revision. Ambiguous departures
  must be classified by the future composition. It invokes the existing kernel
  grace mechanism outside Hub.lock. No durable reconnect/generation handoff
  or automatic scope readmission is added here.

## Security and integration limits

This is a server-only bridge for a not-yet-exposed runtime. No public routes,
WebSocket frame types, scheduler, production registry, deployment settings,
legacy host dispatch, Firestore provider changes, or new paid services. No
claims of production authorization completeness. No provider I/O under the Hub
lock; actual input, projection and send ownership must still be serialized and
revalidated before mutation/delivery. The current composition fences some room
changes after the storage commit, which leaves a possible commit-to-Hub gap.
A live grant alone does not close that gap. Explicit ACL revocation is not a
network disconnect: the future owner must block input/projection immediately,
retire or interrupt appropriately, and durably reconcile exact locks. A
room-policy mutation must fence the live capability before committing or use
another reviewed atomic fail-closed handoff. Prove child-grant, entitlement,
process replacement and controller-generation revocation paths before enabling
any route. No permanent positive ACL cache and no per-input provider read loop.

Remaining BOC02 work: actual ActivityHost realtime dispatch and room-policy
transition protection, durable generation rebind/retirement, serialized runtime
owner and scheduler, existing WS integration with bounded frames and queues,
authorized projection and final pre-send fence, production availability off,
and actual Firestore emulator/transport/security regression tests. Do not mark
BOC02 complete until these gates pass.

## Verification

- 100 earlier domain and runtime tests, 45 previous host/start tests, 26 new
  Hub access cases: 171 passed in 5.75s in an isolated reconstructed environment.
  The 71 infrastructure-dependent cases used temporary host/registry/store/Hub
  doubles. These doubles are not shipped; the delivered tests use repository
  `World`, `MemoryStore`, `Hub`, `Meeting`, `Person`, `ActivitySpace`, and the
  existing CP4 fixture. Execution on the complete repo is pending CI. No live
  Firebase, real transport, or real media test was run in this environment.
- New coverage: full-proof start changes, postcommit race, exact actor scope,
  observer restrictions, stale tab, durable child/ACL/lock checks, invalidation
  during grant issuance, local revision and lease expiry, no storage calls on
  local checks, foreign owner/epoch, ordinary departure/grace vs policy changes,
  stale RAM binding, reissue authorization, terminal projection refusal.
- Python compilation and package raw Cyrillic scan passed. Ruff is not installed
  in the isolated environment, and GitHub checkout is unavailable (DNS).
  Run scoped Ruff check/format and repository Cyrillic check in the real checkout;
  no local full task ci required. No unsafe fixes or lint exemptions.
