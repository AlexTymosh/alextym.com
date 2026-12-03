# SP07.5.3 r08 — Live acceptance refinements

Base: `056bf3214e3c58459d71c195b4716a1fbb44d8e1`. Branch: `fix/sameplace-preferans-live-acceptance-r08`.

## Changes

1. Rename the discard review to "Review discarded cards". Only the reviewing player sees discard faces and the Close control; other players see the existing shared review message. The existing server-side overlay authorization and emergency close path remain unchanged.
2. Use a single equal-size left-aligned hand action row (undo, discard review, all-mine claim when authorized), independent of bidding and additional trick-offer controls. During declaration, the non-hidden discard review remains beside its two card slots; once declared it joins the action row.
3. Show the undo outcome above the controls, sized to its text, without manual dismissal. The existing server outcome timestamp defines a 3500 ms lifetime, including after reconnect. Both acceptance and refusal use the same lifetime.
4. Start the display-only activity clock after the shared deal presentation timeline: 3650 ms normally, 14000 ms for the hidden-discard joke, including the actual redeal. Suppress the ring and elapsed label during local deal animation. The authoritative three-minute penalty timer, host budgets, scoring and legal choices are not changed. Network-delayed rendering can still differ slightly from the shared server timeline; verify on three real clients.
5. Passout and normal claims share the same left-aligned row, with undo first. Controls retain the server-projected availability and payloads. No rule expansion.
6. FPS is off at the start of each room visit and remains an explicit in-memory preference for that visit. Remove duplicate music and master-mute checkboxes from video settings; music mute remains available on the stereo. Add local output mute to the self avatar. Moderator microphone controls send one-shot `media.mute` requests to connected peers. The target stops audio and acknowledges the endpoint-scoped request; the participant may then enable the microphone independently. No moderation lock or remote enable action remains. Existing server Owner protection remains intact. Use the same outside-click/Escape-dismissable video dialog in lounge, gossip and games, with no separate Close button.
7. Rematch label: "I'll play another game!".

## Acceptance gates

- Three players: ordinary and hidden discard, declare, inspect own discard; opponents see only the message and no Close button. Verify recovery and overlay closing.
- Regular/passout: undo, eye and claim row aligns to card left edge and equal dimensions at 80–140% zoom. Verify accepted/refused notices expire in 3.5 s and do not replay on reconnect.
- Check first deal, normal next deal and hidden-discard redeal; both timer visuals wait until the actual animation finishes, and use the same server anchor. Verify the authoritative counter still uses its original budget.
- Verify output mute does not stop outgoing microphone/camera, music toggle still exists on stereo; moderator mute stops a target's audio, the participant can enable it independently, and the administrator cannot remotely enable it. Verify non-moderators cannot invoke the action and Owner protection remains effective.
- Verify default FPS off at room entry, current-visit opt-in, settings outside-click and Escape dismissal, and rematch label.
- Run complete repository CI and real multi-client acceptance. No new service, polling, persistent document or billable metric series.
