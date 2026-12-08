"""Realtime organizer policy and real ActivityHost/Hub integration."""

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.realtime.departures import record_departure
from sameplace.activities.realtime.hub_access import SECOND
from sameplace.activities.realtime.organizer import continuity, transfer_organizer
from sameplace.activities.realtime.policy_guard import policy_change_guard
from sameplace.activities.realtime.runtime import RuntimeErrorCode
from sameplace.rooms.service import RoomError

from test_realtime_match_owner import running


@pytest.mark.parametrize("elapsed", [0, 30 * SECOND - 1])
def test_policy_waits_for_transient_disconnect(elapsed):
    assert continuity(
        elapsed, 0, available=False, confirmed=False, candidates=("b",), paused=True
    ) == (0, None, False)


def test_policy_transfers_at_deadline_and_on_confirmed_leave():
    assert continuity(
        30 * SECOND, 0, available=False, confirmed=False, candidates=("b",), paused=True
    ) == (0, "b", False)
    assert continuity(
        1, None, available=False, confirmed=True, candidates=("b", "c"), paused=False
    ) == (1, "b", False)


def test_policy_resume_only_orphan_pause_and_reset_on_return():
    assert continuity(
        30 * SECOND, 0, available=False, confirmed=False, candidates=(), paused=True
    ) == (0, None, True)
    assert continuity(
        30 * SECOND, 0, available=False, confirmed=False, candidates=(), paused=False
    ) == (0, None, False)
    assert continuity(
        SECOND, 0, available=True, confirmed=False, candidates=("b",), paused=True
    ) == (None, None, False)


def departure(env):
    _, aid, _, _, hub, meeting, _, _, _ = env
    with hub.lock:
        meeting.realtime_scope = (aid, frozenset(map(p.public_id, ("alice", "bob"))))
        meeting.activity_space.joined.remove(p.public_id("alice"))
        record_departure(meeting, p.public_id("alice"))
        meeting.activity_revision += 1


def test_confirmed_departure_transfers_to_authorized_controller():
    env, owner, old = running()
    w, aid, start, clock, _, meeting, _, fence, _ = env
    packet = owner.snapshot(old, fence)
    departure(env)
    clock.now = SECOND // 10
    owner.pump(fence)
    assert w.record(aid)["organizer"] == "bob"
    assert w.store.records[p.lock_key("alice")] == {"activity_id": None}
    assert start.session(fence).controllers[0].retired
    assert not owner.deliverable(packet, fence)
    owner.pump(fence)  # refresh after committed transfer
    new = owner.authorize(w.actor("bob"), "friday", "bob_one", fence)
    assert new.organizer
    owner.set_paused(new, fence, True)
    meeting.activity_space.joined.add(p.public_id("alice"))
    meeting.activity_revision += 1
    owner.pump(fence)
    returned = owner.authorize(w.actor("alice"), "friday", "alice_one", fence)
    assert not returned.organizer
    room = w.store.records["room_" + w.record(aid)["room_id"]]
    assert not w.host._summary(room, w.actor("alice"), w.record(aid)).can_organize
    assert w.host._summary(room, w.actor("bob"), w.record(aid)).can_organize
    with pytest.raises(RuntimeErrorCode, match="ACCESS_DENIED"):
        owner.set_paused(returned, fence, False)
    assert start.session(fence).phase == "paused"


def test_orphan_pause_resumes_without_promoting_unprivileged_player():
    env, owner, old = running()
    w, aid, start, clock, hub, _, _, fence, _ = env
    owner.set_paused(old, fence, True)
    with policy_change_guard(hub):
        w.store.records["room_" + w.record(aid)["room_id"]]["members"]["bob"]["roles"] = []
    departure(env)
    clock.now = SECOND
    owner.pump(fence)
    assert start.session(fence).phase == "paused"
    clock.now = 31 * SECOND - 1
    owner.pump(fence)
    assert start.session(fence).phase == "paused"
    clock.now = 31 * SECOND
    owner.pump(fence)
    assert start.session(fence).phase == "running"
    assert w.record(aid)["organizer"] == "alice"
    assert start.session(fence).ticks == 0
    other = owner.authorize(w.actor("bob"), "friday", "bob_one", fence)
    with pytest.raises(RuntimeErrorCode, match="ACCESS_DENIED"):
        owner.set_paused(other, fence, True)
    clock.now += SECOND // 10
    assert owner.pump(fence).ticks == 3


