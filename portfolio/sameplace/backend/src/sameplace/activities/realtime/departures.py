"""Bounded, epoch-scoped intent for a confirmed activity-space departure.

All calls hold the existing Hub lock. No provider I/O or client identity is
accepted here. Only IDs of the pinned human roster can be recorded.
"""


def reset_departures(meeting, activity_id):
    meeting.realtime_departed = (activity_id, frozenset()) if activity_id else None


def record_departure(meeting, participant):
    scope = getattr(meeting, "realtime_scope", None)
    space = meeting.activity_space
    if not scope or space is None or scope[0] != space.activity_id or participant not in scope[1]:
        return
    previous = getattr(meeting, "realtime_departed", None)
    known = previous[1] if previous and previous[0] == scope[0] else frozenset()
    meeting.realtime_departed = (scope[0], known | {participant})


def departed_participants(meeting, activity_id):
    scope = getattr(meeting, "realtime_scope", None)
    space = meeting.activity_space
    if not scope or scope[0] != activity_id or space is None or space.activity_id != activity_id:
        return frozenset()
    previous = getattr(meeting, "realtime_departed", None)
    known = previous[1] if previous and previous[0] == activity_id else frozenset()
    # Pinned human admission is retained during transport loss. Absence from
    # joined therefore indicates a scope departure, not merely a dead socket.
    return (known & scope[1]) | (scope[1] - space.joined)
