# Calendar — V1 and full roadmap

V1 is a private, manually refreshed event list, not a scheduling provider. An eligible SamePlace account can create an event, select accepted friends who permit invitations, enter a title, description, start/end and optional room, answer yes/maybe/no, or cancel its own event. Times are epoch milliseconds; the UI uses the device time zone. A calendar invitation grants no room membership. No provider tokens, email addresses, SMS, background jobs or public event URLs are introduced. Invitees see their own response; organizers see individual RSVP results. Blocking and current admission are checked; room metadata is projected only to active members. Limits: 10 invitees, 60 current index entries per person, 366-day horizon, seven-day maximum duration. Expired index entries are pruned on event creation; expired event and command documents require an explicit retention cleanup policy before public release. No automatic notifications are sent in V1. Open Calendar to view invitations.

## Later phases (not implemented)

1. V2: month/week/day views, upcoming events and notification badge, edit/version conflicts, recurrence with exceptions, explicit IANA time zone and DST validation, pagination, accessible date selection and retention/deletion. Add privacy and audit tests.
2. V3: RFC 5545 `.ics` export and Google Calendar add link (user initiates export; never expose private room link to an unauthorized invitee). No OAuth necessary for this export. Add UID, DTSTAMP, DTSTART/DTEND, escaping, recurrence and updates/cancellation semantics. Verify on Google, Apple and Outlook calendars.
3. V4: in-app reminders, opt-in email and SMS reminders, configurable reminder intervals, deduplication, retry/idempotency and rate limits, quiet hours, consent/revocation, unsubscribe, delivery receipts and budget limits. SMS and external sending are disabled unless explicitly approved; do not assume free delivery.
4. V5: optional Google Calendar OAuth with minimal scopes, encrypted tokens, explicit sync direction, conflict handling, revocation and data deletion. Only after cost/privacy review. No provider integration is required to use V1.

Use existing project identity, store, room membership and command receipt architecture. Add no scheduled process or infrastructure without Owner approval.
