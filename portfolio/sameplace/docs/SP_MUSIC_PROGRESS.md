# SP-MUSIC — progress and resume ledger

Updated: 2026-12-10. Branch: `feat/sameplace-sp-music`. Draft PR: #403 (open). Current checkpoint: M02B1 R02 CI repair candidate; M00, M01 and M02A verified (Owner-reported local gates and remote CI). Main audited: `6fee3be4cc35edb2e4b6923177fb9ffd10d808ce`. Runtime baseline: location radio / feature-gated track layout; see [architecture](SP_MUSIC_ARCHITECTURE.md). Product decisions: [requirements](SP_MUSIC_REQUIREMENTS.ru.md). Delivery gates: [plan](SP_MUSIC_PLAN.md).

## Checkpoint status

| ID | Status | Evidence / next gate |
|---|---|---|
| M00 | Verified | PR #403 `1895773`; CI run 48541482653 completed successfully |
| M01 | Verified | Owner reports M01-R02 all local checks passed; PR #403 `b1a6395`, CI 48551531583 successful |
| M02 | A verified; B1 R02 repair pending | B1 local gate reported passed; CI 48563110315 frontend failed at SP05 fixture; verify R02 before B2 and C |
| M03 | Not started | Local personal library |
| M04 | Not started | Shared controller |
| M05 | Not started | Photorealistic skins |
| M06 | Not started | Integration and production acceptance |
| M07 | Deferred | Second stage queue; not part of base gate |

## 2026-12-10 — M00 preparation

- Re-read remote main tree, root and SamePlace AGENTS, root and project handoff, Taskfile, CI, canonical requirements and lifecycle, Room SDK, location radio docs, existing RTP harness docs and relevant frontend/backend files at the pinned SHA. Confirmed existing radio, hard-coded registry, DJ control and two semantic-unsafe-by-kind audio/video transceivers; no new implementation.
- Owner decisions: automatic publication after one-time explicit consent, all attendees control by default with moderator restrictions, explicit leave fallback, transient recovery 30s, local playlists, delete confirmed missing links by default (configurable), browser-supported audio formats, two near-photographic skins with real controls; Mayak planned, queue second stage. Assets intentionally deferred.
- Package prepared with documentation only. Local checkout Ruff, repository guard, actual application, commit, PR and CI not run/created by assistant. No production changes, paid services or feature flags. Record actual check results and SHA from Owner output; no inferred pass.
- Open engineering decisions for M01: exact protocol version/mixed clients; authorized audio-only join; moderator restriction lifetime; catalogue budgets; approved fallback station; measured stereo support; actual permission recovery on target browsers; approved asset sourcing later. No music source URI or provider changes until verified.

## Resume procedure (mandatory human handoff, not CI gate)

1. Read this file, requirements, architecture, plan, current project AGENTS and SESSION_NOTES. Check the actual branch, worktree status and Git log; fetch origin/main and compare current diff; inspect draft PR checks for exact HEAD. Do not reset or recreate existing work.
2. If M00 not committed, complete M00 only. If any check failed, repair that checkpoint first. Once M00 CI is green, record SHA/PR/evidence and proceed to M01 only with Owner authorization.
3. Before every package, record baseline and previous evidence. Add a dated entry after each checkpoint; do not mark verified until evidence exists. Milestone summary in project SESSION_NOTES; preserve other branches' entries.
4. Keep this ledger as the durable recovery source. Use no private data, tokens, raw logs, real song names or personal file paths. Scratch and test reports stay outside tracked source. Do not turn this file into a CI/installer contract.

Entry template: date / checkpoint / base and applied commit / changed paths / local commands and outcomes / remote CI URL and exact SHA / actual browser or RTP evidence / open blockers and decisions / next checkpoint and stop condition.

## 2026-12-10 — M01 candidate

- PR #403 open/draft; M00 head `1895773835e9a0d67afce816be3d63a79faa509f`, main `6857ec4fecb3d77fb2604eb266da28cbdac182af`. [CI run 48541482653](https://github.com/AlexTymosh/alextym.com/actions/runs/48541482653): backend, project, RAG and Docker success; frontend running at last observation. Do not install/commit M01 until M00 CI is green. No remote changes by assistant.
- Added [M01 contract](SP_MUSIC_M01_CONTRACT.md), [ADR 0019](adr/0019-music-track-layout.md), isolated contract candidate/tests and opt-in two-browser stereo spike. No production code, API, UI, settings or billing changes. Provisional moderation lifetime, fallback ordering and catalogue budgets documented.
- Package environment: six Node tests pass; syntax checks pass. Python Playwright / system Chromium 144: synthetic loopback navigation blocked; blank-page equivalent SDP negotiation did not connect within 15s. Real RTP/stereo proof remains unverified. Node runner requires host Playwright and Chromium. Full checkout Ruff and CI not executed here.
- Next: verify M00 CI, apply candidate, run exact focused contract and browser commands plus locked Ruff and repo hygiene, record actual evidence. If browser proof fails, repair M01 before M02. M02 must extend existing ASGI RTP harness, preserve legacy AV and scope protocol 2, negotiate layout independently. Do not claim completion or enable production.

