# Platform Experience — final acceptance (PR #400)

Use the candidate branch and the actual merged design-system baseline, not production writes for convenience. Test with synthetic rooms and consenting test accounts; do not commit screenshots containing personal data. The following checklist records the release gate. An unchecked item is not an assertion that it passed.

| Gate | Expected result | Status |
| --- | --- | --- |
| Full local verification and GitHub Actions for final head | All mandatory jobs green; no conflicts; no protected-file changes | Pending |
| Owner admin | Search/filter activities, edit policy, save/reset plain-text descriptions; stale revision is rejected; licence actions still work | Pending |
| Non-owner and outsider | No admin controls for ordinary member; forbidden direct API mutation rejected; outsider cannot retrieve private room or cover metadata | Pending |
| Calendar | Month/week/agenda; local dates, create/answer/cancel, room links only for authorized active rooms | Pending |
| Room cards | Image, title, description and enter link navigate; favourite and menu do not navigate; keyboard focus and mobile layout work | Pending |
| Room Studio | Four steps, Back/Next, quick mode, validation, cancel; create exactly one room; manage existing room | Pending |
| Covers | Review generated contact sheet; capacity 2–6 gazebo and 2–10 memory wall select correct empty slots; no personal images or live data | Pending |
| Existing rooms | Existing default cover remains safe. Publish an edited test lounge normally; owner and member see the new procedural snapshot on refresh. Table/gossip edits do not replace lounge cover | Pending |
| Appearance | Four palettes and light/dark/system; reduced effects; settings survive sign-out/re-entry and a second device's normal account read | Pending |
| Domino and Preferans | Compare actual authenticated renderers against main with same viewport/zoom, stable game state and room palette; no changes to protected presentation | Pending |
| Catalogue performance | Compare 3/10/30 authorized test rooms at same device/browser/cold and warm cache; no extra recurring API/Firestore reads; record response bytes, initial JS gzip, LCP/CLS and input responsiveness | Pending |

## Data and rollback precautions

No bulk migration. Existing rooms may be republished by their authorized designers individually; no automatic maintenance writes. The old backend can drop the catalogue description map on policy mutation during rollback: freeze those admin writes or preserve the map before rollback. Deploy compatible frontend/backend before using the new description controls. Keep original game and room data untouched. Avoid production testing that alters live sessions.

## Performance evidence to record

For each room count and build, capture browser Network totals for identity, catalogue, social/me, invitations and calendar; verify no repeating requests after idle. Use the same throttling, test account, room distribution, and viewport. Record transferred bytes and Lighthouse/Performance measurements with a controlled local or preview build; browser fixture budgets do not establish production LCP/CLS. Compare the existing SH03 target of <=30 KiB additional initial gzip JavaScript. Capture relevant existing Firestore metrics for the same scenario; no new polling or mandatory paid infrastructure is approved.

## Known intentional limitations

Most other installed scenes are procedural SVG in this source tree. Covers show the actual trusted artwork and published procedural geometry, not invented photorealistic substitutes. Layered covers show configured capacity and neutral placeholders, not live occupancy or private local appearance. Missing original realistic imagery must be reviewed and provided separately. Do not consider that art request complete without Owner agreement. No legacy retirement or incomplete-game feature belongs in this PR.
