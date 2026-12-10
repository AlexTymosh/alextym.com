# SP-MUSIC — progress and resume ledger

Updated: 2026-12-10. Branch: `feat/sameplace-sp-music`. Draft PR: #403 (open). Current checkpoint: M02A server negotiation candidate; M00 and M01 verified (Owner-reported local gate and remote CI). Main audited: `6857ec4fecb3d77fb2604eb266da28cbdac182af`. Runtime baseline: location radio / two-transceiver mesh; see [architecture](SP_MUSIC_ARCHITECTURE.md). Product decisions: [requirements](SP_MUSIC_REQUIREMENTS.ru.md). Delivery gates: [plan](SP_MUSIC_PLAN.md).

## Checkpoint status

| ID | Status | Evidence / next gate |
|---|---|---|
| M00 | Verified | PR #403 `1895773`; CI run 48541482653 completed successfully |
| M01 | Verified | Owner reports M01-R02 all local checks passed; PR #403 `b1a6395`, CI 48551531583 successful |
| M02 | M02A prepared; not yet verified | Server layout negotiation; M02B frontend; M02C real MeshProvider/ASGI RTP acceptance |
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
