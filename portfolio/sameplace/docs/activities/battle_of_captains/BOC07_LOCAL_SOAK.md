# BOC07 — local repeated-round acceptance

Reviewed feature: `892fa9c1dc189059ea925a0ffa98ecc6e24449e2`, tree
`e3d06ac3faa8838ef95acff7d4a077cec2acd5fe`. Includes ROOM01G (PR #394).
GitHub application CI succeeded (run 48340176482).

## BOC06 evidence at that tree

Both component acceptance reports passed (10/10 headless stages, 19/19 headed
stages). On the GTX 1650, six/eight co-located media clients and one foreground
board delivered 29.81–30.33 rAF intervals/s with visible video and 59.60–59.75
with video hidden. Eight-client software rendering delivered 2.74–3.25 FPS
with dynamic territory, 10.92 with stable territory. The headed stable-terrain
control was 29.91/30.37 FPS with panel video, approximately the same as dynamic
territory. All headed measured windows had no frame intervals above 50 ms.
The idle control without board or visible avatar video was about 60 FPS.
These are foreground rAF observations, not presentation timing or hardware
capacity certification. Visible video differs from the idle and hidden controls;
the evidence does not distinguish video compositor scheduling from GPU saturation.
Synthetic feed: approximately 10 Hz, not the server's measured cadence.
No production renderer or common media changes are justified solely by this
measurement. The 60 FPS desktop goal remains open with visible AV; compare on
separate physical devices before choosing a graphics/AV optimisation.

Earlier 30s local ASGI samples with compact full ownership projections reduced
mean completed snapshot size by approximately 82% (six humans) and 83% (eight)
relative to array encoding, with no dropped scheduler ticks. Those samples
preceded the latest SDK integration. Repeat the measured ASGI test on the same
tree as the repeated-round browser test; don't extrapolate to Render or billing.

## Local evidence

Opt-in `CAPTAINS_SOAK_ROUNDS` (1–20) and `CAPTAINS_SOAK_SECONDS` (10–90) use the
existing disposable component fixture, real React/PixiJS and actual loopback
WebRTC with virtual devices. Default CI behavior is unchanged. Each cycle
starts a fresh synthetic activity epoch, alternates the four video layouts,
feeds compact full frames at nominal 10 Hz, samples foreground rAF/RTP and
requires the hardware renderer, validates same media track identities and
radio source on every client, then unmounts the board and shows the synthetic
result. Requires no lingering board, Pixi surface or avatar video DOM and
retained voice sinks. Restores the full roster and runs the existing camera,
steering, pause, observer, scope/revocation, result/tutorial and final resource
cleanup checks. Partial cycle evidence is saved before any failure.

This is NOT an actual completed 120-second engine match. It does not certify
absence of GPU/process memory leaks; optional JS heap samples are diagnostic.
Other client game surfaces are unmounted during the measurement, but their
camera/mic/peer connections remain active. Do not hide/minimize the foreground
browser. Synthetic feed <8 Hz or invalid measurements fail the test. FPS <27
or p95 >50 ms are investigation flags rather than release approval; the
60/30 FPS goals have not changed. No claim of WAN, TURN, provider, full
MeetingPanel, actual network loss, or 4–5h physical-device acceptance.

## Release gates still open

- Review the exact final PR diff and keep shared SDK recovery/ACL contracts.
- Matched full room app and legitimate identities: real starts, completion,
  replay/rematch, explicit departure, temporary network loss, unauthorized
  access, pause/organizer transfer, chat, radio and AV; compare actual metrics.
- Confirm Render CPU/RAM and Firestore quotas, Grafana scrape and bounded
  realtime metrics; no public or general activation to gather evidence.
- Artistic sign-off and 6-person 4–5h session, plus separate 8-person/observer
  session on real devices, using agreed isolated/closed pilot conditions.
- Keep module disabled and retain PR #370 until Owner approves merge/rollout.
  No automatic main merge or release in this package. If a matched isolated
  full-room environment cannot be used, document that blocker explicitly;
  do not treat local component/ASGI evidence as a replacement.
