# BOC04 checkpoint 11 - local game sound feedback

Base: `001222b41295701ff77a3af10572217f729c3305` (ROOM01D integration).

## Scope

Add optional, quiet, original synthesized PCM cues for the local player's
confirmed area gain, net cut, boat loss, respawn and boost, plus opt-in chime.
Use consecutive validated running snapshots in the same epoch/seat/controller
(maximum six ticks apart). No cue for the first snapshot, duplicates, spectators,
summary, large gaps, pause or changed authority. Effects are cosmetic counter
feedback, not authoritative event messages. Terminal/revoked boards remain
silent; a last-life loss may not produce a cue after authorization is removed.
The local opt-in resets on board remount. No ambient loop or finish fanfare yet.

The meeting shell passes existing AudioPreferences into the realtime board.
Reuse the existing game bus/master mute and selected output, not a second radio
or a separate preference store. Volume capped at 25% of the game bus as a
provisional conservative setting. One short cue at a time, 180 ms rate limit,
no queued sound. Generated WAVs are at most 8,364 bytes; only one object URL
retained per board. No microphone/remote track changes or network requests.
Explicit opt-in, failed autoplay disables playback. Device switches are
serialized, old promises fenced, an unsupported non-default device stays silent.
Stop and release the cue on mute, pause, revoked projection, pending departure,
hidden document, disable or teardown. Radio and chat remain shell-owned.

## Verification

Six focused Node tests pass with strict ES5 compilation of the sound model,
actual board model, projection and shared preference source; a structural
RealtimeState double is used for isolated compilation. Audio output is synthetic.
Run the extended Captains board contract suite and foundation checks in the
full repository. Full React typecheck, actual audio-device/browser playback,
hosted multiplayer acceptance and performance are not certified here.
No new dependency, infrastructure, persistence, license or release changes.
