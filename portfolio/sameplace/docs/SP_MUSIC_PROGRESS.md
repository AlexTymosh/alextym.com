# SP-MUSIC — progress and resume ledger

Updated: 2026-12-10. Branch: `feat/sameplace-sp-music`. Draft PR: not yet created. Current checkpoint: M00 (documentation package prepared, not installed or committed). Main audited: `6857ec4fecb3d77fb2604eb266da28cbdac182af`. Runtime baseline: location radio / two-transceiver mesh; see [architecture](SP_MUSIC_ARCHITECTURE.md). Product decisions: [requirements](SP_MUSIC_REQUIREMENTS.ru.md). Delivery gates: [plan](SP_MUSIC_PLAN.md).

## Checkpoint status

| ID | Status | Evidence / next gate |
|---|---|---|
| M00 | Prepared, unverified in Owner checkout | Apply docs patch, run local checks, commit/push, create draft, verify CI |
| M01 | Not started | Contract and media spike after M00 CI |
| M02 | Not started | Media SDK extension |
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
