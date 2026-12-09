# ROOM01I — local real-transport acceptance harness

Base: `722d86eed176b9fc51d2a06d96682eea188a8714` (PR #395, green CI). Normative product specification: [Room & Activity Lifecycle v2.0](SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md). This is a test infrastructure checkpoint, not a release certification or production architecture change.

## What this adds

- `tests/multiplayer/rtp-acceptance.mjs` starts the existing loopback-only synthetic-store ASGI test server and four isolated browser contexts. It uses the repository's actual MeshProvider, scope fence, media parser, HTTP commands and WebSocket signaling. Virtual devices are Chromium test devices. No deployed URLs, Firebase credentials, STUN/TURN or provider costs.
- The harness checks actual receiver-side inbound audio and video RTP byte growth, not just advertised media peers. It tests private invitation without transition, individual guest and organizer entry, old link closure and ended remote tracks, continued unrelated lounge RTP, return and stale/replayed social commands, real child-room entry before game start, and refusal of a second publisher/passive-tab closure. Local track object identity and getUserMedia invocation counts are checked for ordinary moves. The existing single-page virtual-device smoke remains separate.
- The shared BrowserClient now supplies the source membership and TransitionProof to the current ActivityReentry contract, so the older six-client Preferans harness can exercise automatic recovery instead of accidentally cancelling it because the source is missing. Mesh wiring is opt-in; default signaling-only harness behavior is retained. The test adapter does not replace the production realtime or recovery shell.

## Running

From backend in the repository (with the frontend dependencies and Chromium installed):

```
uv run --extra dev node ../portfolio/sameplace/tests/multiplayer/rtp-acceptance.mjs
```

Use `--headed` to observe browser contexts if needed. The timestamped JSON report is stored in `.tmp/sameplace-rtp/`. The script uses a new loopback port and a temporary checkpoint, checks the server's nonce, records the Git revision and dirty flag, exits nonzero on a failed scenario, and cleans up the browser and server. Do not publish test credentials, SDP or device data. The existing six-client protocol simulator remains a separate opt-in command and uses its own report directory.

## Limits

RTP byte-growth samples and local peer teardown are evidence of receiving media and stopping the former local link. They do not measure the exact last transmitted source packet / first destination packet, or prove zero forbidden network packets after a cutover. Elapsed values are harness observation times, not production latency SLOs. This does not run the actual Next.js UI, remote browsers/devices, TURN, WAN or hosted authentication; nor does it exercise every recovery, revocation or race case. The full browser run has not been executed in the package environment; report results, not the presence of a harness, determine acceptance. R01–R14 remain subject to the full release gates. No production code, persistence, SDK wire schema, game logic or media protocol changes.
