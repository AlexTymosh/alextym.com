"""Use the real ActivityHost/MemoryStore and the existing MatchOwner fixture."""

from copy import deepcopy
import json

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.realtime.hub_access import SECOND
from sameplace.activities.realtime.policy_guard import policy_change_guard
from sameplace.activities.realtime.retirement import persist_retirement
from sameplace.activities.realtime.runtime import RuntimeErrorCode
from sameplace.rooms.service import RoomError

from test_realtime_match_owner import input_frame, running


def retire_bob(env, owner):
    _, _, _, clock, _, meeting, _, fence, _ = env
    meeting.activity_space.joined.remove(p.public_id("bob"))
    meeting.activity_revision += 1
    clock.now += SECOND // 10
    owner.pump(fence)


def test_dnf_releases_exact_lock_and_keeps_original_roster():
    env, owner, _ = running()
    w, aid, start, clock, hub, _, _, fence, _ = env
    old_seats = deepcopy(w.record(aid)["seats"])
    retire_bob(env, owner)
    record = w.record(aid)
    assert record["retired_seats"] == [old_seats[1]["seat_id"]]
    assert [s["uid"] for s in record["seats"]] == [s["uid"] for s in old_seats]
    assert record["seats"][1]["generation"] == old_seats[1]["generation"] + 1
    assert record["seats"][1]["connection"] is None
    assert w.store.records[p.lock_key("bob")] == {"activity_id": None}
    assert w.store.records[p.lock_key("alice")]["activity_id"] == aid
    # Force fresh durable authorization: a retired non-organizer no longer
    # needs a game controller lock or entitlement for this match to proceed.
    with policy_change_guard(hub):
        w.denied.add("bob")
    clock.now += SECOND
    owner.pump(fence)
    assert start.session(fence).phase == "running"


def test_eliminated_player_cannot_steer_but_can_observe_under_saved_policy():
    env, owner, _ = running()
    w, aid, start, clock, _, _, _, fence, _ = env
    old = owner.authorize(w.actor("bob"), "friday", "bob_one", fence)
    session = start.session(fence)
    session.state.boats[1].status = "eliminated"
    session._terminal()
    with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
        owner.submit(old, fence, input_frame(fence))
    clock.now += SECOND // 10
    owner.pump(fence)
    assert w.record(aid)["retired_seats"] == [w.record(aid)["seats"][1]["seat_id"]]
    fresh = owner.authorize(w.actor("bob"), "friday", "bob_one", fence)
    assert fresh.binding is None
    assert json.loads(owner.snapshot(fresh, fence).text)["role"] == "spectator"
    with pytest.raises(RuntimeErrorCode, match="ACCESS_DENIED"):
        owner.submit(fresh, fence, input_frame(fence))
    with pytest.raises(RuntimeErrorCode, match="RECONNECT_UNAVAILABLE"):
        owner.reconnect(w.actor("bob"), "friday", "bob_two", fence)


def test_retirement_replay_does_not_touch_another_activity_lock():
    env, owner, _ = running()
    w, aid, start, _, _, _, _, fence, _ = env
    retire_bob(env, owner)
    record = w.record(aid)
    w.store.run(lambda unit: unit.set(p.lock_key("bob"), {"activity_id": "other"}))
    before = deepcopy(w.store.records)
    session = start.session(fence)
    assert persist_retirement(
        w.host,
        fence,
        tuple(s["uid"] for s in record["seats"]),
        tuple(c.binding for c in session.controllers.values()),
        session.retired_indices(),
    )
    assert w.store.records == before


def test_cannot_reverse_retirement():
    env, owner, _ = running()
    w, aid, start, _, _, _, _, fence, _ = env
    retire_bob(env, owner)
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="CONTROLLER_STALE"):
        persist_retirement(
            w.host,
            fence,
            tuple(s["uid"] for s in w.record(aid)["seats"]),
            tuple(c.binding for c in start.session(fence).controllers.values()),
            frozenset(),
        )
    assert w.store.records == before


def test_retired_organizer_keeps_only_shared_administrative_lock():
    env, owner, _ = running()
    w, aid, start, clock, _, _, _, fence, _ = env
    session = start.session(fence)
    session.state.boats[0].status = "eliminated"
    session._terminal()
    clock.now += SECOND // 10
    owner.pump(fence)
    assert w.record(aid)["retired_seats"] == [w.record(aid)["seats"][0]["seat_id"]]
    assert w.store.records[p.lock_key("alice")]["activity_id"] == aid
    fresh = owner.authorize(w.actor("alice"), "friday", "alice_one", fence)
    assert fresh.organizer and fresh.binding is None
    owner.set_paused(fresh, fence, True)
    assert session.phase == "paused"


def test_same_tick_retirement_invalidates_queued_snapshot():
    env, owner, grant = running()
    _, _, start, clock, _, _, _, fence, _ = env
    owner.set_paused(grant, fence, True)
    packet = owner.snapshot(grant, fence)
    session = start.session(fence)
    session.state.boats[1].status = "eliminated"
    session._terminal()
    assert not owner.deliverable(packet, fence)
    clock.now += SECOND // 10
    owner.pump(fence)
    assert not owner.deliverable(packet, fence)
    replacement = owner.snapshot(
        grant, fence, last_tick=packet.tick, last_phase=packet.phase, last_retired=packet.retired
    )
    assert replacement is not None and replacement.tick == packet.tick


def test_terminal_retirement_persisted_before_result():
    env, owner, _ = running()
    w, aid, start, _, _, _, _, fence, _ = env
    session = start.session(fence)
    session.state.boats[1].status = "eliminated"
    session.state.finished = True
    session.state.reason = "time"
    session.state.winners = (0,)
    session._terminal()
    assert owner.flush(fence).phase == "completed"
    record = w.record(aid)
    assert record["retired_seats"] == [record["seats"][1]["seat_id"]]
    assert w.store.records[p.lock_key("bob")] == {"activity_id": None}
    assert w.store.records[p.lock_key("alice")] == {"activity_id": None}
    assert record["lifecycle"] == "completed"


def test_policy_guard_blocks_retirement_write():
    env, owner, _ = running()
    w, _, start, clock, hub, _, _, fence, _ = env
    session = start.session(fence)
    session.state.boats[1].status = "eliminated"
    session._terminal()
    before = deepcopy(w.store.records)
    with policy_change_guard(hub):
        clock.now += SECOND
        assert owner.pump(fence) is None
        assert w.store.records == before
    owner.pump(fence)
    assert w.store.records[p.lock_key("bob")] == {"activity_id": None}
