# OLI04.2C — browser presentation and local media acceptance

Baseline: PR #369, `e189a64919087bbb147c71647d5d977f801aeb8d`.
Status: harness candidate; browser measurements pending. OLI04.2B campaign passed
(10,000 deterministic simulations, no reported engine errors, 1,385 capped
classic matches). Issue #380 remains open. No production SDK or engine change.

## Scope and isolation

`tests/browser/oligarch/run.mjs` copies the production SamePlace frontend source
into a disposable local Next application, reuses the existing locked host npm
installation and builds the actual React components and CSS in production mode.
No test route is added to the actual website. No credentials, `.env`, public
assets, backend, Firebase or paid service are copied or used. Chromium uses fake
camera/microphone devices and a local in-memory relay; no STUN/TURN servers.
Browser requests are restricted to the loopback fixture origin; application API
requests are blocked. No activity command is offered by the synthetic fixture.
The city board originates from the existing immutable Zaporizhzhia fixture;
player rosters and consecutive presentation snapshots are synthetic, not a
substitute for authoritative domain or host acceptance. Real media tracks and
RTC peer connections are created by the production MeshProvider. The audio sink
is the production RemoteAudio; Chromium output is muted for testing, not an
assessment of audible speech quality.

## Run from the repository root

Prerequisites: existing frontend dependencies from `npm ci`, Chromium from
`npm run e2e:install` in frontend, supported Node, clean production typecheck.
The disposable Next build skips its standalone type checking because it is not
the complete host app; the normal repository typecheck is required separately.

```powershell
node --test portfolio/sameplace/tests/browser/oligarch/policy.test.mjs
node --check portfolio/sameplace/tests/browser/oligarch/run.mjs
node portfolio/sameplace/tests/browser/oligarch/run.mjs --players 2 --seconds 20
node portfolio/sameplace/tests/browser/oligarch/run.mjs --players 6 --seconds 30 --soak-seconds 300
```

Optional `--headed` permits manual inspection; keep the measured foreground
page visible and avoid switching tabs during frame sampling. Default is headless.
Reports: `.tmp/sameplace-multiplayer/oligarch-browser-*.json`. The runner writes
completed stages and partial diagnostics even if a functional assertion fails.
Run two clients first. Do not start the six-client run if the first fails.

## Checks

- 40 board cells, correct avatar count, no horizontal document overflow at
  1920x1080, 1280x720 and 390x844; board-local scrolling is intentional.
  Top/isometric, 100/150% zoom and actual cell selection.
- Foreground rAF sampling: without AV, with AV in top mode, with AV in isometric
  mode, optional extended isometric AV soak. Dice animation must run; each
  controlled movement adds/removes exactly one transient marker and no marker
  remains. No game rules are simulated by the browser fixture.
- All 2/6 browser contexts establish the real local mesh: 1/15 peer pairs,
  both directions, live audio/video tracks, visible decoded video, active audio
  playback. Foreground video frame counters and audio playback time must advance
  during animations. Camera/microphone capture is virtual; no physical devices.
- Stale view removes the game video tiles; fresh view restores them. This checks
  presentation fencing, not room-access revocation or network reentry.
- Disposal ends local/remote tracks and removes audio/video elements.
- Frame counts, p50/p95/p99/max frame interval, long tasks, dropped video frames,
  media stats, post-GC JS heap and DOM/listener counts (CDP when supported).
  Raw memory snapshots are diagnostics, not total Chromium/GPU process memory.
- All contexts share one computer; only one foreground renderer's frame timing
  is measured. Headless rAF is not physical monitor refresh. Compare like-for-like
  hardware and report the mode. Advisory targets: near 60 fps (>=59), practical
  >=50 fps and p95 frame interval <=25 ms. A functional `passed: true` does not
  imply these targets passed; inspect `performanceTargets` separately. These
  are proposed test thresholds, not an approved service-level commitment.

## Remaining gates

- Actual browser execution, full repository CI and typecheck on Owner machine.
- Full SamePlace route with authoritative game commands plus actual media,
  internet/TURN, physical cameras and microphone/audio, six separate users,
  30-minute express and long (1h then 5h) session acceptance in isolated pilot.
- Production provider metrics, browser process/GPU memory and visual approval.
- Issue #380 and other shared SDK residual risks remain tracked separately.
- No publication, merge or change to room availability as part of this patch.

## Diagnostic revision 2

Initial local runs at `74c1c25614ccd1769db595f0316d52230e745084`:
2-client build/layout/mesh passed, top AV measurement 59.28 UI FPS, 15 TX/RX
FPS, zero reported RTP loss, but total/dropped playback counters advanced equally.
Six-client run stopped in isolated Next build; original failure output was not
captured. Neither is full acceptance. The viewport may have been scrolled by
layout-control clicks; this hypothesis is not yet confirmed.

The runner now returns to the top and requires each foreground video to be
visible. It collects per-element requestVideoFrameCallback counts and advancing
media time, checks identity/visibility throughout the sample, and retains the
original playback quality deltas and flags disagreements. No presentation
acceptance is granted on decoder or network stats alone. Low callback frequency
and long gaps remain diagnostics; no proof of uninterrupted visual quality.
Next build output is streamed and preserved in a matching `.build.log`, with a
bounded tail in the JSON report. Send that log if the build fails again.
No production code change. Repeat two clients first, then six only on success.

## Diagnostic revision 3 — FPS isolation

Both revision-2 functional runs passed (9/9 and 10/10 stages). At
74c1c25614ccd1769db595f0316d52230e745084 (dirty local checkout),
headless rAF was 59.94/59.59 FPS without AV and 30.27/28.91 FPS with AV
for 2/6 clients. Isometric AV was 30.61/29.21 FPS; the six-client 300s
soak was 29.37 FPS, p95 33.4 ms. All six videos advanced; 180/180
travel markers were removed; sampled DOM/listener counts were stable,
JS heap increased 86,508 bytes during soak. All 72 observed media
tracks ended on disposal. The FPS targets did not pass with AV.

The optional `--fps-diagnostics` flag adds idle controls without AV,
with AV and without the video-frame observer, with the observer, and
with the board stage temporarily hidden (restored after measurement).
An extra animated AV window omits the observer to isolate measurement
overhead. The original functional stages and presentation gate still
run unchanged; unobserved windows are diagnostic only. Compare the
same command headless and `--headed`, on the same computer with the
window foreground. No production code or capture policy is changed.
A 30 Hz headless cadence is a hypothesis, not an established cause.
Do not infer real six-device network performance from this test.

## Local acceptance results — 2026-12-08

- Revision 2: 19/19 functional stages passed.
- Revision 3: 28/28 functional stages passed.
- Six-client 300-second AV soak passed.
- All 72 observed media tracks ended on disposal.
- Without AV: 59.72–59.97 FPS in revision 3.
- With AV: 29.89–30.99 FPS.
- Hiding the board and disabling the video observer
  did not restore 60 FPS.
- Headed and headless runs showed similar results.
- Functional acceptance passed.
- AV performance targets remain unmet.
- Investigate shared AV/browser rendering cadence separately.
- Real six-device pilot and full performance acceptance remain pending.
