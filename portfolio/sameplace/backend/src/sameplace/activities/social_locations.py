"""Meeting-local retained terminal locations; never allocate another game slot.

All mutations are made under Hub.lock. The runtime must first authorize the
terminal record and new invitation in the existing durable transaction.
"""

MAX_RETAINED = 5  # fits the existing eight-channel local chat/radio envelope


def retained(meeting):
    return getattr(meeting, "retained_activity_spaces", {})


def live_spaces(meeting):
    focus = getattr(meeting, "activity_space", None)
    return ((focus,) if focus is not None else ()) + tuple(retained(meeting).values())


def joined_space(meeting, participant):
    return next((space for space in live_spaces(meeting) if participant in space.joined), None)


def find_space(meeting, identifier):
    return next((space for space in live_spaces(meeting) if space.id == identifier), None)


def is_retained(meeting, space):
    return space is not None and retained(meeting).get(space.id) is space


def can_park(meeting, space):
    return (
        space is not None
        and meeting.activity_space is space
        and bool(space.activity_id)
        and bool(space.joined)
        and not space.busy
        and len(retained(meeting)) < MAX_RETAINED
    )


def park(meeting, space):
    """Caller has already checked can_park and the durable terminal phase."""
    if not can_park(meeting, space):
        raise ValueError("Cannot retain current location")
    if not hasattr(meeting, "retained_activity_spaces"):
        meeting.retained_activity_spaces = {}
    # Old invitations cannot admit users into a completed party after a switch.
    space.declined.update(space.invited)
    space.invited.clear()
    space.retained_handoff_key = None
    space.retained_handoff_busy = False
    space.retained_handoff_retry = 0.0
    meeting.retained_activity_spaces[space.id] = space
    meeting.activity_space = None


def remove_empty(meeting, space):
    if space.busy or space.joined or space.invited:
        return False
    if meeting.activity_space is space:
        # The realtime scheduler still needs the scope to consume the last
        # confirmed departure and commit the engine's terminal decision.
        scope = getattr(meeting, "realtime_scope", None)
        if scope and scope[0] == space.activity_id:
            return False
        meeting.activity_space = None
        return True
    if is_retained(meeting, space):
        del meeting.retained_activity_spaces[space.id]
        return True
    return False


def refocus(meeting, space):
    """Only after a durable rematch reset, with no other focus reserved."""
    if meeting.activity_space is not None or not is_retained(meeting, space):
        raise ValueError("Cannot refocus retained location")
    del meeting.retained_activity_spaces[space.id]
    meeting.activity_space = space
