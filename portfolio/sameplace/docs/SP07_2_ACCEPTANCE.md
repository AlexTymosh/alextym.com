# SP07.2 acceptance and operations

Base: PR #334 / eae21570e2dd69a51a5315b477d48df4b87eb3f8. Production inspection on 2026-12-01: Vercel alias production domain resolved to SP07 8479b68; primary Render live at SP07.1. Logs show POST activity/status 200 and POST activity/lobby 422. The development lab service is separately pinned at SP05 and must not be deployed accidentally. No deployment or provider settings modified by this package.

## Deployment gate

Run locked CI. Confirm GitHub main, Vercel production alias and the configured primary backend serve the same merged commit. In Vercel, check the Git integration, deployment checks, ignored build step and production alias; deploy the exact approved main revision, not a redeploy of the old source. Verify primary Render live revision. Do not modify existing realtime/identity gates or enable billing. No changes to the separate lab service. Use an admitted private room at https://alextym.com/portfolio/sameplace/rooms.

## Acceptance

- Open activities with missing realtime, member without organizer role, excluded or disabled game, active session, outstanding invitation and insufficient players. Show specific reasons; do not relax server checks. Error responses with validation arrays are normalized; request ID is forwarded only if safe. Log exception class only, never raw state.
- With three distinct admitted players and one observer, choose Preferans, invite, accept, select roster, confirm readiness, start, pause and resume. Observer sees no private cards. Media continues through game transitions.
- Locations: icon-only enter/favourite/edit in a row; editor opens outside meeting, server permissions unchanged. Show only existing privacy-filtered names. An empty visible roster does not prove an empty room.
- Notebook: approximately 15 percent taller, photo protrudes above paper, clip and right-side tabs. Test long names, horizontal narrow viewport, reduced motion, keyboard focus and scrolling.
- Games: read the existing catalogue, show registered modules and planned game placeholders; no direct start. No additional remote image assets.
- Calendar: current and following month, previous available by navigation; centered larger arrows; check December/January and leap February.
- Both chat composers at bottom, history scrolls independently. Enter submits, Shift+Enter inserts newline; IME composition must not submit. Keyboard-focusable hidden submit is retained for accessibility. Assistant names require consent; private memory scoped to authenticated UID, meeting and room. Two clients must not receive each other's answers; confirm no group chat broadcast and provider context stays minimal.
- Camera: local MediaPipe foreground confidence mask, soft edges, no external processing. Test blur and replacement on actual face, hair, different lighting and no person, both local and remote video. Invalid mask/engine failure must stop processed video rather than send raw video. Visual quality and mobile support not established by synthetic mask tests.

## Remaining gates

Full repository CI, browser and real camera verification, Firestore Emulator, hosted three-player/observer session and actual deployment parity. Existing SP07 scoring/ranking/long-session gates are not waived. No public access or paid resources authorized.
