"""SP07.3: space consent is distinct from game willingness and seat authority."""

from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from sameplace.activities.spaces import (
    ActivitySpace,
    SpaceRequest,
    channel,
    isolated,
    space_members,
)
from sameplace.contracts.activity_runtime import ModuleRef
from sameplace.rooms.service import RoomError


A = "a" * 32
B = "b" * 32
C = "c" * 32
MODULE = ModuleRef(
    module_id="preferans",
    module_version="0.2.0",
    contract_version=1,
    state_schema_version=1,
    rules_schema_version=1,
)


def make_space(clock=lambda: 1):
    return ActivitySpace(A, MODULE, A, [B], True, clock=clock)


def test_invite_cannot_contain_game_rules():
    payload = dict(connection_id=A, action="invite", module=MODULE, recipients=[B], isolate=True)
    assert SpaceRequest(**payload).action == "invite"
    with pytest.raises(ValidationError):
        SpaceRequest(**payload, configuration={"pool": 100})
    with pytest.raises(ValidationError):
        SpaceRequest(**{**payload, "recipients": [B, B]})


def test_admission_is_not_a_seat_and_nonrecipient_cannot_enter():
    space = make_space()
    assert space.project(C, "Owner") is None
    assert space.project(B, "Owner")["members"] == []
    with pytest.raises(RoomError):
        space.answer(C, True)
    space.answer(B, True)
    assert space.joined == {A, B}
    assert space.activity_id is None
    assert space.lobby.proposal is None
    assert not space.lobby.selected
    assert space.project(B, "Owner")["state"] == "joined"
    space.answer(B, True)
    space.leave(B)
    assert space.project(B, "Owner") is None


def test_declined_and_expired_are_not_admitted():
    space = make_space()
    space.answer(B, False)
    assert space.project(B, "Owner") is None
    with pytest.raises(RoomError):
        space.answer(B, True)
    clock = [1]
    space = make_space(lambda: clock[0])
    clock[0] += 301
    space.reconcile({A, B})
    with pytest.raises(RoomError):
        space.answer(B, True)


def test_media_channels_ignore_legacy_table_marker():
    space = make_space()
    meeting = SimpleNamespace(
        activity_space=space,
        people={
            "a": SimpleNamespace(public_id=A, location="table"),
            "b": SimpleNamespace(public_id=B, location="table"),
            "c": SimpleNamespace(public_id=C, location="table"),
        },
    )
    assert space_members(meeting) == {"a"}
    assert channel(meeting, "b") == channel(meeting, "c") == "lounge"
    assert channel(meeting, "a") != channel(meeting, "b")
    space.answer(B, True)
    assert channel(meeting, "a") == channel(meeting, "b")
    assert isolated(meeting)
    space.leave(B)
    assert channel(meeting, "a") != channel(meeting, "b")
