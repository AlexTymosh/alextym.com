# DOM02 checkpoint 3 — browser surface acceptance candidate

Base PR #365 `4b0895cf920c8d04a669dfaf1a9e3c31bb974fcd` (CI success). Production pilot remains OFF. This checkpoint is a candidate; no production publication, new service, direct Firestore access, or additional socket/polling. No Friends page changes.

## Corrections

- Make the 70–160% zoom range real: below 100% expand the SVG viewBox; above 100% use a positively anchored scroll surface. Reject releases outside the visible clipped board. Keep all coordinate transforms local. The default geometry now prefers a wide, compact bounding rectangle for unhinted bends, without changing the logical tree. Explicit user hints and strict subtree rotations retain priority. No changes to server scoring or placement rules.
- Bound grid tracks, avatar hitboxes and notebook sizing; use a compact front row in short mobile landscape, including when the perimeter setting is selected. Preserve mounted video elements across local settings. Text ellipsis protects the score column from long participant names. Keyboard focus remains visible. Add deterministic DOM attributes for tile identity and seat identity.
- Guard the command dispatcher against workspace recovery even if another freshness flag remains true. Generalize fatal activity denial and reconnect status in MeetingPanel (existing ActivityReentry remains in charge). Add a bounded 15-second explicit notebook request, abort on unmount, correct empty-page counter, and hide multiple-double UI when the rules limit is one.

## Executed isolated validation

The real production DominoSurface TSX, geometry, pointer/sound modules, CSS and exact production ReliableCommandDispatcher were compiled and mounted in Chromium with React 19.1.1 available in the isolated environment. Mock authorized projections, media tile and roomRequest were used. No actual backend, Firebase, BFF, real AV provider, or live credentials. The installed project declares React 19.3; rerun with its own packages using the supplied script.

- 120 layout combinations: 6 viewport sizes (1366x768, 1920x1080, 2560x1440, 2520x1080, 844x390, 390x844) x 2–6 players x both seating and field modes. Assertions: no horizontal document overflow, all expected avatars, no table/board-avatar overlap, video element identity, no transport calls, correct modes.
- 13 interaction groups: working zoom; outside-board release; loss of authorization during drag; real mouse opening move; keyboard opening move; manual stock selection; explicit archived notebook paging and compensation; spectator hand/notebook isolation; retired players; Chromium touch cancellation and touch placement; keyboard local subtree rotation; sound toggle and fish/result rendering. Tests exercise actual React and dispatcher with mocked receipts. They do not establish that actual media streams remain connected or that a remote backend accepted a move.
- 11 existing pure geometry/interaction groups passed against the compact layout, including all real-domain fixture prefixes, full 28-tile chain, and 5,225 strict branch candidates (2,485 changed direction). No geometry invariant violations. No actual browser FPS benchmark or perceptual audio quality assertion.

## Run on the complete checkout

```
node --test portfolio/sameplace/tests/domino-geometry.test.mjs portfolio/sameplace/tests/domino-interaction.test.mjs
node portfolio/sameplace/tests/domino-surface-browser-check.mjs
task ci
```

The browser script uses host React/ReactDOM/TypeScript/Playwright, blocks all external network requests and uses an in-memory fixture; no production credentials or new dependencies. If Chromium is missing, run the existing `npm run e2e:install` in `frontend`. Optional `SAMEPLACE_DOMINO_BROWSER_REPORT_DIR` outside the repository writes JSON and one screenshot. The browser script is explicit/opt-in rather than requiring Chromium installation in every standard CI.

## Required remaining acceptance

- Run the script on the full checkout and full CI including existing Preferans/freeze tests. Confirm the shared MeetingPanel changes with actual room transitions; this isolated test only mounts DominoSurface, not MeetingPanel/ActivitySpaces/RulesEditor. It does not prove authorization, invitations, setup/ready, seat changes, reconnect, or rematch end-to-end.
- Visual approval against the agreed reference is still required. Kitchen/table are stylized and the local CSS animation/synthetic sound are not a photorealistic box sequence. Verify real video and interaction hitboxes in a real room, including zoomed UI, long matches, two tabs, mobile devices, no accidental media reconnect, team seating and rules confirmation/template import. Explicitly test return to lounge and re-entry, a denied activity and pause/resume after elimination, with backend and authorized packets.
- In DOM03 extend existing multi-browser harness and emulator, measure real Firestore billed operations, reconnect/replay and privacy, latency/FPS, Grafana and soak. Do not switch on the production pilot or mark release accepted before evidence and approval. If visual or real-room acceptance reveals defects, fix them on PR #365 before merging the complete DOM02 stage.
