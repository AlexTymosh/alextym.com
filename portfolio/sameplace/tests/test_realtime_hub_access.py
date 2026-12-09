"""Actual Hub/ActivityHost fixture coverage; no provider or public socket."""

from dataclasses import replace

import pytest

from sameplace.activities import persistence as p
from sameplace.activities.realtime.hub_access import HubAccess, HubStartAuthorization, SECOND
from sameplace.activities.realtime.runtime import Binding, RuntimeErrorCode
from sameplace.activities.spaces import ActivitySpace
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError
from sameplace.social.hub import Hub, Meeting, Person

from test_realtime_start_owner import prepared


def setup(*, activate=True, mode="public_summary"):
    w, aid, owner, auth, clock = prepared(["Easy"])
    record = w.record(aid)
    record["spectator_mode"] = mode
    scope = auth()[2].scope_id
    hub = Hub(clock=lambda: clock.now / SECOND, wall=lambda: w.clock)
    meeting = Meeting(record["room_id"], id=record["meeting_id"])
    for uid in ("alice", "bob", "carol", "dave"):
        meeting.people[uid] = Person(
            p.public_id(uid),
            uid,
            "initials",
            connections={uid + "_one": 90.0, uid + "_two": 90.0},
        )
    space = ActivitySpace(
        meeting.id,
        record["module"],
        p.public_id("alice"),
        [p.public_id(uid) for uid in meeting.people],
        True,
        clock=hub.clock,
        activity_id=aid,
        space_id=scope,
    )
    space.joined.update(p.public_id(uid) for uid in ("bob", "carol"))
    meeting.activity_space = space
    hub.meetings["friday"] = meeting
    w.store.run(
        lambda unit: child_rooms.grant(unit, record["room_id"], scope, p.public_id("carol"))
    )
    start = HubStartAuthorization(hub, w.host, w.actor("alice"), "friday", "alice_one", aid)
    fence = owner.prepare(aid, record["revision"], "request_1", start.authorize)
    if activate:
        owner.confirm_and_activate(fence, start.live_check)
    access = HubAccess(hub, w.host, clock=clock)
    return w, aid, owner, clock, hub, meeting, start, fence, access


def issue(env, uid="alice", connection=None):
    w, _, _, _, _, _, _, fence, access = env
    return access.issue(w.actor(uid), "friday", connection or uid + "_one", fence)


def test_start_callbacks_use_actual_hub_and_durable_human_bindings():
    env = setup()
    w, aid, owner, _, _, _, _, fence, access = env
    grant = issue(env)
    assert w.record(aid)["lifecycle"] == "running"
    assert access.controller(grant, fence, owner.session(fence)) == Binding(0, "alice_one", 1)
    assert grant.organizer and grant.spectator_mode is None
    assert owner.session(fence).state.category == "mixed"


@pytest.mark.parametrize("mutation", ["global", "room", "activity", "scope", "busy", "lease"])
def test_start_rejects_changed_live_proof_before_commit(mutation):
    w, aid, owner, _, hub, meeting, start, fence, _ = setup(activate=False)
    if mutation == "global":
        hub.fence()
    elif mutation == "room":
        meeting.room_revision += 1
    elif mutation == "activity":
        meeting.activity_revision += 1
    elif mutation == "scope":
        meeting.activity_space.joined.remove(p.public_id("bob"))
    elif mutation == "busy":
        meeting.activity_space_mutating = True
    else:
        hub.leave("friday", "bob", "bob_one")
    with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
        owner.confirm_and_activate(fence, start.live_check)
    assert w.record(aid)["lifecycle"] == "ready"
    owner.cancel_prepared(fence)


def test_start_rechecks_hub_after_durable_commit():
    w, aid, owner, _, hub, _, start, fence, _ = setup(activate=False)
    original = w.store.run

    def run(operation):
        result = original(operation)
        if w.record(aid)["lifecycle"] == "running":
            hub.fence("friday")
        return result

    w.store.run = run
    try:
        with pytest.raises((RoomError, RuntimeErrorCode), match="RETRY_REALTIME"):
            owner.confirm_and_activate(fence, start.live_check)
    finally:
        w.store.run = original
    assert w.record(aid)["lifecycle"] == "running"
    with pytest.raises(RuntimeErrorCode, match="START_UNCONFIRMED"):
        owner.session(fence)
    owner.cancel_prepared(fence)
    assert w.record(aid)["lifecycle"] == "abandoned"


def test_observer_is_not_a_controller():
    env = setup()
    _, _, owner, _, _, _, _, fence, access = env
    grant = issue(env, "carol")
    assert grant.binding is None and grant.spectator_mode == "public_summary"
    with pytest.raises(RuntimeErrorCode, match="ACCESS_DENIED"):
        access.controller(grant, fence, owner.session(fence))


def test_social_only_spectator_cannot_receive_board_grant():
    env = setup(mode="social_only")
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        issue(env, "carol")


def test_wrong_tab_and_nonmember_rejected():
    env = setup()
    with pytest.raises(RoomError, match="CONTROLLER_STALE"):
        issue(env, "alice", "alice_two")
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        issue(env, "dave")


