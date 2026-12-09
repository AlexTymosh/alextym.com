# SP05.3 — private room entry and media acceptance

## SP05.4 additional acceptance

- On desktop and mobile confirm Locations/Friends/Games top navigation, collapsible project sidebar, clickable logo and unchanged toolbar geometry at 80/100/140 percent.
- Check landscape room and friend cards, no overlap or horizontal page overflow, designer names, account image fallback, and owner/moderator names instead of UID.
- Open a room, decline entry capture and check portrait or initials. Accept capture on both accounts; test complete 16:9 video frames, switches, device gear, EXIT, secret mode and re-entry. Device selection for an active input still requires stopping and restarting that track; audio output selection depends on browser support. Reduced-motion disables decorative scan lines.
- No change to the underlying media channel policy; verify same-location versus room-wide communication. Repeat two-way actual audio/video.

## SP05.5 additional acceptance

- Check Locations shows Workshop/Statistics; Friends shows Messages/Statistics; avatar opens SamePlace profile with separate site settings link. Verify the wordmark lines share visual width and navigation remains fixed during zoom.
- Enter as two existing members. Verify consent postcard, invitations envelope, names and round portraits in Room Access, present group expanded, absent group collapsed for owner/moderator; regular members retain presence-scoped disclosure. EXIT moves with stage, including when editor or inspector opens.
- Owner/designer publishes Windows and Polaroid per location, changes opacity/color and ambience, switches rooms and reloads. Guest can personalize display locally and reset to room defaults but cannot publish. Existing scene data still loads at 25 percent over graphite.
- Verify full 16:9 frames for 1–4 users, reduced-motion behavior, mobile and desktop, and actual two-way media after changing layouts. Check FPS diagnostics and optional overlay; unavailable RTP metrics display a dash. Existing 15 FPS capture limit is unchanged.
- No live camera outside admitted rooms; special-event photo postcards are a future event template. Verify private settings and member boundaries remain intact.

After full CI, merge and successful Vercel/Render deploy of the same commit, open https://alextym.com/portfolio/sameplace. Existing pilot flags and Firebase production project must match. No new environment variables. Preserve a two-participant test ceiling and no paid TURN/SFU.

1. In the existing site admin settings, grant a distinct existing account access to SamePlace. Do not open SamePlace as that account yet. Sign in as Owner, open Company, verify the first page appears automatically. Search the account by first/last name or exact account email. The account appears despite no SamePlace visit, without email or Firebase UID displayed. An account with no grant must not appear. Revoking the grant removes it on refresh. No test against unrelated website accounts.
2. Send a company request. The second account now opens SamePlace, opens Company and accepts the incoming request. Refresh both clients. Profile is separate; modify nickname and description, verify name and email search still work. Block a contact and verify discovery hides it; unblock via the blocked contacts panel. No profile opt-in prerequisite.
3. Click the accepted contact's settings, save a private note and optional HTTPS Google Photos album link. Verify only the owner sees them. Set contact-specific presence restrictions, verify the corresponding information is hidden and global settings are not broadened. In the contact's owned-room access list, send an invitation to a test room. On the other account open Locations or directly open the invited room URL; accept the matching invitation using Accept and enter. Notifications remains an alternate entry point. Before acceptance the owner must see Pending, not Has access. After acceptance verify active access and the tile. If no invitation appears, inspect HTTP status for social/invitations and record the sanitized error code; do not grant access by bypassing membership. Generic notification development note is not a blocker. Verify room tile opens. Test role changes and actual access removal with a disposable room; re-invite after removal. No code/UID copying needed.
4. Open existing room `/portfolio/sameplace/r/test28-11` with both authorized accounts. Both should see each other. The entry consent dialog appears once after realtime media is ready; accept selected devices or choose Later. The browser permission prompt is authoritative. Verify the sidebar and self tile toggles, full camera frame, avatar fallback, collapse, and keyboard focus. Check voice and video in both directions, switching tools and location, sound levels and music. Use headphones and same Wi-Fi first; then different networks. Release devices on exit. Real capacity and NAT limitations remain open.
5. Check /settings logo, black project header, account avatar/name, zoom, fullscreen, exit, card grid, mobile touch targets and keyboard focus. Profile and additional identifiers are separate from Friends. Workshop has left create controls and large preview; existing rooms use the central furniture editor. Owner assigns designer role only to approved members. Statistics is a placeholder. Legacy original game and site shell must remain unchanged.
6. Check desktop 1280x720 and 1920x1080, mobile 360x640 and 390x844. Record screenshots and failures. No whole-page horizontal scroll at 100% zoom. Check console and Network status without copying credentials. Run full repository CI and CodeQL.

Exit gate: granted-but-unvisited account discoverable, bilateral request accepted, direct room invitation accepted, actual two-device voice and video confirmed. SP06 remains blocked by failed acceptance. Provider budget, actual visual polish and video capacity still require measurement.

## SP05.6 acceptance

- Create each of the six offered interiors (Card Club and five themed interiors). The preview matches the empty slot geometry in the room. Test capacities 2, 4, 6 and 10 without exceeding the hosted media capacity. Legacy rooms are retained.
- Test actual media in a newly created room on two distinct accounts; close previous room tabs first. Record the connection reason if admission fails. Verify the camera prompt appears only once media state is available, and the retry button recovers a failed handshake.
- Remove an object, clear all optional objects, hide the surface and stereo; publish, reload and verify.
- Expand and collapse the right panel, open chat, send with Enter, insert a newline with Shift+Enter, verify icon moderation. Close chat, send two messages from another account; check the three-second stacked overlays and no initial history replay.
- Toggle the diagnostic HUD without opening a drawer. Cancel and confirm top navigation from a room; verify cancel preserves media, confirm releases it. Verify reduced motion disables matrix animation.

## SP05.7 acceptance (not yet passed in hosted environment)

- Create each of the eight new templates. Check empty/occupied slots at 2, 4, 6, 8 and 10 configured places without claiming those media capacities; verify third car at places 5–6, frame alignment, Matrix rain, reduced motion, foreground drinks and no blocking controls. Verify legacy card club still opens but is not offered for new creation. Inspect on desktop/mobile.
- Create four rooms as platform Owner; ordinary approved creator cannot create a fourth. Archive and restore from workshop card; membership and global quotas remain.
- Profile pencil, skills and first 20 friend cards; check accepted versus nonfriend skill visibility and blocked users.
- Create Calendar event using account A; B sees pending invitation, responds, A sees response; C cannot read or answer; cancellation propagates on refresh. Test invitee with no room membership sees no room link and cannot enter. Test local time display and invalid times. No email/SMS/Google sync yet.
- Prepare pinned resources and verify runtime/model network requests are same-origin. Two accounts: enable camera, apply blur then image, confirm REMOTE peer sees effect. Test turn off, switch to no effect, disconnect/reconnect, unsupported device, unavailable model, processing error, file size limit, no raw fallback on error; verify audio unaffected, no external upload, no persistent selected image. Measure UI/remote FPS, CPU, browser CSP, actual transferred asset bytes. Recheck new-room asymmetric connection case.
- Full local CI and CodeQL, then private hosted verification; no paid relay/provider changes.

## Platform design boundary (2026-12-09)

The [Modern Spatial Glass contract](MODERN_SPATIAL_GLASS.md) governs platform controls and supersedes conflicting historical platform style instructions. It does not recolor scene artwork, replace the Room/Activity SDK contracts, or alter the protected Domino and Preferans presentation. Verify scope and baseline screenshots before acceptance.