def test_transport_disconnect_keeps_game_running_and_no_early_transfer():
    env, owner, _ = running()
    w, aid, start, clock, hub, _, _, fence, _ = env
    # Keep the person's second tab alive; the exact controller can reconnect.
    hub.leave("friday", "alice", "alice_one")
    clock.now = SECOND
    owner.pump(fence)
    assert w.record(aid)["organizer"] == "alice"
    assert start.session(fence).phase == "running"
    assert start.session(fence).controllers[0].disconnected_until == 31 * SECOND
    new = owner.reconnect(w.actor("alice"), "friday", "alice_two", fence)
    owner.pump(fence)
    assert new.organizer and w.record(aid)["organizer"] == "alice"


def test_transport_disconnect_handoff_at_grace_deadline():
    env, owner, _ = running()
    w, aid, start, clock, hub, _, _, fence, _ = env
    hub.leave("friday", "alice", "alice_one")
    clock.now = SECOND
    owner.pump(fence)
    clock.now = 31 * SECOND - 1
    owner.pump(fence)
    assert w.record(aid)["organizer"] == "alice"
    clock.now = 31 * SECOND
    owner.pump(fence)
    assert w.record(aid)["organizer"] == "bob"
    assert start.session(fence).controllers[0].retired
    assert start.session(fence).controllers[0].retired_by_departure
    assert start.session(fence).phase == "running"
    assert hub.alive("friday", "alice", "alice_two")
    assert w.store.records[p.lock_key("alice")] == {"activity_id": None}
    owner.pump(fence)
    fresh = owner.authorize(w.actor("alice"), "friday", "alice_two", fence)
    assert fresh.binding is None and not fresh.organizer
    with pytest.raises(RuntimeErrorCode, match="ACCESS_DENIED"):
        owner.set_paused(fresh, fence, True)


def test_expired_organizer_with_second_tab_cannot_keep_orphan_pause():
    env, owner, old = running()
    w, aid, start, clock, hub, _, _, fence, _ = env
    owner.set_paused(old, fence, True)
    with policy_change_guard(hub):
        w.store.records["room_" + w.record(aid)["room_id"]]["members"]["bob"]["roles"] = []
    hub.leave("friday", "alice", "alice_one")
    clock.now = SECOND
    owner.pump(fence)
    clock.now = 31 * SECOND
    owner.pump(fence)
    session = start.session(fence)
    assert session.phase == "running" and session.ticks == 0
    assert session.controllers[0].retired_by_departure
    assert hub.alive("friday", "alice", "alice_two")
    assert w.record(aid)["organizer"] == "alice"  # no authorized successor
    fresh = owner.authorize(w.actor("alice"), "friday", "alice_two", fence)
    with pytest.raises(RuntimeErrorCode, match="ACCESS_DENIED"):
        owner.set_paused(fresh, fence, True)
    clock.now += SECOND // 10
    assert owner.pump(fence).ticks == 3


def test_eliminated_present_organizer_keeps_administration():
    env, owner, _ = running()
    w, aid, start, clock, _, _, _, fence, _ = env
    session = start.session(fence)
    session.state.boats[0].status = "eliminated"
    session._terminal()
    clock.now += SECOND // 10
    owner.pump(fence)
    assert session.controllers[0].retired
    assert not session.controllers[0].retired_by_departure
    assert w.record(aid)["organizer"] == "alice"
    fresh = owner.authorize(w.actor("alice"), "friday", "alice_one", fence)
    assert fresh.organizer and fresh.binding is None
    owner.set_paused(fresh, fence, True)
    assert session.phase == "paused"


def test_transfer_transaction_rejects_revoked_role_without_writing():
    env, _, _ = running()
    w, aid, start, _, hub, meeting, _, fence, _ = env
    with policy_change_guard(hub):
        w.store.records["room_" + w.record(aid)["room_id"]]["members"]["bob"]["roles"] = []
    revision = w.record(aid)["revision"]
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        transfer_organizer(
            w.host,
            fence,
            "friday",
            w.actor("alice"),
            meeting.activity_space.id,
            "alice",
            "bob",
            start.session(fence).controllers[1].binding,
        )
    assert w.record(aid)["organizer"] == "alice"
    assert w.record(aid)["revision"] == revision
    assert w.store.records[p.lock_key("alice")]["activity_id"] == aid
