"""Initial Preferans invitation: admission, physical location and start stay distinct."""

from threading import RLock
from types import SimpleNamespace

import pytest

from sameplace.activities.space_runtime import start_space
from sameplace.activities.spaces import (
    ActivitySpace,
    channel,
    isolated,
    space_members,
    sync_joined_locations,
)
from sameplace.contracts.activity_runtime import ModuleRef

A, B, C, D = (letter * 32 for letter in "abcd")
MODULE = ModuleRef(
    module_id="preferans",
    module_version="0.2.0",
    contract_version=1,
    state_schema_version=1,
    rules_schema_version=1,
)


def fixture():
    space = ActivitySpace(A, MODULE, A, [B, C], True, clock=lambda: 1, sender_pending=True)
    meeting = SimpleNamespace(
        activity_space=space,
        activity_space_mutating=False,
        activity_revision=0,
        activity_session_active=False,
        people={
            uid: SimpleNamespace(public_id=pid, location="lounge", role="visit")
            for uid, pid in zip("abcd", (A, B, C, D), strict=True)
        },
    )
    return space, meeting


def test_each_acceptance_enters_isolated_room_before_start():
    space, meeting = fixture()
    space.answer(B, True)
    sync_joined_locations(space, meeting.people.values())
    assert space_members(meeting) == {"b"}
    assert space.project(B, "owner")["state"] == "joined"
    assert space.project(D, "owner") is None
    assert not space.preparing_in_lounge and isolated(meeting)
    assert channel(meeting, "b") == space.id
    assert all(channel(meeting, uid) == "lounge" for uid in "acd")
    space.answer(A, True)
    space.answer(C, False)
    space.predeal.sync(space.joined)
    assert space.predeal.order == []
    assert space.project(B, "owner")["invitation_statuses"][-1]["status"] == "declined"
    assert space.activity_id is None
    assert isolated(meeting)


def test_successful_start_preserves_already_joined_location():
    space, meeting = fixture()
    for pid in (A, B, C):
        space.answer(pid, True)
    space.predeal.sync(space.joined)
    sync_joined_locations(space, meeting.people.values())
    proof = SimpleNamespace(scope_id=space.id)
    hub = SimpleNamespace(lock=RLock(), meetings={"room": meeting}, _touch=lambda m: None)
    runtime = SimpleNamespace(hub=hub, presence=SimpleNamespace(verify=lambda *args: proof))
    actor = SimpleNamespace(uid="a")
    command = SimpleNamespace(
        module=MODULE,
        participants=[A, B, C],
        game_master=None,
        config={"dealer": 2},
        spectator_mode="public_board",
    )

    def create(*args, start=False):
        assert start and space.activity_id is None and isolated(meeting)
        assert all(meeting.people[uid].location == "table" for uid in "abc")
        assert meeting.people["d"].location == "lounge"
        return {"activity_id": "game"}

    result = start_space(runtime, SimpleNamespace(create=create), actor, "room", proof, command)
    assert result == {"activity_id": "game"}
    assert meeting.activity_session_active and meeting.activity_revision == 1
    assert not space.preparing_in_lounge and isolated(meeting)
    assert all(meeting.people[uid].location == "table" for uid in "abc")
    assert all(channel(meeting, uid) == space.id for uid in "abc")
    assert meeting.people["d"].location == channel(meeting, "d") == "lounge"
    assert not space.busy


def test_failed_start_keeps_game_room_and_releases_busy_flag():
    space, meeting = fixture()
    for pid in (A, B, C):
        space.answer(pid, True)
    space.predeal.sync(space.joined)
    sync_joined_locations(space, meeting.people.values())
    proof = SimpleNamespace(scope_id=space.id)
    runtime = SimpleNamespace(
        hub=SimpleNamespace(lock=RLock(), meetings={"room": meeting}),
        presence=SimpleNamespace(verify=lambda *args: proof),
    )
    command = SimpleNamespace(
        module=MODULE,
        participants=[A, B, C],
        game_master=None,
        config={"dealer": 2},
        spectator_mode="public_board",
    )

    def fail(*args, **kwargs):
        raise RuntimeError("synthetic start failure")

    with pytest.raises(RuntimeError, match="synthetic start failure"):
        start_space(
            runtime,
            SimpleNamespace(create=fail),
            SimpleNamespace(uid="a"),
            "room",
            proof,
            command,
        )
    assert not space.preparing_in_lounge and not space.busy and isolated(meeting)
    assert space.activity_id is None and not meeting.activity_session_active
    assert all(meeting.people[uid].location == "table" for uid in "abc")
    assert meeting.people["d"].location == "lounge"


