# SP-MUSIC D05B — acceptance gate for PR #407

Base: `5524210e40867e9f1c21dba41afa90d5a2da9f7c`. D05A pushed; CI run 49030225129 project guard passed, final CI must be checked. No production deployment or M06 worktree changes.

## Automated acceptance

Run the existing repository boundaries and foundation, locked Ruff, frontend lint/typecheck, music Node contract tests, React library/drawer/controls, native file-handle browser test and design-browser baseline against main `7a219e7d794d3820742436d25dacbbc3eda3dd0c`. The design-browser comparison is a synthetic CSS/geometry comparison, not actual room or game screenshots.

New opt-in `--visual-continuity` on `tests/multiplayer/shared-music-acceptance.mjs` uses the existing three-client loopback ASGI/real WebRTC harness; normal and six-client/soak paths retain their old test adapter behavior. The visual adapter requests authoritative upcoming metadata, supplies the sibling continuity proof to the production controller, and opts into additive publication only when the snapshot capability is present. It never substitutes a new controller. The test appends a native OPFS WAV through actual LibraryFiles, while the second cassette track is playing after the existing recovery scenario. The test samples sender graph and receiver stream/track identity and decoded stereo at target 250 ms intervals, checks RTP byte growth, new generation with preserved epoch/position, authoritative preview, then seeks near the known end and waits for natural automatic advance to the appended track. Existing withdrawal and stale membership cases still run. No external radio stream is fetched. Record report commit, dirty flag, mode, status and scenario evidence. A passing sampled test cannot prove absence of shorter audible glitches. No long soak is launched by this flag. The test harness is not the production React component or native Windows drag gesture.

## Owner visual and functional acceptance (actual room, not the fixture)

Use an explicitly authorized isolated test environment with two consenting test accounts and exact frontend/backend build revisions. Do not deploy or enable flags as part of this gate. Do not use private media in evidence. For each check record PASS / FAIL / BLOCKED and capture synthetic screenshots when useful.

| ID | Scenario | Expected |
| --- | --- | --- |
| V01 | Open music in a normal room at desktop 380/640 px and mobile 320/390 px | No horizontal clipping; readable current song, transport, sources, upcoming and drop target; opening/closing drawer does not restart sound |
| V02 | Light/dark/system, keyboard focus, open settings, click outside and Escape | Readable text, labeled icons, correct focus; no inadvertent media restart |
| V03 | Modern, Vesna and Vega skins | Correct layout; transport/volume work; skin switch preserves song; no fabricated signal; owner art approval still required |
| V04 | Library and settings | Compact list, relink and trash icons, extra actions, grouped cassette/missing-file/consent settings; no explicit one-session buttons |
| V05 | Windows Explorer drop several files during own cassette playback | New entries appear in both clients; same song and playback position, audible continuity; next order correct; test focus leaving and returning to browser |
| V06 | File picker and folder; reload supported browser; deny permission; relink | Persistent handles when supported, explicit fallback/relink when not; original files not deleted; no silent consent grant |
| V07 | Second participant listens, local mute/volume and AV | Local volume independent; voice and video continue; scope moves and consent withdrawal stop old music; moderation still means control only, not audience exclusion |
| V08 | Domino and Preferans with closed/open panel | Protected game geometry, colors, avatars and existing controls unchanged; compare against main in actual room |
| V09 | Approved live stations in actual browser | Correct source availability, selection and audible playback on both clients; no synthetic tone counted as live radio |

## Radio provisioning

`backend/src/sameplace/decor/sources.py` requires an HTTPS URL with no credentials, query or fragment plus explicit operator-reviewed rights flag `true` for each station. Required pairs: `SAMEPLACE_RADIO_DISCO_URL` / `SAMEPLACE_RADIO_DISCO_RIGHTS_VERIFIED`, `SAMEPLACE_RADIO_ROCK_URL` / `SAMEPLACE_RADIO_ROCK_RIGHTS_VERIFIED`, `SAMEPLACE_RADIO_RETRO_URL` / `SAMEPLACE_RADIO_RETRO_RIGHTS_VERIFIED`. Read-only Render audit on 2026-12-12 found none of these six names among service-local variables on `alextym-backend` or `portfolio-lab-dev`. The API excludes linked environment groups and does not show values. Inspect groups/dashboard before concluding settings are absent. Do not set rights flags without verified rights and operator authorization. Do not deploy, modify billing, add proxy or enable a random stream. If not approved, keep disabled and report V09 BLOCKED; do not claim real-radio acceptance. Test tones are not radio.

## Release gate

D04 continuous real audio and D05 actual visual acceptance remain unverified until evidence is attached. D06 selective listeners is outside this PR. M06 long soak remains a separate branch. Do not mark the PR ready or merge while there is an unresolved failed gate, unapproved scope, or radio acceptance blocker without an explicit Owner decision to defer radio. Keep test reports outside Git.
