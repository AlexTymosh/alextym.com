# BOC02 checkpoint 15: realtime workspace integration seam

- The existing room connection supplies a channel object to ActivityWorkspace.
- Realtime-capable client adapters may supply a RealtimeBoard. The existing room status and preparation SDK remain authoritative; only realtime snapshots and commands use the realtime channel.
- The common RealtimeParty gates ready/start/attach/pause/leave on fresh matching metadata and channel scope. Snapshot subscriptions stay inside this workspace. Explicit start retries use the same request ID. Reconnect attaches only after a fresh running status; no automatic start replay.
- The CaptainsBoard candidate mounts and disposes the CP14 renderer and subscribes to the existing channel. No new socket or package.
- The production registry remains unchanged. The candidate entry includes the board and a configurable rules form, but is not part of the installed registry. A reviewed joint registration must pass the existing catalogue parity test and complete browser acceptance before publication. This checkpoint does not make Captains launchable in production.
- Party status can refresh on room/activity revision, not at simulation cadence. Existing tabletop modules continue through their original path.
- The isolated policy tests exercise the actual channel. Full React workspace integration, admission, reconnect timing and AV require repository CI and subsequent candidate end-to-end acceptance.
