"""Deterministic kernel and scope-boundary cases, without provider access."""

from types import SimpleNamespace

import pytest
from sameplace.activities.realtime.departures import (
    departed_participants,
    record_departure,
    reset_departures,
)
from sameplace.activities.realtime.runtime import SECOND, Binding, RuntimeErrorCode
from sameplace.activities.social_locations import remove_empty

from test_realtime_runtime import A, B, EPOCH, make


def meeting():
    space = SimpleNamespace(activity_id="activity", joined={"a", "b", "observer"})
    result = SimpleNamespace(
        activity_space=space, realtime_scope=("activity", frozenset({"a", "b"}))
    )
    reset_departures(result, "activity")
    return result


def test_explicit_departure_is_monotone_within_scope():
    room = meeting()
    room.activity_space.joined.remove("b")
    record_departure(room, "b")
    room.activity_space.joined.add("b")
    assert departed_participants(room, "activity") == {"b"}
    record_departure(room, "b")
    assert departed_participants(room, "activity") == {"b"}


def test_scope_marker_cannot_apply_to_other_activity_or_observer():
    room = meeting()
    record_departure(room, "observer")
    assert not departed_participants(room, "activity")
    record_departure(room, "b")
    room.activity_space.activity_id = "other"
    assert not departed_participants(room, "activity")
    assert not departed_participants(room, "other")
    room.realtime_scope = ("other", frozenset({"a", "b"}))
    reset_departures(room, "other")
    assert not departed_participants(room, "other")


def test_missing_pinned_human_is_departure_but_retained_admission_is_not():
    room = meeting()
    assert not departed_participants(room, "activity")
    room.activity_space.joined.remove("b")
    assert departed_participants(room, "activity") == {"b"}
    room.realtime_scope = None
    assert not departed_participants(room, "activity")


@pytest.mark.parametrize("scope_after", [None, ("other", frozenset())])
def test_only_the_pinned_activity_retains_an_empty_space_until_finalization(scope_after):
    room = meeting()
    space = room.activity_space
    space.busy = False
    space.invited = set()
    space.joined.clear()
    assert not remove_empty(room, space)
    assert departed_participants(room, "activity") == {"a", "b"}
    room.realtime_scope = scope_after
    assert remove_empty(room, space)
    assert room.activity_space is None


@pytest.mark.parametrize("at", [30 * SECOND - 1, 30 * SECOND, 30 * SECOND + 1])
def test_retire_at_grace_boundary_does_not_interrupt_other_human(at):
    session = make()
    session.disconnect(EPOCH, B, 0)
    session.retire(EPOCH, B, at)
    assert session.controllers[1].retired
    assert session.state.boats[1].status == "dnf"
    assert session.phase == "running"
    assert not session.controllers[0].retired
    with pytest.raises(RuntimeErrorCode, match="STALE_CONTROLLER"):
        session.retire(EPOCH, B, at)


def test_stale_binding_cannot_retire_reconnected_human():
    session = make()
    session.disconnect(EPOCH, B, 0)
    replacement = Binding(1, "replacement", 2)
    session.rebind(EPOCH, B, replacement, SECOND)
    with pytest.raises(RuntimeErrorCode, match="STALE_CONTROLLER"):
        session.retire(EPOCH, B, SECOND)
    assert session.controllers[1].binding == replacement
    assert not session.controllers[1].retired


def test_phase_revision_only_advances_on_actual_pause_resume():
    session = make()
    assert session.phase_revision == 0
    session.pause(0)
    session.pause(SECOND)
    assert session.phase_revision == 1
    session.resume(SECOND)
    session.resume(SECOND)
    assert session.phase_revision == 2
    assert session.ticks == 0
    assert session.controllers[0].binding == A