## 2026-12-10 — M01 R01 observation repair

- M00 CI run 48541482653 completed successfully at `1895773835e9a0d67afce816be3d63a79faa509f`. PR #403 remains the delivery branch.
- Owner applied/staged M01 (eight paths), Chromium test failed at line 48 (`Music must resume`). Do not infer that initial stereo was verified: original async waitForFunction predicate and separate sample were unreliable. No M01 commit is evidenced by the supplied output. The manual success banner did not establish test success.
- Repair: awaited Node-side polling returns the exact qualifying sample; compare inbound RTP per stats ID and SSRC, establish a fresh baseline after detach/reattach, require two successive growth-and-decoded-stereo intervals plus voice growth, and two quiet music intervals with ongoing voice. Bounded timeout prints diagnostics. No production changes or weakened stereo thresholds. Stats resets are possible, not proven to have caused this failure.
- Added five focused observation regressions (11 total contract/observation tests). Isolated Node tests and syntax checks passed in package environment; real Chromium repeat and locked Ruff/full checkout checks remain pending. Apply R01 on staged M01 without resetting user work; rerun all focused gates, record actual output and CI before starting M02.

## 2026-12-10 — M01 R02 audio observation repair

- Owner R01 output: 11/11 Node tests passed. Initial stereo gate failed; consecutive inbound voice bytes 60524 -> 62630, music bytes 180026 -> 186292, same respective stats identities. All five tone measurements serialized as null. RTP transport is evidenced, decoded sound and stereo are not. JSON converts nonfinite FFT values to null; this is compatible with silent analyzer inputs, not proof of a missing RTP stream.
- Hypothesis: Chromium remote audio requires an active HTML media element in addition to MediaStreamAudioSourceNode (https://issues.chromium.org/issues/40094084). Attach and play a retained low-volume element per remote audio role, suppress physical playback with the test-only browser mute flag, keep separate analysis graph, and clean up both. Add context, playout, track state and inbound audio-energy diagnostics. Normalize only negative infinity to a silence floor (-160 dB); finite dominant signal thresholds and stereo separation are unchanged. A local synthetic source calibration now fails early if the generator or analysis graph is silent. No new production contract or runtime code.
- Package environment: 13/13 isolated Node tests passed. Actual Chromium 144 local source/analyzer calibration passed (voice -30.57 dB, left 440 Hz -30.11 dB, right 880 Hz -30.34 dB, opposite channels below -145 dB). Full remote probe unavailable here: isolated browser navigation/ICE restricted, no candidates in about:blank run. No end-to-end pass claim. Owner must repeat the exact browser gate, hygiene, locked Ruff and CI before M02. If failure persists, inspect audio energy, context and output diagnostics rather than relaxing the decoded-tone requirements.

## 2026-12-10 — M02A server layout negotiation candidate

- Owner reports `SP-MUSIC M01-R02: ALL LOCAL CHECKS PASSED`, pushed. GitHub PR #403 remains open/draft at `b1a6395ea2afc4e4bb3b3d713c760b0437c2ec8d`; [CI 48551531583](https://github.com/AlexTymosh/alextym.com/actions/runs/48551531583) completed successfully (all five jobs). M01 gate fulfilled by Owner report and CI; raw individual RTP samples not supplied. No hosted media certification. Main remains `6857ec4fecb3d77fb2604eb266da28cbdac182af`.
- Split M02 into M02A server negotiation, M02B frontend and M02C actual production MeshProvider + ASGI RTP acceptance; same branch and draft PR. See [M02A contract](SP_MUSIC_M02A_NEGOTIATION.md). M02A adds an opt-in backend layout version and server-derived pair layouts, token rotation/queue fencing, SDP section shape guard. Scope protocol 2 remains; flag defaults off. No client opt-in, music transport UI, deployment, billing or flag activation. Legacy valid two-section signaling remains supported; existing empty test SDP remains accepted.
- Actual fetched signaling baseline reconstructed with matching Git blob. New isolated production MediaState/synthetic membership tests: 32 passed; Python syntax checks passed. Scope module shim in package environment only, never delivered; full Hub/ASGI, locked Ruff and full CI not run in this environment. Session notes change is context-only insertion against fetched top lines. Do not claim complete M02.
- Next: apply M02A after clean sync, run focused test suites, hygiene and mandatory locked Ruff, push to PR #403 and verify exact new HEAD CI. Repair any failures before M02B. M02B must negotiate only advertised support and route distinct media roles with no new camera/mic capture; M02C verifies real transport and legacy/mixed compatibility. Never activate hosted feature before acceptance and separate approval.

## 2026-12-10 — M02B1 client layout routing candidate

- Owner reports all M02A commands completed. PR #403 head `1de1c0001150f6605210b2c89310d334b8b9a7a6`; [CI 48558371901](https://github.com/AlexTymosh/alextym.com/actions/runs/48558371901) completed successfully. M02A gate fulfilled; no invented local test counts. Main `6fee3be4cc35edb2e4b6923177fb9ffd10d808ce` includes merged PR #402 legacy template retirement. GitHub compare main...head shows ahead 4, behind 0; no media file changes from #402. Keep retired templates retired and preserve active layered scenes, room data, games and migration results. Do not rerun migration. See [M02B1](SP_MUSIC_M02B1_ROUTING.md).
- Subdivide frontend M02B into B1 (safe client negotiation, role mapping and separate receive projection), B2 (music sender, stereo negotiation and explicitly authorized separate output). B1 production code has no music sender or sink; new music m-line is null outbound. No permission changes, new UI, paid infrastructure or feature enablement. Existing scope protocol 2 and pair authority preserved. Add focused Node tests to existing Taskfile frontend contract gate, including M01 regressions; no new workflow.
- Reconstructed exact Git blobs for mesh.ts, types.ts, scope-fence.ts, video-policy.ts, effects.ts and progress ledger; isolated TypeScript ES5 strict compilation and eleven Node tests against actual MeshProvider with synthetic WebRTC objects passed, along with thirteen M01 tests (24 total). Context-only patches for Taskfile and project session notes based on fetched lines. Full checkout, real browser WebRTC, locked Ruff and CI not run here. Do not infer real RTP or release acceptance from synthetic tests. No remote mutation.
- Next: apply B1 after clean sync, verify hygiene, Ruff, focused Node tests and CI; repair failure first. B2 must attach only explicitly authorized live music sender, scope/epoch fence, stereo SDP only on music m-line, receiver output gated by selected publisher and personal gain; avoid accidental music publication or cross-location playback. C extends existing ASGI RTP harness, checks mixed client fallback, real stereo, voice/video, A-B-A, multi-tab and rollback before M03. Do not enable production feature until later acceptance.

## 2026-12-10 — M02B1 R01 packaging correction

- Owner installation stopped at `git apply --check --index` because the Taskfile hunk used line 1 from a reconstructed fragment rather than actual line 454. No code was applied by that check. Re-read PR #403 head `1de1c0001150f6605210b2c89310d334b8b9a7a6` and confirmed the exact Taskfile context and position (blob `faaa62f197f390be5c4e129e3f2a0ab16f6f028a`). Corrected the hunk to an interior insertion, preserving all runtime and test changes. Reproduced failure and verified the correction using a baseline fixture with preceding/following lines and the original source baselines; full Owner checkout remains the authoritative apply gate. M02B1 remains unverified until local checks and CI succeed.

## 2026-12-10 — M02B1 R02 legacy test fixture repair

- Owner reports all M02B1-R01 commands completed and pushed. PR #403 head `b513fa3f94ea35672f8d4fde1f3819b3a770318d`, main `6fee3be4cc35edb2e4b6923177fb9ffd10d808ce`, mergeable. [CI 48563110315](https://github.com/AlexTymosh/alextym.com/actions/runs/48563110315): backend, project, RAG and Docker passed; [frontend job 149210474181](https://github.com/AlexTymosh/alextym.com/actions/runs/48563110315/job/149210474181) failed in `frontend:sameplace-contract`, test SP05 controller in `localization.test.mjs` (0 offers instead of 1). Subsequent frontend browser checks were skipped. No B1 verification claim.
- Root cause: legacy FakePeer generated `v=0` without media sections, did not persist localDescription or assign MIDs, and its receiver tracks lacked stop(). Production B1 now requires an actual two-section offer with unique MIDs and stops receiver tracks on teardown. Repair only the test double to model those semantics; retain original assertions and additionally verify exactly audio/video, negotiated MIDs, no music projection, and ended receiver tracks. No change to runtime validation or feature flag.
- Package environment: reproduced the exact 0 !== 1 failure using the extracted SP05 test and exact B1 production mesh/types Git blobs; repaired extracted SP05 test passes, 24 existing M01/B1 isolated regressions pass (25 tests total), strict TypeScript compilation passes. Localization fixture context and line positions fetched from GitHub; whole localization suite, full checkout Ruff and CI remain Owner gates. Do not infer browser RTP acceptance.
- Apply R02 after clean sync; run the whole localization suite, focused M01/B1 tests, repository hygiene and mandatory locked Ruff. Commit and push the repair in the same draft. M02B2 sender/output design remains a separate checkpoint after B1 CI is green; no B2 runtime changes in this package. Keep #402 cleanup and hosted feature disabled.
