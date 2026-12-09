# ROOM01F — source-fenced activity recovery

Base: `0210c28908730ef5634b84a8ee4907e25191f49d` (PR #392 merged with green CI).
Product authority: [Room & Activity Lifecycle v2.0](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md), B07/R11. The specification remains unchanged.

## Recovery contract

- The browser hint is still account/room scoped and is not admission authority. No extra provider storage, writes, listeners or game-specific recovery APIs.
- Automatic re-entry now requires the authorized lounge scope of a fresh room snapshot. A joined child must match the viewer's actual media/location membership before recovery can be armed. Missing, inconsistent or private-conversation sources cannot initiate an automatic join. An addressed activity invitation or a different confirmed child supersedes the old target.
- Recovery uses the existing server TransitionProof; each retry on the same source reuses its request ID and membership. A new transport gets a fresh proof. A membership change on the same transport cancels the attempt instead of silently rebasing it, including A-B-A. The existing server guard and durable grants remain authoritative. An HTTP success alone is not membership confirmation. Existing bounded retries, cooldowns and aborts remain in place.
- Deferred departure stores the child, meeting and membership generation, not a replayable credential. It can only issue a new guarded leave when the server still confirms that exact membership. A new membership of the same child is not the original departure. Legacy ID-only markers suppress restoration but cannot authorize an automatic departure. A replacement connection may still belong to the same live membership. The live explicit departure and its definitive rejection retain their existing UI handling.
- Unbound preparation recovery is still existing-only; saved sessions use the normal authorized directory join. Recovery cannot reconstruct lost drafts or consent. Voluntary exits clear recovery intent. Local storage refusal is handled conservatively. No change to game commands, generated SDK wire schemas, media publication or recording.

## Verification and remaining work

Eight new isolated Node cases compile the recovery controller under ES5 and check request reuse, new transport, private/invalid sources, A-B-A cancellation, superseding invitation/child, mismatched membership, explicit exit, and exact queued departure scope. Existing synthetic activity/Preferans recovery fixtures are migrated. The new suite is registered in the existing frontend contract task. The local test runner checks generated wire contracts before browser tests, and runs Playwright in small independent groups with one worker. It is a Windows test script, not a replacement for CI.

The full repository integration and real browser acceptance must run locally and in CI; the isolated tests do not prove the whole application behavior. Remaining R11 work: bounded recovery of the exact private conversation, restart behavior, explicit leave versus simultaneous remote-tab changes, and end-to-end recovery/AV checks. The old generic `gossip` location identifier cannot safely authorize return to a private group. Full cross-endpoint reservation/reconciliation and R14 backend multi-client RTP acceptance remain open. Do not certify ROOM01 or infer end-to-end SLO compliance from this checkpoint.