def test_durable_entitlement_child_and_lock_checked_on_issue():
    env = setup()
    w, aid, _, _, _, meeting, _, _, _ = env
    w.denied.add("carol")
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        issue(env, "carol")
    w.denied.clear()
    child = w.store.records[child_rooms.key(w.record(aid)["room_id"])]["rooms"][
        meeting.activity_space.id
    ]
    child["grants"].remove(p.public_id("carol"))
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        issue(env, "carol")
    w.store.records[p.lock_key("alice")] = {"activity_id": None}
    with pytest.raises(RoomError, match="CONTROLLER_STALE"):
        issue(env)


def test_issue_rejects_revocation_during_storage_read():
    env = setup()
    w, _, _, _, hub, _, _, _, _ = env
    original = w.store.run

    def run(operation):
        result = original(operation)
        hub.invalidate("friday", "alice")
        return result

    w.store.run = run
    try:
        with pytest.raises(RuntimeErrorCode, match="REALTIME_REVOKED"):
            issue(env)
    finally:
        w.store.run = original


@pytest.mark.parametrize(
    "mutation", ["global", "room", "activity", "scope", "busy", "lease", "expiry"]
)
def test_grant_revocation_is_local_without_storage_calls(mutation):
    env = setup()
    w, _, _, clock, hub, meeting, _, fence, access = env
    grant = issue(env)
    if mutation == "global":
        hub.fence()
    elif mutation == "room":
        meeting.room_revision += 1
    elif mutation == "activity":
        meeting.activity_revision += 1
    elif mutation == "scope":
        meeting.activity_space.joined.remove(p.public_id("alice"))
    elif mutation == "busy":
        meeting.activity_space_mutating = True
    elif mutation == "lease":
        hub.leave("friday", "alice", "alice_one")
    else:
        clock.now = 60 * SECOND
    original = w.store.run

    def forbidden(*args, **kwargs):
        raise AssertionError("storage read in local grant validation")

    w.store.run = forbidden
    try:
        with pytest.raises(
            RuntimeErrorCode, match="RETRY_REALTIME|REALTIME_REVOKED|AUTHORIZATION_EXPIRED"
        ):
            access.check(grant, fence)
    finally:
        w.store.run = original


def test_valid_controller_check_does_not_read_storage():
    env = setup()
    w, _, owner, _, _, _, _, fence, access = env
    grant = issue(env)
    original = w.store.run

    def forbidden(*args, **kwargs):
        raise AssertionError("storage read in local grant validation")

    w.store.run = forbidden
    try:
        assert access.controller(grant, fence, owner.session(fence)) == grant.binding
    finally:
        w.store.run = original


def test_stale_epoch_and_different_access_owner_rejected():
    env = setup()
    w, _, _, _, hub, _, _, fence, access = env
    grant = issue(env)
    with pytest.raises(RuntimeErrorCode, match="STALE_FENCE"):
        access.check(grant, replace(fence, epoch="other"))
    with pytest.raises(RuntimeErrorCode, match="STALE_FENCE"):
        HubAccess(hub, w.host).check(grant, fence)


def test_transport_departure_uses_grace_and_rejects_stale_ram_binding():
    env = setup()
    _, _, owner, clock, hub, _, _, fence, access = env
    grant = issue(env)
    session = owner.session(fence)
    assert access.disconnected(grant, fence, session) is False
    hub.leave("friday", "alice", "alice_one")
    clock.now = SECOND
    assert access.disconnected(grant, fence, session) is True
    assert session.controllers[0].disconnected_until == 31 * SECOND
    # Kernel-only rebind; durable generation handoff is a later gate.
    session.rebind(fence.epoch, grant.binding, Binding(0, "alice_two", 2), clock.now)
    assert access.disconnected(grant, fence, session) is False
    assert session.controllers[0].disconnected_until is None


def test_policy_invalidation_is_not_ordinary_disconnect():
    env = setup()
    _, _, owner, _, hub, _, _, fence, access = env
    grant = issue(env)
    hub.invalidate("friday", "alice")
    with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
        access.disconnected(grant, fence, owner.session(fence))
    assert owner.session(fence).controllers[0].disconnected_until is None


def test_fresh_grant_after_revision_requires_fresh_durable_authorization():
    env = setup()
    w, _, _, _, hub, _, _, fence, access = env
    original = issue(env)
    hub.fence("friday")
    with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
        access.check(original, fence)
    fresh = issue(env)
    assert fresh.stamp != original.stamp
    hub.fence("friday")
    w.denied.add("alice")
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        issue(env)


def test_viewer_scope_and_terminal_snapshot_denial():
    env = setup()
    _, _, owner, _, _, _, _, fence, access = env
    player = issue(env)
    spectator = issue(env, "carol")
    session = owner.session(fence)
    assert access.viewer(player, fence, session) == ("player", 0)
    assert access.viewer(spectator, fence, session) == ("spectator", "public_summary")
    session.interrupt()
    for grant in (player, spectator):
        with pytest.raises(RuntimeErrorCode, match="SESSION_TERMINAL"):
            access.viewer(grant, fence, session)
