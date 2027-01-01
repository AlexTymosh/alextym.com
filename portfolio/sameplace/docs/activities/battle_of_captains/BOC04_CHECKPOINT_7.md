# BOC04 checkpoint 7 - ROOM01C isolated location chat integration

Base PR370: `a0ef54744878dac6706b6a40cce84b1b841f8dd8` (CP6).
ROOM01C merged main: `08f04d4f19be0ec913f1bee6616fc0532fcf34ab` (#390).
CP6 project check passed; the scoped PixiJS dependency policy is accepted.

## Integration

Retain the entire ROOM01C common chat and isolated location chat contract.
The meeting shell mounts RoomChats once, with the common LocationNavigator
and chat trigger. The actual realtime departure resolver, channel callback
and workspace prop are retained. No Captains-specific chat, new transport,
media scope, provider, or persistence implementation. Preserve the shared
chat's existing read limiter and all three local chat routes in social/api,
without removing the realtime socket driver, its optional snapshot delivery,
media fences or send lock. Keep both suites in Taskfile. The rest of the new
main changes merge normally, including BFF allowlist, metadata, Hub, service,
types, chat models, moderation, and tests.

ROOM01C owns temporary meeting-local chat (40 messages, bounded channel
retention, membership/connection fences, no new Firebase writes). In a stable
child location a rematch is not a new chat; chat scope must not follow game
epoch. Common chat remains separate and durable. An invited observer still
in the lounge cannot read child chat, and stale location proof must fail.
No changes to ROOM01C retention, grants, access rules or release policy.

## Regression coverage

Extend the existing six/eight-human production-registry ASGI acceptance
scenarios with actual scoped chat HTTP page/send calls during live play,
pre-join observer isolation, stale proof, late observer admission and history
across rematch. Existing game ack/continuity and reconnection assertions
remain in place. Add a client test proving chat-only sequence/revision
updates do not reset the live game or accepted input sequence, while an
actual departure clears it. These are new repository test cases, not an
assertion that they have already run in the complete checkout. No live AV,
network throughput, hosted acceptance or provider usage claim.

The installer validates eight published Git blobs and exact patch anchors.
It accepts a newer fetched main containing ROOM01C if the three reviewed
overlapping sources are unchanged and there are no unexpected conflicts.
It preserves unrelated auto-merged paths, backs up originals and stages the
reviewed merge. A synthetic Git merge test passed with a conflicting shell
and unrelated incoming changes; installer and new test snippet syntax passed.
This does not replace a merge/test against the full actual checkout. Check new/modified files rather than inherited Markdown
whitespace. Scope Ruff to the social API and extended ASGI test, run focused
Node tests, then commit and push the same PR. Full CI remains the integration
gate. No new dependencies and no production activation. Renderer and artwork
from CP1-CP6 remain unchanged. Continue final graphics after integration.
