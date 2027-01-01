# BOC02 checkpoint 7 — shared host dispatch and pre-commit policy fencing

Base feature commit: `47f969c524dfc0f6ca4f73d86c1d820d537dfc23`.
Unified registration main: `6e05acd4a9ab4b35a0e148e5446c033426681528` (PR #374, ADR 0016).
Continue on `feat/sameplace-battle-of-captains`, PR #370. No release or catalogue publication.

## Shared host integration

The existing ActivityHost is now explicitly aware of a durable `realtime_marker`.
The generic tabletop start cannot start a realtime manifest, including the atomic
start path. Tabletop lifecycle intents and active state projection/command
continuity reject marked matches instead of decoding nonexistent durable physics.
The assistant's existing tabletop context path skips marked RAM matches rather
than attempting to decode their state. A dedicated authorized realtime projection
path must be implemented before exposing the game.

An ordinary transport departure in the current process and meeting no longer
invokes the tabletop pause policy for a marked match. Lazy maintenance still
checks current organizer authority, membership and entitlement. A restart,
changed meeting or revoked policy takes the existing technical-interruption path,
which now atomically commits an interrupted marker, abandons the record, releases
exact existing player locks and clears the slot. The caller already increments
the durable revision; the helper does not increment it twice. No result or rank is
created. Exact interrupted replay remains idempotent; a competing completed result
cannot override the interrupted marker. Turn-based records keep the old behavior.
Organizer-role revocation is conservatively terminal at this checkpoint; live
handoff and per-seat DNF on explicit revocation are not yet wired.

## Policy write barrier

`rooms/api.py` has an optional context-manager port wired in the existing
`social/composition.py`. Room commands, catalogue and licence changes, approval,
limits and redeem mutations enter a process-local guard *before* invoking storage
and leave it after the existing notification callback. No Hub lock is held across
provider I/O. Overlapping writes use a counter and monotonic generation. Even an
exception or uncertain commit invalidates earlier realtime grants. The existing
Hub epoch, media transport and tabletop notification behavior are not changed by
this barrier. A local realtime grant now carries the policy generation; checks
reject grants while a guarded mutation is active and require fresh authorization
afterward. Ambiguous departure is not treated as ordinary transport loss.

This is a conservative global barrier for the initial single-process pilot. It may
invalidate grants in unrelated rooms; measure and refine scope before scaling.
No extra provider read/write is introduced by the barrier itself. Reauthorizing
a stale grant does read the existing durable policy, so this is not a proven
whole-application read saving. Never hold Hub.lock across a provider transaction.

## Remaining release blockers

- No public start dispatch, scheduler, socket frames, authorized realtime view,
  or complete RAM owner is wired yet. The candidate registration remains test-only.
- The guard covers the named Room Core HTTP mutation paths, not arbitrary direct
  administrative storage writes, all social endpoints, or external identity changes.
  Audit every revocation entry point. Enforce the current generation at mutation
  and immediately before enqueue/send in the actual transport; guard checks alone
  do not establish an end-to-end send fence. No production security claim.
- On durable interruption the future owner must discard its RAM state, reconcile
  exact terminal outcome, and suppress stale or in-flight frames; this package
  does not implement that owner. Ordinary disconnect grace is still an internal
  runtime feature, not end-to-end reconnect acceptance.
- Preserve one existing socket, bounded/coalesced projections, no per-tick
  Firestore I/O, no new game-specific environment flags, and no independent
  authorization or media stack. Register a reviewed factory and static client
  adapter through ADR 0016 only when that route is safe. Default coming_soon.
- Full live room, WebRTC, provider/emulator, registry and cross-game regression
  acceptance remain pending. No merge into main before project acceptance.

## Evidence

CP6 GitHub CI run 47806988775 on the pinned base: all five jobs passed; backend
2,635 passed, 13 skipped, 1 warning; all 15 rebind tests ran, Ruff passed.
CP7: 192 isolated checks passed (186 previous and 6 new). The local harness uses
existing game/runtime source and temporary infrastructure doubles; the full
repository is not available locally. The 14 new delivered test functions include
8 actual-host/router tests not executed locally. Compileall of delivered Python
files succeeded. The shared-file edits were checked against exact source anchors
from the pinned GitHub commit; the installer validates the branch, clean tree,
base commit, exact tracked contents, full-line edit anchors, parses resulting
Python, and refuses to overwrite new paths before writing. The full patched
checkout, scoped Ruff and GitHub CI remain mandatory gates. Do not count the
isolated results as actual ActivityHost/Firestore/HTTP acceptance.

Install using the included `apply_boc02_cp7.py` from the root of the dedicated
feature worktree, after extracting the ZIP into a temporary directory outside
the repository. Do not unpack it directly into the worktree. Run scoped Ruff
and `task repo:cyrillic-check`, stage only the nine intended paths, push to
existing PR #370. The full local `task ci` is not required by the Owner workflow.
