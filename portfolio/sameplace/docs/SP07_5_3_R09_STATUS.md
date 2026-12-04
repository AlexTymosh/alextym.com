# SP07.5.3 r09 — Unified game interface

Base: `d82cdb2e8996599e92ebcab7130b9b9e9b745997` (PR #348 merged).

## Implementation

- A01–A06: a reusable TableStatus renders one reserved status band above the card drop target. A pure priority selector orders connection, error, counter, vote/review, transient notice and game status. The adapter uses the existing actorSeat projection, not local button/selection state. Remove the duplicate first-hand labels. Preserve seat speech bubbles, thinking rings, clock and contextual voting dialogs. Command errors expire after four seconds; illegal-card errors retain their existing 2.2-second expiry; undo outcomes retain their 3.5-second server-timestamp lifetime. The counter shown on top of the open notebook remains a contextual duplicate for usability.
- B01–B08: replace the dealer badge letter. HandActionBar unifies undo, private review, claims, additional trick offers, bidding and discard actions. The game adapter keeps native action authorization and payloads unchanged. Icon buttons use identical width and height; text buttons size to content. Non-wrapping groups and compact padding use horizontal overflow as the final narrow-screen fallback. Settlement, vote dialogs and notebook buttons remain in their respective contextual panels, not the hand bar. Discard slots still show the cards, but their action buttons move into the bar. No extra authorized card data is exposed.
- C01–C07: reusable UI components and pure presentation model with automated tests registered in localization.test.mjs. The installer verifies the pinned commit and all source blobs before writing. The autonomous CI runner is included.

## Exclusions

No GIF, video background, local background file persistence, IndexedDB, media change, new service, provider configuration, Firebase polling, game rule, scoring change or frozen legacy Preferans modification. No new passout allocation rule is introduced; extra-trick labels use existing authorized variants only.

## Acceptance matrix

| Scenario | Expected |
| --- | --- |
| Auction: local selection, keyboard navigation and group expansion | Current actor remains unchanged until a server-confirmed turn transition |
| Passout levels 6, 7, 8; regular contract; misere; open defense | Correct current actor and game context |
| Connection failure, illegal move, counter, voting, review | One highest-priority status; normal status returns after removal |
| Undo outcome received late or reconnect | No expired notification replay |
| Own discard review and other participants | Only authorized cards; non-owner sees the review status, not close controls |
| Browser widths 360/768/1280/1920, zoom 80/100/120/140% | Stable status band, square icons, equal button heights, single row, keyboard/scroll access to overflow |
| Bid group expansion, suit selection, declaration, discard | All existing authorized actions work; no altered payloads |
| Notebook and modal vote/score dialogs | Preserve contextual controls and timer |

Full repo lint, typecheck, CI, real browser geometry and live multiplayer acceptance remain required. Isolated tests are not a substitute for those gates.

## Checks executed during packaging

- Six model tests passed on the pinned original status and actor source blobs with the r09 model changes. The separate source-integration assertion is registered for the repository run, not executed against a full checkout here.
- The browser layout regression passed in isolated Chromium at 16 viewport/zoom combinations (360, 768, 1280 and 1920 pixels; 80, 100, 120 and 140 percent). This checks the shared CSS and the relevant legacy selector constraints, not actual multi-user room rendering.
- Strict ES5 type checking of the generic priority model passed. New component syntax and archive integrity were checked. All changed source blob IDs and replacement anchors were verified against the pinned main commit.
- The standalone CI runner also runs the isolated browser regression after installing Chromium. No new package dependencies are needed.
