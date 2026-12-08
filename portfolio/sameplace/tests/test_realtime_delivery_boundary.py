"""MatchOwner regression tests using the real Hub/MemoryStore fixture."""

from dataclasses import replace

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.realtime.departures import record_departure, reset_departures
from sameplace.activities.realtime.hub_access import SECOND
from sameplace.activities.realtime.runtime import RuntimeErrorCode

from test_realtime_match_owner import running


def test_one_tick_newer_packet_is_deliverable_without_provider_io(monkeypatch):
    env, owner, grant = running()
    w, _, _, clock, _, _, _, fence, _ = env
    packet = owner.snapshot(grant, fence)

    def forbidden(*args, **kwargs):
        pytest.fail("Fresh delivery must not perform provider I/O")

    monkeypatch.setattr(w.store, "run", forbidden)
    clock.now = (SECOND + 29) // 30
    owner.pump(fence)
    assert owner.deliverable(packet, fence)
    clock.now = SECOND // 10
    owner.pump(fence)
    assert not owner.deliverable(packet, fence)


def test_old_wall_time_rejected_even_when_paused_and_tick_unchanged():
    env, owner, grant = running()
    _, _, _, clock, _, _, _, fence, _ = env
    owner.set_paused(grant, fence, True)
    packet = owner.snapshot(grant, fence)
    clock.now = SECOND // 10 + 1
    assert not owner.deliverable(packet, fence)


def test_pause_resume_cycle_invalidates_packet_at_identical_tick():
    env, owner, grant = running()
    _, _, _, _, _, _, _, fence, _ = env
    packet = owner.snapshot(grant, fence)
    owner.set_paused(grant, fence, True)
    owner.set_paused(grant, fence, False)
    assert not owner.deliverable(packet, fence)
    assert owner.deliverable(owner.snapshot(grant, fence), fence)


def test_future_internal_packet_rejected():
    env, owner, grant = running()
    _, _, _, _, _, _, _, fence, _ = env
    packet = owner.snapshot(grant, fence)
    assert not owner.deliverable(replace(packet, tick=packet.tick + 1), fence)
    assert not owner.deliverable(replace(packet, created_ns=packet.created_ns + 1), fence)


def pin(env):
    _, aid, _, _, _, meeting, _, _, _ = env
    meeting.realtime_scope = (aid, frozenset(map(p.public_id, ("alice", "bob"))))
    reset_departures(meeting, aid)
    return meeting


def test_quick_reentry_cannot_reauthorize_original_seat_before_retirement():
    env, owner, _ = running()
    w, aid, start, clock, _, _, _, fence, _ = env
    meeting = pin(env)
    bob = p.public_id("bob")
    old = owner.authorize(w.actor("bob"), "friday", "bob_one", fence)
    packet = owner.snapshot(old, fence)
    meeting.activity_space.joined.remove(bob)
    record_departure(meeting, bob)
    meeting.activity_space.joined.add(bob)
    meeting.activity_revision += 2
    assert not owner.deliverable(packet, fence)
    with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
        owner.authorize(w.actor("bob"), "friday", "bob_one", fence)
    clock.now = SECOND // 10
    owner.pump(fence)
    assert start.session(fence).state.boats[1].status == "dnf"
    assert start.session(fence).phase == "running"
    assert w.store.records[p.lock_key("bob")] == {"activity_id": None}
    assert w.record(aid)["retired_seats"] == [w.record(aid)["seats"][1]["seat_id"]]
    observer = owner.authorize(w.actor("bob"), "friday", "bob_one", fence)
    assert observer.binding is None


def test_confirmed_departure_of_disconnected_controller_beats_rebind():
    env, owner, _ = running()
    w, _, start, clock, hub, _, _, fence, _ = env
    meeting = pin(env)
    hub.leave("friday", "bob", "bob_one")
    clock.now = SECOND // 10
    owner.pump(fence)
    session = start.session(fence)
    assert session.controllers[1].disconnected_until is not None
    bob = p.public_id("bob")
    meeting.activity_space.joined.remove(bob)
    record_departure(meeting, bob)
    meeting.activity_space.joined.add(bob)
    meeting.activity_revision += 2
    with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
        owner.reconnect(w.actor("bob"), "friday", "bob_two", fence)
    clock.now += SECOND // 10
    owner.pump(fence)
    assert session.controllers[1].retired
    assert session.state.boats[1].status == "dnf"
    assert session.phase == "running"
    assert w.store.records[p.lock_key("bob")] == {"activity_id": None}
