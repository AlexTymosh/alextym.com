# LAUNCH02 — unified activity launch

Base: `a43e50bb9fd9e80d68dc2a0ac9ae190137941fbc` (after PR #411).

This Owner-approved flow supersedes conflicting launch UI descriptions in the lifecycle specification. It does not change room admission, access control, the game engines or the persistence contract.

- A room-local overlay shows only launchable compatible games and a collapsed location directory. Eligible recipients are checked by default. Sending an invitation uses the existing adapter's default rules and an allowed player count; no editor is required first. Resume uses the existing saved-session path.
- Invitations show the activity and three role actions. Optional collapsed rules remain available because play consent is revision-bound. Organizer entry remains explicit. Declining does not move a user. A first-time separate consent database is not introduced.
- After admission the scene presents live participant avatars and a compact preparation overlay. Preferans retains its existing lobby. Domino uses the existing kitchen image in a public, noninteractive table preview. Other games use a generic safe preview. No fake session or private state is constructed. Advanced rules remain editable by the organizer; only material changes require renewed consent. Start still uses the authoritative technical readiness and roster checks.
- Modern variable-size games reuse revision-fenced unanimous seating votes. The additive `launch_seating` projection is distinct from legacy Preferans `predeal`. A roster change or timeout invalidates a pending vote. Promotion binds the approved order. No in-game seat transfer or schema migration.
- A next-party wish appears in the upper controls for spectators only. The established room/game exit and rematch semantics remain authoritative.
- A persistent recoverable stream gap may trigger one reconnect per activity per mounted meeting, only while online and visible. A Domino command receipt ahead of the live projection disables further actions until the confirmed revision arrives; a stalled receipt offers explicit recovery. Permission errors never authorize a retry. No blind command replay or new periodic polling. The reported idle/draw incident has not been reproduced: these are defensive recovery measures, not a confirmed root-cause fix.

## Acceptance before merge

Run the focused checks shipped with the delivery, then full repository CI. Verify launch with two through six Domino players, Preferans three players and Oligarch where available. Include non-invited user, decline, late spectator, saved session, changed rules, seat rejection/timeout, successful unanimous exchange, duplicate start, music continuity, and stale projection/receipt recovery. Reproduce a stalled draw after idle and collect sanitized server/browser evidence if it persists. Compare actual browser layouts at desktop/mobile widths and both user palettes. Keep saved games and production rankings outside test mutations.

The second PR owns Domino artwork, score sheet, table scale/zoom and final game-specific toolbar polish. ROOM02 is out of scope.
