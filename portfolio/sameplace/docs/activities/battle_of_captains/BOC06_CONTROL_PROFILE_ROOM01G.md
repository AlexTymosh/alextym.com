# BOC06 — controlled browser profiling and ROOM01G integration

Reviewed feature: `6ec724a68288036ee63bae713bc3dd412d23150c`.
Reviewed SDK merge: `adb338ecdf62db7efe9efa0f1dfc1c3b15bcf55a` (PR #394).

## Evidence and limits

The preceding 19-stage local browser acceptance passed at tree
`6702ad5ece2e40b2ea20ea6f46139e70768eea82`. Four 12-second windows per roster
reported only 0.42–0.75 rAF intervals/sec for six and 0.33–0.42 for eight.
All real loopback peers stayed connected and received RTP, no RTP loss was
reported in these windows. Passing the functional evidence check does not
mean the FPS target passed. The software renderer, co-located clients,
artificially frequent terrain invalidation, and rAF scheduling confound the
measurement. Do not make a production performance or capacity claim.

## Shared SDK integration

Merge the reviewed main revision into the feature branch, not the reverse.
Keep ROOM01G's authenticated private-conversation recovery, its explicit
leave suppression, source proof, ACL, and bounded lifetime. Preserve the
Captains RealtimeChannel and exact activity/connection departure context.
LocationNavigator retains both callbacks; MeetingPanel retains the private
return handler and the realtime channel callback, passes both departure
callbacks, and continues to pass the realtime channel/audio to the activity
workspace. Taskfile and social API must retain both branches' additions.
No new recovery route, storage, socket or media connection is introduced by
this integration. Full room regression and frontend contracts remain gates.

## Controlled measurements

With `CAPTAINS_BROWSER_PROFILE_SECONDS=12` and
`CAPTAINS_BROWSER_PROFILE_CONTROL=1`, keep the actual MeshProvider and RTP
connections in all tabs, unmount all game surfaces, and record foreground
rAF cadence with only the room's voice/radio elements. Mount only the
foreground board for the usual four windows. The other tabs continue
capturing and sending media, but do not receive the synthetic board feed
in this control. Then measure panel-only with frames 1 and 2 of the same
fixture; they have identical ownership and map revision but differing boat
positions. This separates repeated terrain invalidation from dynamic
vessels/net layers. Rematch resets the synthetic epoch between feeds. All
normal functional stages still run, and track identity across every tab
is checked after restoration. No ordinary CI pauses are added.

`CAPTAINS_BROWSER_GPU=hardware` selects headed Chromium with its default GPU
selection rather than forcing SwiftShader. It does not guarantee hardware
acceleration. Record the actual existing Pixi canvas WebGL renderer/vendor
when accessible. Do not minimize the browser or switch the foreground tab.
The default remains headless SwiftShader. Compare controlled software and
headed-default with the previous multi-board baseline. Other clients are
still co-located; the control is not a distributed test. JS heap is optional
and is not GPU/process memory; rAF cadence is not GPU presentation timing.
A valid measurement, even with low FPS, is not a performance certification.

Run the existing full functional acceptance for six and eight in the headed
control; compare the eight-client headless controlled run with its earlier
baseline. Assess actual FPS, long tasks, feed Hz, GPU identity and the
stable-terrain difference before changing production rendering. Targets
remain 60 FPS desktop / 30 FPS constrained devices, not a mandatory rate
for this synthetic software-rendered machine. Long-duration, distributed
real-device and visual acceptance remain pending. Keep the feature off;
no merge to main until the agreed final gate.
