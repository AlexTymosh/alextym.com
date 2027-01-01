# BOC04 checkpoint 10 — ROOM01D independent location radio

Base PR370: `266dec7f422426c4546902cbec275ecc5c25a3c0` (CP9).
Reviewed main: `6e609e09fe548f604d6d5153b8ca9d2b0629a4dd` (PR #391).

## Integration

Use the shared RoomRadio in MeetingPanel, the sharedRadio flag in DecorPanel,
and both existing room toolbar controls. Preserve the realtime scope resolver,
channel subscription and workspace prop. No second audio element or independent
radio implementation in the Captains module. Preserve the local chat and all
ROOM01D backend, BFF, scope, DJ, media and receipt contracts. Keep both the
radio and realtime contract suites in Taskfile. No game engine or art changes.
The location radio uses the same live membership proof as local chat. Rematch
changes activity identity, not radio identity in a stable child location.
Runtime location radio is RAM-only as specified in ROOM01D; local volume and
mute remain shared audio preferences. No new provider, station or persistence.

## Verification

Add two combined client-model regressions to location-radio.test.mjs. Radio
revision and source updates must retain the live game snapshot and accepted
input sequence. A same-location rematch clears the old game scope but retains
the audio output. Departure clears the game scope, rejects old membership
pages and detaches the previous source. These tests use the actual radio and
realtime client models with synthetic room snapshots and audio output, not
real AV or server calls. Both new tests passed in isolation on the five runtime source blobs verified
against GitHub (ES5 transpilation without type checking; synthetic audio node).
Execute strict compilation and the tests in the full checkout with the existing
location chat, navigation, media and renderer tests. Existing ROOM01D backend
unit and service/HTTP checks run unchanged. Actual audio cutover, browser
playback, hosted acceptance and performance remain open.

The guarded installer uses the two reviewed overlapping files and the reviewed
radio test from incoming main. It preserves all other auto-merged changes and
backs up files before writing. No production activation. No added dependencies.