def test_rematch_resume_and_other_module_retain_existing_table_semantics():
    space, meeting = fixture()
    space.answer(A, True)
    space.activity_id = "saved"
    assert not space.preparing_in_lounge
    sync_joined_locations(space, meeting.people.values())
    assert channel(meeting, "a") == space.id and isolated(meeting)
    space.activity_id = None
    space.require_sender_confirmation = False
    assert not space.preparing_in_lounge
    assert channel(meeting, "a") == space.id
    space.require_sender_confirmation = True
    space.module = MODULE.model_copy(update={"module_id": "domino"})
    assert not space.preparing_in_lounge


def test_organizer_refusal_and_expiry_do_not_move_joined_guest():
    space, meeting = fixture()
    space.answer(B, True)
    space.answer(A, False)
    space.clock = lambda: 122
    space.reconcile({A, B, C, D})
    statuses = {row["id"]: row["status"] for row in space.invitation_statuses()}
    assert statuses == {A: "declined", B: "joined", C: "expired"}
    assert not space.preparing_in_lounge and isolated(meeting)
    assert channel(meeting, "b") == space.id
    space.leave(B)
    assert space.project(B, "owner") is None
    assert not space.joined


def test_preparation_reentry_does_not_recreate_missing_live_space(monkeypatch):
    from sameplace.activities import space_runtime
    from sameplace.activities.spaces import SpaceRequest
    from sameplace.rooms.service import RoomError

    space, meeting = fixture()
    meeting.activity_space = None
    proof = SimpleNamespace(scope_id=None)
    runtime = SimpleNamespace(
        hub=SimpleNamespace(lock=RLock(), meetings={"room": meeting}, version=lambda: 1),
        presence=SimpleNamespace(verify=lambda *args: proof),
    )
    host = SimpleNamespace(
        rooms=SimpleNamespace(authorized_room=lambda *args: {"id": A}),
        _epoch=lambda unit: None,
        _present=lambda *args: None,
        store=SimpleNamespace(run=lambda read: read(None)),
    )
    monkeypatch.setattr(space_runtime, "can", lambda *args: True)
    monkeypatch.setattr(space_runtime.p, "index", lambda *args: {"unfinished": [], "active": None})
    monkeypatch.setattr(space_runtime.rooms, "find", lambda *args: {"activity_id": None})
    command = SpaceRequest(connection_id=A, action="join", space_id=space.id, existing_only=True)
    with pytest.raises(RoomError, match="LOBBY_NOT_FOUND"):
        space_runtime.space_action(runtime, host, SimpleNamespace(uid="a"), "room", proof, command)
    assert meeting.activity_space is None and not meeting.activity_space_mutating

    # A game might have committed while the browser was offline. The guard must
    # let its normal durable ACL check run, without granting access itself.
    monkeypatch.setattr(space_runtime.rooms, "find", lambda *args: {"activity_id": D})
    monkeypatch.setattr(space_runtime.p, "activity", lambda *args: {"id": D})

    def deny_entry(*args, terminal_live=False):
        assert not terminal_live
        return False

    monkeypatch.setattr(space_runtime, "_can_enter", deny_entry)
    with pytest.raises(RoomError, match="ROOM_NOT_FOUND"):
        space_runtime.space_action(runtime, host, SimpleNamespace(uid="a"), "room", proof, command)
    assert meeting.activity_space is None and not meeting.activity_space_mutating


def test_existing_only_is_opt_in_and_valid_only_for_join():
    from pydantic import ValidationError

    from sameplace.activities.spaces import SpaceRequest

    assert not SpaceRequest(connection_id=A, action="join", space_id=B).existing_only
    request = SpaceRequest(connection_id=A, action="join", space_id=B, existing_only=True)
    assert request.existing_only
    with pytest.raises(ValidationError):
        SpaceRequest(connection_id=A, action="leave", space_id=B, existing_only=True)
