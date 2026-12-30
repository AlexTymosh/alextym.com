# SP-MUSIC M02C — actual ASGI and browser RTP acceptance

Candidate against PR #403 `cd188db3c601a29473e11ac8c04a760471d5e280`, main `6fee3be4cc35edb2e4b6923177fb9ffd10d808ce`. Owner reports B2 commands passed; CI 48565903451 frontend pending at preparation. Do not install until B2 CI is green. B1 R02 CI 48564524523 completed successfully. No production runtime, flags, routes, deployment, billing, game or template changes in C.

## Run both gates (from backend in the feature worktree)

```sh
uv run --locked --extra dev node ../portfolio/sameplace/tests/multiplayer/rtp-acceptance.mjs
uv run --locked --extra dev node ../portfolio/sameplace/tests/multiplayer/rtp-acceptance.mjs --music
```

Install host frontend dependencies and Playwright Chromium if missing. Existing test server starts on loopback with a nonce, filtered environment, synthetic identities and fresh temporary store, actual ASGI HTTP/WS routes and actual compiled MeshProvider. The flag is set only in the test subprocess, explicitly false for baseline and true for music; no external ICE services. Chromium virtual mic/camera used only after music-only checks. `--music` permits test-only autoplay and mutes physical output. No credentials or real files used. The original seven scenarios remain; music mode adds two scenarios and augments evidence inside existing scenarios. Reports in `.tmp/sameplace-rtp/` have distinct modes, seven baseline and nine mixed music scenario entries. Do not commit reports.

## Required evidence

- Flag off: all pairs are layout 1, no music scope/output, all original bidirectional AV, gossip/child-room/second-tab scenarios pass.
- Flag on: three version-aware clients and one current client using the real legacy join path (test adapter suppresses capability discovery only). Real server negotiates two or three m-lines; verify exact role count/order and unique actual MIDs. No captured local tracks before music-only test. Sender uses the real SDK grant and owned clone. Selected listener decodes 440 Hz left/880 Hz right, both dominant levels > -65 dB, each cross-channel separation > 12 dB, real music RTP grows for two consecutive awaited samples. Verify music-only no getUserMedia calls; unselected client has its music track disabled; legacy has no third track. Test reverse publisher (answerer) as well.
- After normal AV capture: simultaneous voice and camera RTP (separate per-receiver stats, not aggregate audio which could count music), decoded stereo and selected output. Stop owned clone and detach sender; require stationary music RTP and tones below -65 dB in two consecutive intervals while voice and camera grow. Fresh grant resumes stereo and AV on the same peer connection. Reject prior grant, keep borrowed source live. Preserve existing AV capture tracks and unrelated pair continuity throughout the original location scenarios.
- Real gossip guest cutover closes old music receiver, clears selection and rejects stale scope. Organizer cutover ends cloned publisher and does not automatically send in the new location. A-B-A rejects stale scope/grant and requires explicit fresh selection to restore actual stereo. Existing child room RTP and passive tab denial continue; passive tab has no music scope. Final publisher socket close revokes old sender and receiver and leaves remaining users' real AV active.
- Use existing M01 awaited evidence helper comparing stats identities/SSRC and fresh baselines after reattach. Local tone generator calibrated separately; active HTML audio element retained for remote analyzer, physical output muted in test only. Full diagnostic samples printed on timeout; JSON records bounded scenario evidence, not captured audio. Do not relax thresholds simply to obtain green; investigate measured failure. Use exact report paths printed by the runner; verify both reports `status: passed`, expected modes and scenario counts, and then remote CI at pushed head.

## Evidence at preparation and limits

Node syntax checks for both harness modules and 31 existing M01/B2 Node regressions pass in reconstructed-source environment. Actual Chromium local calibration passes: dominant -30.11/-30.34 dB, opposite-channel -150.73/-145.00 dB. That verifies source/analysis graph only. No complete checkout or unrestricted browser loopback in the package environment; real ASGI RTP execution and locked Ruff remain Owner gates. Existing server harness is reused unchanged. No synthetic pass represented as actual RTP. `--music` uses a legacy path of current SDK, not an archived older frontend build; selected playout uses a test-only HTML element, not the React sink. Actual UI mute/volume, audio device routing, production auth, external WAN/TURN, actual files, controller/fallback and six-user soak remain subsequent gates. No bitrate/fidelity/SLO guarantee.

M02 is complete only when both real RTP reports, hygiene, locked Ruff and remote CI pass. Then proceed to M03 local library and consent. Never enable hosted music layout until release acceptance and explicit Owner approval.
