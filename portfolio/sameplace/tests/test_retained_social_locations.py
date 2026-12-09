"""Pure registry and focus invariants for completed social locations."""

from types import SimpleNamespace as NS

import pytest

from sameplace.activities.social_locations import (
    MAX_RETAINED,
    can_park,
    find_space,
    is_retained,
    joined_space,
    live_spaces,
    park,
    refocus,
    remove_empty,
)


def location(identifier, members, *, activity="game", pending=(), busy=False):
    return NS(
        id=identifier,
        activity_id=activity,
        joined=set(members),
        invited=set(pending),
        declined=set(),
        busy=busy,
    )


def test_parking_preserves_company_and_identity_and_revokes_old_invitations():
    old = location("old", ["a", "b"], pending=["c"])
    meeting = NS(activity_space=old)
    park(meeting, old)
    assert meeting.activity_space is None
    assert is_retained(meeting, old)
    assert joined_space(meeting, "a") is old
    assert joined_space(meeting, "b") is old
    assert old.joined == {"a", "b"}
    assert old.activity_id == "game"
    assert not old.invited and old.declined == {"c"}
    assert not old.retained_handoff_busy
    assert old.retained_handoff_key is None


def test_new_focus_does_not_replace_retained_location():
    old = location("old", ["a", "b"])
    meeting = NS(activity_space=old)
    park(meeting, old)
    new = location("new", ["c"], activity=None, pending=["a"])
    meeting.activity_space = new
    assert live_spaces(meeting) == (new, old)
    assert find_space(meeting, "old") is old
    assert find_space(meeting, "new") is new
    assert joined_space(meeting, "a") is old
    assert joined_space(meeting, "c") is new
    assert joined_space(meeting, "x") is None
    # The runtime moves only the accepting member under its lock.
    old.joined.remove("a")
    new.joined.add("a")
    new.invited.remove("a")
    assert joined_space(meeting, "a") is new
    assert joined_space(meeting, "b") is old
    assert not remove_empty(meeting, old)


def test_empty_retained_cleanup_does_not_clear_current_focus():
    old = location("old", ["a"])
    meeting = NS(activity_space=old)
    park(meeting, old)
    new = location("new", ["b"])
    meeting.activity_space = new
    old.joined.clear()
    assert remove_empty(meeting, old)
    assert meeting.activity_space is new
    assert find_space(meeting, old.id) is None
    assert not remove_empty(meeting, old)


def test_empty_new_invitation_leaves_old_company_available():
    old = location("old", ["a", "b"])
    meeting = NS(activity_space=old)
    park(meeting, old)
    draft = location("new", [], activity=None, pending=["a", "b"])
    meeting.activity_space = draft
    assert not remove_empty(meeting, draft)
    draft.invited.clear()
    assert remove_empty(meeting, draft)
    assert joined_space(meeting, "a") is old
    refocus(meeting, old)
    assert meeting.activity_space is old
    assert not is_retained(meeting, old)


def test_refocus_cannot_replace_a_reserved_focus():
    old = location("old", ["a"])
    meeting = NS(activity_space=old)
    park(meeting, old)
    new = location("new", [], activity=None, pending=["b"])
    meeting.activity_space = new
    with pytest.raises(ValueError):
        refocus(meeting, old)
    assert is_retained(meeting, old)
    assert meeting.activity_space is new


@pytest.mark.parametrize("kwargs", [{"activity": None}, {"busy": True}])
def test_cannot_park_unbound_or_mutating_location(kwargs):
    space = location("old", ["a"], **kwargs)
    meeting = NS(activity_space=space)
    assert not can_park(meeting, space)
    with pytest.raises(ValueError):
        park(meeting, space)
    assert meeting.activity_space is space


def test_retained_count_is_bounded_and_capacity_failure_preserves_source():
    meeting = NS(activity_space=None)
    for i in range(MAX_RETAINED):
        space = location(f"old{i}", [str(i)])
        meeting.activity_space = space
        park(meeting, space)
    current = location("current", ["a"])
    meeting.activity_space = current
    assert not can_park(meeting, current)
    with pytest.raises(ValueError):
        park(meeting, current)
    assert meeting.activity_space is current
    assert len(meeting.retained_activity_spaces) == MAX_RETAINED
