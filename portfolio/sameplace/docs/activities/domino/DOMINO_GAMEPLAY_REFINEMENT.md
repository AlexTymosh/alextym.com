# Domino gameplay refinement

## Presentation and interaction

The default hand order is descending by the larger pip value, then descending by the smaller value, with the larger value at the bottom. Manual reordering and raising a tile are local presentation operations. New tiles append to a manually arranged hand; automatic sorting remains available. Only server-authorized placements are marked playable. The local multiple-double draft is not published before the existing atomic placement command succeeds. A first/root double cannot be closed; all doubles in one command share a closed flag and occupy distinct pre-existing ends. A closure effect is local to each client and based on newly committed closed tiles. Motion preferences are respected. The background asset is the supplied kitchen image, converted to WebP without cropping.

## Clock contract

`PlayerAvatarMedia` and `ThinkingClock` are reusable presentation components in the activities UI. Video availability is determined from the media stream and camera flag, with a profile photo fallback. The display clock does not issue commands or writes. The existing Activity Host owns authoritative deadlines and uses its revision fence to prevent replay of a penalty. No separate polling job or storage service is introduced.

For new Domino matches the default rules enable an opponent-initiated counter in first-loser and elimination modes. First-winner mode never exposes the action. Each authoritative expiration posts ten points to the target's scoring unit and schedules a new 180-second budget. No penalty is incurred merely by elapsed display time. The active turn continues, and the scoring target is evaluated at normal round settlement. Draws that leave the same decision active preserve its budget. Votes and lifecycle pauses freeze the penalty budget. On process restart, the last persisted remaining budget is used conservatively, rather than charging downtime. The elapsed informational clock is not an active-time ledger and may include time spent disconnected. Initiator or organizer can cancel the counter.

The optional `domino_clock` wrapper is validated separately from the frozen domain snapshot; old wrappers remain readable. Old rules without `counter_enabled` retain their exact rule snapshot/digest and do not acquire penalties. The rules editor exposes the policy explicitly for new matches. This is forward-read compatibility, not compatibility of the old binary with newly written clock-enabled states: do not roll back to an older decoder while new matches must be resumed. The new domain penalty kind remains in the existing append-only score journal and can be offset by an authorized manual correction. The clock stops at the defensive score or journal limit rather than consuming the reserve needed to complete the round.

## Acceptance

Run the standard CI, the Domino browser fixture and a live three-player test. In the live test confirm manual reorder, double prompts, synchronized closed-double impact, two consecutive penalty periods, cancellation, pause/resume, and delayed round settlement when a penalty reaches the target. Check that Preferans still starts and its existing counter works. No hosted deployment was performed as part of this package.
