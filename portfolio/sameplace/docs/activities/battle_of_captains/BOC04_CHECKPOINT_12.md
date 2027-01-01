# BOC04 checkpoint 12 - saved match result presentation

Base: `6cf81c45dc19439af955953778e65c703b166776` (CP11).

Use the existing authorized `/activity/result` request and static client
adapter registry. Add an optional result component; Captains alone implements
it. Generic results for other modules remain unchanged. Forward the authorized
session module reference from both history and activity workspace. Key the
loaded result by room, connection, activity and module; abort existing request
on unmount. Never take winner, participant identity or statistics from a cached
live board. Do not extend the server response or add storage or requests.

Validate the saved projection strictly: exact keys, seat order, bot/status
values, safe counters, bounded water and roster, category, distinct winners and
eligible winner seats. For no survivors require no winner and no eligible seat.
This is defensive display validation, not a replacement of server authorization
or winner calculation. Display only the server's winners, including ties and
bot winners; no invented placements or ranking. Show final, peak and largest
capture as shares of saved water, kills and deaths, end reason and duration
(whole elapsed seconds from server ticks at 30 Hz). Keep departed and eliminated
rows visible. Historical names cannot be inferred from the current roster;
label seats and bot difficulty. Captains manifest disables rankings. A missing
or invalid saved result does not become a victory or a fabricated interruption
result. Existing rematch consent and result availability are unchanged.

Wood and paper palette reused from the existing maritime art. The table can
scroll horizontally in narrow viewports; no dependency or media changes.
Five new pure-model tests passed under strict ES5 compilation in isolation.
The full checkout tests and React application type check must run before merge.
No claim of browser acceptance or completed final artwork. The installer guards
five reviewed source blobs and exact anchors, accepting newer unrelated main
commits if they merge cleanly. No production activation.
