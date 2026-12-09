# BOC04 checkpoint 6 - authorized cosmetic feedback and graphics dependency boundary

Base PR370: `f993c5360665f16fd2781ba75ca30ed045c221df` (CP5).
Main at review: `7b814c1634bbf8420e99f70ba038f8341d51b87d` (ROOM01B).
CP5 is published with all ten expected paths, including package and lockfile.
CI run 48209394203 reported a project check failure in check-foundation.mjs:
`Unreviewed dependency: .../battle-of-captains-ui/pixi-renderer.ts: pixi.js`.
The guard is doing its intended job. Add one reviewed exception for exactly
that adapter and the exact import `pixi.js`, and assert the exact 8.23.0 pin
in package.json, the lock root and the resolved lock entry. No wildcard,
extra import, change to other games, lockfile change or weakened publication
and Firestore rules. Run the actual foundation check after application.

## Presentation feedback

Derive cosmetic rings only from two validated running board snapshots of the
same epoch, seat, generation, board dimensions and roster size, with increasing
tick and gap at most six ticks. Positive area delta and kill counter increase
are indications of observed gain and cuts, not individual capture-event IDs,
causal attribution, exact collision location or predictions. Draw a gain/cut
pulse at the current confirmed boat position; a loss pulse at the prior
confirmed position on a death increment, except DNF; return pulse at the new
position on respawn. No change to ownership pixels, network or simulation.
Pulses fade over 650ms, bounded by one per seat and kind (maximum 32).
Both Canvas2D and PixiJS use the same ring primitives inside the board mask.
A steady gold ring indicates a server-authorized active boost and does not
animate or predict its duration. Reduced motion removes transient pulses, not
important static markers. Clear pulses on hidden document, pause, finished,
summary, invalid/stale snapshots, new authorization or large gaps. No retained
private state or animation callback after board teardown. No media changes.

## Verification and remaining gates

The installer validates exact published Git blobs for all edited and relevant
model/art source before writing, rejects unexpected overlap, and adds no npm
or Python runtime dependency. Local checks are isolated; the user's existing
actual browser replay must run on installed PixiJS before commit. Full CI is
required, including the repository foundation check. No full local task ci.

Not final art or a complete event protocol. Area delta cannot identify an exact
capture polygon; pulse placement is cosmetic. No new server event messages,
particles, sound, tutorial, graphical asset atlas, actual device FPS or live
AV acceptance claimed. Preserve ROOM01B, continue with single PR370. No
production activation or paid service.

Local evidence: original CP5 controller, Pixi adapter, board model, parser and
art were hash-matched before patching. Strict ES5 TypeScript compiled the
patched controller and effect model with a structural channel double. Four
Node cases passed using the actual parser/model; Chromium exercised the
patched controller with a synthetic optional surface and real Canvas2D ring
pixels (47 assertions, no page errors). The existing installed-Pixi replay
also gains a synthetic counter-delta scenario that requires feedback rings
without falling back to Canvas2D. That actual Pixi check, full foundation
check and CI are not executed in this isolated environment. CP5 backend CI
passed (3534 passed, 18 skipped, one warning); frontend still running at last
check. No claim of a fully green CP5 or CP6.
