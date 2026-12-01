# SP07.3 candidate: activity spaces

## Architecture

Permanent Room and Meeting remain the parent ACL and connection. One ephemeral ActivitySpace per meeting has its own ID, module reference, addressed invitation, consent roster, and optional durable ActivitySession binding. An invitation does not contain configuration, and admission is not a seat assignment. Room organizer and current catalogue policy are checked by the server. The existing lobby selects players and validates rules after admission. The existing host persists sessions and enforces seat/controller/revision rules. Activity space membership is checked for game commands, lifecycle and projections. Audio/video channel selection uses actual admission, not the legacy visual table marker. The meeting socket and media provider remain mounted.

The original table and notebook components are copied from frozen commit 1e76eaa4c0ba58ceed0e5b5615917a6ee229f777 into SamePlace at install time. Their assets and exact source blobs are verified; adaptation removes old transport and global DOM ownership. The original application is untouched. The old generic renderer remains for injected/other adapters, not the production Preferans space. There is no iframe, second authentication, second game socket or new paid service.

## Gates (not yet accepted)

- Run full locked repository CI on the real checkout. Validate all installer anchors against the actual tree. No automatic production deployment.
- In a private room with five participants, invite three to Preferans. Invitations are central; refusal leaves the guest in the lounge. No rule form before joining. Confirm the two remaining guests can continue talking. Check camera streams map to seat identities, not array index.
- Configure exact rules, pool and dealer in the workspace. Prepare roster, confirm readiness, play a complete game and compare to frozen original. Check dealing and collection, card drag and sorting, private hand, claim, final accounting, history, synchronized effects and all legacy actions. Current adapter displays authoritative score totals; full legacy ledger history, transport-owned controls, exact timing and visual parity are not established.
- Attempt unauthorized direct HTTP operations from lounge, wrong space, expired invitation, stale roster, removed membership and spectators. Test concurrent accept/leave/start, revocation, reload, backend restart, last participant exit, paused game resume and saved session compatibility. Test 20 repeated transitions and video cleanup. No claim of race-free operation or real browser acceptance until verified.
- Keep Room ACL, old saved games, catalogue, quotas and legacy freeze intact. One active game/space in first release. Revisit multi-space expansion only after acceptance.
