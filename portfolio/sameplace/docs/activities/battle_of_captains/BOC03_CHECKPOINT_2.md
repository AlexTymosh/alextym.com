# BOC03 checkpoint 2 - consent to reopen the next-game lobby

Base: PR370 `4bbd8c6d61726475bc4eff855bd3a6e5d0a84ba5`;
main `b76a6d963cff26c1e14dc03ddc29aa1ff405d1cd`.
All five CP1 files are present. Backend job 147882238074, run 48180609328:
2831 passed, 2 failed, 13 skipped, one warning. Both full-roster scenarios
completed the first round, including late observer, input acknowledgments,
result projection and released locks. Their first restart returned HTTP 409
`PLAYERS_NOT_READY`. The shared Room SDK `space_runtime.py` requires
`space.joined <= space.rematch | {participant}` before resetting a terminal
session. The original test omitted the existing `again` protocol. The generic
realtime terminal view also had no control for that protocol.

## Changes

- Preserve the backend consent gate. The two full-roster ASGI cases first
  expect refusal, even after the other playing humans consent but the observer
  has not. Then the observer explicitly agrees to reopen preparation. The
  organizer resets the completed match through the real `restart` endpoint,
  in the same child room, and the existing second-round test continues.
- Reopening preparation is not accepting a playing seat. The observer starts
  the second lobby undecided and is not added to the selected roster; all
  human players still explicitly choose play and confirm readiness. Keep
  checks for new activity ID/epoch, old input refusal, result integrity and
  locks. No test skip, no weakened server authorization, no timing shortcut
  beyond the existing test-only completion trigger.
- Add `nextLobbyAction` to the existing realtime-party model. Use the fresh
  room-scoped session, current child members, their rematch confirmations and
  existing room-level organizer permission. A completed solo training can
  reopen immediately. Other participants, including observers, can consent
  once; the authorized organizer can reopen once everyone else has agreed.
  Participants may leave to the lounge instead through the existing action.
  Busy, stale, unadmitted, incompatible and non-completed views are gated.
- Render this action inside the existing `RealtimeParty` terminal view, pass
  the existing `space` mutation from `ActivitySpaces`, and add Russian i18n
  messages that distinguish preparation consent from willingness to play.
  No automatic restart, forced playing seat, new socket, polling timer,
  Firestore operation on a game tick, or change to the shared backend gate.
- Four additional cases in the existing realtime-party Node test cover the
  policy. No new test runner, dependencies or Taskfile modification.

## Verification and boundaries

Four isolated Node tests of the actual new helper passed after strict ES5
TypeScript compilation. Installer and patched Python syntax passed using
CP1 archive source with the verified remote Ruff-formatted restart anchor.
The two changed JSX fragments were parsed by TypeScript. All 14 patch anchors
occur exactly once in the pinned GitHub files. This is not a full checkout,
React render/typecheck, Ruff or ASGI integration execution. Run scoped Ruff
on the changed Python test, then GitHub CI on the exact new head. Keep the
first-round and the second-round assertions; a green CP1 result-projection
unit suite does not prove the new multiplayer scenario passes.

Decision: retain current SDK's unanimous consent among joined participants
for changing the common completed-game view into next preparation. This is
separate from the next roster; a spectator may consent and stay a spectator,
or return to lounge without leaving the SamePlace meeting. A different
non-blocking, organizer-only preparation policy would require explicit
product approval and a shared SDK review; this checkpoint does not silently
change it. Interrupted matches use the existing terminal/leave path, not a
new restart policy. Actual browser rematch acceptance, transport fault tests,
bot balance, AV and soak remain open. No visual-art, gameplay, ranking,
publishing or infrastructure changes. Keep PR370 and the same feature branch;
no local full task CI required per Owner policy. Do not merge or publish.
