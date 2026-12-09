"""Reconnect against the repository's Hub and ActivityHost fixtures."""

from copy import deepcopy

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.realtime.controller_rebind import rebind_controller
from sameplace.activities.realtime.hub_access import SECOND
from sameplace.activities.realtime.runtime import Binding, RuntimeErrorCode
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError

from test_realtime_hub_access import issue, setup


def departed():
    env = setup()
    _, _, owner, clock, hub, _, _, fence, access = env
    grant = issue(env)
    session = owner.session(fence)
    hub.leave("friday", "alice", "alice_one")
    clock.now = SECOND
    assert access.disconnected(grant, fence, session)
    return env, grant, session


def reconnect(env, session, previous, uid="alice", connection="alice_two"):
    w, _, _, _, _, _, _, fence, access = env
    return rebind_controller(access, fence, session, w.actor(uid), "friday", connection, previous)


def test_rebind_commits_generation_and_preserves_physics():
    env, old, session = departed()
    w, aid, owner, _, _, _, _, fence, access = env
    before = session.snapshot()
    previous_revision = w.record(aid)["revision"]
    grant = reconnect(env, session, old.binding)
    assert grant.binding == Binding(0, "alice_two", 2)
    assert access.controller(grant, fence, session) == grant.binding
    assert session.snapshot() == before
    assert session.controllers[0].disconnected_until is None
    seat = w.record(aid)["seats"][0]
    assert seat["generation"] == 2 and seat["connection"] == "alice_two"
    assert w.record(aid)["revision"] == previous_revision + 1
    assert w.store.records[p.lock_key("alice")] == p.lock_value(w.record(aid), seat)
    with pytest.raises(RuntimeErrorCode, match="REALTIME_REVOKED|STALE_CONTROLLER"):
        access.controller(old, fence, session)
    session.interrupt()
    assert owner.flush_terminal(fence).phase == "interrupted"
    assert w.store.records[p.lock_key("alice")] == {"activity_id": None}


def test_reconnect_while_paused_retains_pause_and_slot():
    env, old, session = departed()
    w, aid, _, clock, _, _, _, fence, _ = env
    session.pause(clock.now)
    reconnect(env, session, old.binding)
    assert session.phase == "paused"
    assert w.record(aid)["lifecycle"] == "running"
    assert w.store.records["activity_index_" + fence.room_id]["active"] == aid


@pytest.mark.parametrize(
    "case",
    [
        "expired",
        "not_disconnected",
        "old_lease",
        "other_actor",
        "revoked",
        "child",
        "lock",
        "wrong_scope",
    ],
)
def test_rejected_rebind_does_not_mutate_runtime_or_storage(case):
    env, old, session = departed()
    w, aid, _, clock, hub, meeting, _, _, _ = env
    uid, connection = "alice", "alice_two"
    if case == "expired":
        clock.now = 31 * SECOND
    elif case == "not_disconnected":
        session.controllers[0].disconnected_until = None
    elif case == "old_lease":
        meeting.people["alice"].connections["alice_one"] = hub.clock() + 90
    elif case == "other_actor":
        uid, connection = "carol", "carol_one"
    elif case == "revoked":
        w.denied.add("alice")
    elif case == "child":
        child = w.store.records[child_rooms.key(w.record(aid)["room_id"])]["rooms"][
            meeting.activity_space.id
        ]
        child["grants"].remove(p.public_id("alice"))
    elif case == "lock":
        w.store.records[p.lock_key("alice")] = {"activity_id": None}
    else:
        meeting.activity_space.activity_id = "different"
    before = deepcopy(w.store.records)
    with pytest.raises((RuntimeErrorCode, RoomError)):
        reconnect(env, session, old.binding, uid, connection)
    assert w.store.records == before
    assert session.phase == "running"
    assert session.controllers[0].binding == old.binding


def test_known_transaction_failure_preserves_grace():
    env, old, session = departed()
    w, _, _, _, _, _, _, _, _ = env
    original = w.store.run
    before = deepcopy(w.store.records)

    def reject(operation):
        def rolled_back(unit):
            operation(unit)
            from sameplace.rooms.service import require

            require(False, 409, "STALE_VERSION")

        return original(rolled_back)

    w.store.run = reject
    try:
        with pytest.raises(RoomError, match="STALE_VERSION"):
            reconnect(env, session, old.binding)
    finally:
        w.store.run = original
    assert w.store.records == before
    assert session.controllers[0].disconnected_until == 31 * SECOND


@pytest.mark.parametrize("case", ["lost_response", "scope_changed", "expired_after_commit"])
def test_uncertain_or_invalid_post_commit_stops_runtime(case):
    env, old, session = departed()
    w, aid, owner, clock, hub, _, _, fence, _ = env
    original = w.store.run

    def run(operation):
        result = original(operation)
        if w.record(aid)["seats"][0]["generation"] == 2:
            if case == "lost_response":
                raise OSError("response lost")
            if case == "scope_changed":
                hub.fence("friday")
            if case == "expired_after_commit":
                clock.now = 31 * SECOND
        return result

    w.store.run = run
    try:
        with pytest.raises((RuntimeErrorCode, RoomError, OSError)):
            reconnect(env, session, old.binding)
    finally:
        w.store.run = original
    assert w.record(aid)["seats"][0]["generation"] == 2
    assert session.phase == "interrupted"
    assert owner.flush_terminal(fence).phase == "interrupted"
    assert w.record(aid)["lifecycle"] == "abandoned"
    assert w.store.records[p.lock_key("alice")] == {"activity_id": None}
    assert "activity_result_" + aid not in w.store.records


def test_reconnect_requires_saved_access_not_permission_to_launch(monkeypatch):
    env, old, session = departed()
    w, _, _, _, _, _, _, _, _ = env
    authorize = w.host._access
    calls = []

    class ExistingOnly:
        def allows_new(self):
            raise AssertionError("reconnect is not a new launch")

    def saved_access(unit, room, uid, ref):
        authorize(unit, room, uid, ref)
        calls.append(uid)
        return ExistingOnly()

    monkeypatch.setattr(w.host, "_access", saved_access)
    assert reconnect(env, session, old.binding).binding == Binding(0, "alice_two", 2)
    assert calls == ["alice", "alice"]
