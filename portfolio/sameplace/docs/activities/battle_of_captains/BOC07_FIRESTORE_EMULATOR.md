# BOC07 — Firestore Emulator acceptance

ROOM01H integrated at `0361e5922b08924e5e14f9c551e851a4eab1969b`, tested
browser tree `ce213fca3d2ba1660e8dc568f9a8fdd92985fe28`.
Report `report-2026-12-09T16-34-25-290Z.json` passed all 25 component stages
for 2, 6 and 8 participants. Previous 12 local repeated-round windows are
component evidence, not an actual multi-device session.

## Provider gate

Reuse the production-registry ASGI multiplayer scenario (6 humans + 2 bots,
8 humans, observer and two rounds). MemoryStore remains the default. For
explicit opt-in, seed an isolated randomly generated `demo-captains-*`
project using the production FirestoreStore and AnonymousCredentials, with
loopback emulator only. Read-only provider assertions bypass the runtime
adapter solely to check persisted records; no alternate runtime cache.
The existing scenario verifies actual start, acknowledged input, scope/chat,
multitab signaling, rebind, result, rematch, lock release and retained result.
Only the game deadline is accelerated; synthetic identities and no actual
browser or RTP in this provider test. Existing MemoryStore profile is not
run for the emulator. Cleanup targets only the unique demo project.

Two more isolated demo projects exercise the actual room/admin HTTP and
WebSocket composition with an owner and a second player. Check both an
active match and a paused match after the launch grant is removed, including
exact retry, stale confirmation, audit, seat locks and camera signalling.
The fifth test sends anonymous REST list, get and write requests to the
configured `demo-captains-rules` project. Each must return 403
`PERMISSION_DENIED`. The privileged SDK tests alone cannot verify rules.

Run the normal MemoryStore regressions and all five opt-in cases explicitly.
Use a fresh ignored working directory so that Firebase CLI never opens an
existing `firestore-debug.log`. Example in a disposable PowerShell process
from the repository root with the emulator and locked environment installed:

```powershell
$work = New-Item -ItemType Directory -Path (".tmp/boc07-" + [guid]::NewGuid().ToString("N"))
Push-Location $work.FullName
try {
    $env:SAMEPLACE_FIRESTORE_EMULATOR = "1"
    $env:GCLOUD_PROJECT = "demo-captains-rules"
    firebase emulators:exec --only firestore --project demo-captains-rules --config ../../infra/firebase/firebase.json 'uv run --directory ../../backend --locked --no-sync --extra dev python -m pytest -q -rs --tb=short ../portfolio/sameplace/tests/test_captains_firestore_emulator.py'
    if ($LASTEXITCODE -ne 0) { throw "Captains emulator verification failed" }
} finally {
    Pop-Location
}
```

Require five passes and zero skips. Verify the emulator stopped and remove
only the temporary outputs created by that run. No production configuration
changes, public release or automatic PR merge. Local evidence does not certify
signed-in client access, deployed rules, Firebase quotas, WAN, real media,
full app, hosted monitoring, artwork or 4–5h physical-device acceptance.
The remaining release gates require verification or explicit Owner deferral.

## Local checkpoint, 1 January 2027

The initial six-human run failed after the observer joined and the media
tab changed. A control arrived with the correct activity and epoch during
the one-second authorization retry interval. The socket had no active grant
and incorrectly returned `STALE_FENCE`, which ends the client subscription.
The deterministic regression in `test_realtime_socket_driver.py` reproduced
the error. The driver now refuses that control with `RETRY_REALTIME`, keeps
the subscription and accepts new input only after authorization. Wrong
epochs are still rejected. The ASGI scenario waits for a live snapshot
and checks the original seat and acknowledgement before further steering.

After the fix, all five emulator cases passed with no skips. A second cold
start passed both multiplayer cases again. The emulator was stopped after
each run. The existing root debug log was left untouched.
