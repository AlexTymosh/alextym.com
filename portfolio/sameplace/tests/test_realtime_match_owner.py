"""Integrated match owner using the existing Hub and ActivityHost test fixture."""

import json
from copy import deepcopy

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.realtime.hub_access import SECOND
from sameplace.activities.realtime.match_owner import MatchOwner, parse_input
from sameplace.activities.realtime.policy_guard import policy_change_guard
from sameplace.activities.realtime.runtime import RuntimeErrorCode
from sameplace.rooms.service import RoomError

from test_realtime_hub_access import setup


def running(*, mode="public_summary"):
    env = setup(activate=False, mode=mode)
    w, _, start_owner, clock, hub, _, auth, fence, _ = env
    owner = MatchOwner(hub, start_owner)
    owner.activate(fence, auth)
    grant = owner.authorize(w.actor("alice"), "friday", "alice_one", fence)
    return env, owner, grant


def input_frame(fence, **changes):
    return {
        "type": "activity.realtime.input",
        "activity_id": fence.activity_id,
        "epoch": fence.epoch,
        "seq": 1,
        "payload": {"heading": 5, "boost": True},
        **changes,
    }


def test_full_pipeline_uses_no_storage_for_input_ticks_and_snapshot(monkeypatch):
    env, owner, grant = running()
    w, _, start_owner, clock, _, _, _, fence, _ = env
    before = deepcopy(w.store.records)

    def forbidden(*args, **kwargs):
        raise AssertionError("steady-state provider access")

    monkeypatch.setattr(w.store, "run", forbidden)
    owner.submit(grant, fence, input_frame(fence))
    clock.now = SECOND // 10
    assert owner.pump(fence).ticks == 3
    packet = owner.snapshot(grant, fence)
    frame = json.loads(packet.text)
    assert frame["tick"] == 3 and frame["ack"] == 1 and frame["generation"] == 1
    assert frame["seat"] == 0 and len(frame["projection"]["boats"]) == 3
    assert owner.deliverable(packet, fence)
    assert owner.snapshot(grant, fence, last_tick=3, last_phase="running") is None
    assert w.store.records == before
    assert start_owner.session(fence).ticks == 3


@pytest.mark.parametrize(
    "changes",
    [
        {"seq": True},
        {"seq": -1},
        {"seq": 2**53},
        {"epoch": "other"},
        {"seat": 1},
        {"activity_id": "other"},
        {"payload": []},
        {"payload": {"heading": "x" * 600}},
        {"payload": {"heading": float("nan")}},
    ],
)
def test_invalid_wire_envelope(changes):
    from sameplace.activities.realtime.lifecycle import Fence

    fence = Fence("activity", "room", "meeting", "process", "epoch", "request")
    with pytest.raises(RuntimeErrorCode, match="INVALID_FRAME"):
        parse_input(input_frame(fence, **changes), fence)


@pytest.mark.parametrize(
    "payload",
    [
        {"heading": True, "boost": False},
        {"heading": 16, "boost": False},
        {"heading": 5, "boost": 1},
        {"heading": 5},
        {"heading": 5, "boost": False, "seat": 1},
    ],
)
def test_invalid_module_payload_does_not_consume_sequence(payload):
    env, owner, grant = running()
    _, _, start_owner, _, _, _, _, fence, _ = env
    with pytest.raises(RuntimeErrorCode, match="INVALID_INPUT"):
        owner.submit(grant, fence, input_frame(fence, payload=payload))
    assert start_owner.session(fence).controllers[0].received == -1


def test_spectator_summary_never_contains_full_board():
    env, owner, _ = running()
    w, _, _, _, _, _, _, fence, _ = env
    grant = owner.authorize(w.actor("carol"), "friday", "carol_one", fence)
    frame = json.loads(owner.snapshot(grant, fence).text)
    assert frame["role"] == "spectator"
    assert set(frame["projection"]) == {"tick", "remaining_ticks", "areas", "boats"}
    assert "seat" not in frame and "ack" not in frame
    assert all(set(b) == {"seat", "status", "kills"} for b in frame["projection"]["boats"])
    with pytest.raises(RuntimeErrorCode, match="ACCESS_DENIED"):
        owner.submit(grant, fence, input_frame(fence))


def test_public_board_spectator_receives_board_but_not_controller():
    env, owner, _ = running(mode="public_board")
    w, _, _, _, _, _, _, fence, _ = env
    grant = owner.authorize(w.actor("carol"), "friday", "carol_one", fence)
    frame = json.loads(owner.snapshot(grant, fence).text)
    assert "owners" in frame["projection"] and "generation" not in frame
    assert "seed" not in frame["projection"]


def test_policy_guard_stops_ticks_and_invalidates_pending_delivery():
    env, owner, grant = running()
    w, _, start_owner, clock, hub, _, _, fence, _ = env
    packet = owner.snapshot(grant, fence)
    owner.submit(grant, fence, input_frame(fence))
    with policy_change_guard(hub):
        clock.now = SECOND
        assert owner.pump(fence) is None
        assert not owner.deliverable(packet, fence)
        with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
            owner.submit(grant, fence, input_frame(fence, seq=2))
    clock.now = 2 * SECOND
    assert owner.pump(fence).ticks == 0  # no catch-up after policy hold
    assert start_owner.session(fence).controllers[0].pending is None
    new = owner.authorize(w.actor("alice"), "friday", "alice_one", fence)
    assert new.stamp != grant.stamp
    clock.now += SECOND // 10
    assert owner.pump(fence).ticks == 3


def test_durable_revocation_interrupts_and_releases_locks():
    env, owner, grant = running()
    w, aid, _, clock, hub, _, _, fence, _ = env
    packet = owner.snapshot(grant, fence)
    with policy_change_guard(hub):
        w.denied.add("bob")
    clock.now = SECOND
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        owner.pump(fence)
    assert not owner.deliverable(packet, fence)
    assert owner.flush(fence).phase == "interrupted"
    assert w.record(aid)["lifecycle"] == "abandoned"
    assert w.store.records[p.lock_key("alice")] == {"activity_id": None}
    assert "activity_result_" + aid not in w.store.records
    with pytest.raises(RuntimeErrorCode, match="STALE_FENCE"):
        owner.submit(grant, fence, input_frame(fence))


def test_reconnect_keeps_physics_and_rejects_old_packet():
    env, owner, grant = running()
    w, aid, start_owner, clock, hub, _, _, fence, _ = env
    packet = owner.snapshot(grant, fence)
    hub.leave("friday", "alice", "alice_one")
    clock.now = SECOND // 10
    owner.pump(fence)
    session = start_owner.session(fence)
    assert session.controllers[0].disconnected_until == clock.now + 30 * SECOND
    before = session.snapshot()
    replacement = owner.reconnect(w.actor("alice"), "friday", "alice_two", fence)
    assert replacement.binding.generation == 2
    assert session.snapshot() == before
    assert w.record(aid)["seats"][0]["connection"] == "alice_two"
    assert not owner.deliverable(packet, fence)
    owner.submit(replacement, fence, input_frame(fence))


def test_organizer_pause_holds_slot_and_game_clock():
    env, owner, grant = running()
    w, aid, start_owner, clock, _, _, _, fence, _ = env
    other = owner.authorize(w.actor("bob"), "friday", "bob_one", fence)
    with pytest.raises(RuntimeErrorCode, match="ACCESS_DENIED"):
        owner.set_paused(other, fence, True)
    owner.set_paused(grant, fence, True)
    clock.now = 2 * SECOND
    assert owner.pump(fence).ticks == 0
    assert start_owner.session(fence).phase == "paused"
    assert w.record(aid)["lifecycle"] == "running"
    owner.set_paused(grant, fence, False)
    clock.now += SECOND // 10
    assert owner.pump(fence).ticks == 3


def test_expired_grant_cannot_deliver_until_renewed():
    env, owner, grant = running()
    w, _, _, clock, _, _, _, fence, _ = env
    packet = owner.snapshot(grant, fence)
    clock.now = 60 * SECOND
    assert not owner.deliverable(packet, fence)
    owner.pump(fence)
    fresh = owner.authorize(w.actor("alice"), "friday", "alice_one", fence)
    assert owner.deliverable(owner.snapshot(fresh, fence), fence)


def test_explicit_space_departure_retires_human_not_transport_grace():
    env, owner, _ = running()
    _, _, start_owner, clock, _, meeting, _, fence, _ = env
    meeting.activity_space.joined.remove(p.public_id("bob"))
    meeting.activity_revision += 1
    clock.now = SECOND // 10
    owner.pump(fence)
    session = start_owner.session(fence)
    assert session.controllers[1].retired
    assert session.state.boats[1].status == "dnf"


def test_terminal_flush_is_retryable_and_removes_ram(monkeypatch):
    env, owner, _ = running()
    w, aid, start_owner, _, _, _, _, fence, _ = env
    start_owner.session(fence).interrupt()
    original = w.store.run

    def failure(*args):
        raise OSError("store unavailable")

    monkeypatch.setattr(w.store, "run", failure)
    with pytest.raises(OSError):
        owner.flush(fence)
    assert aid in owner.matches
    monkeypatch.setattr(w.store, "run", original)
    assert owner.flush(fence).phase == "interrupted"
    assert aid not in owner.matches


def test_scheduler_flush_retry_has_backoff_and_releases_capacity(monkeypatch):
    env, owner, _ = running()
    w, aid, start_owner, clock, _, _, _, fence, _ = env
    start_owner.session(fence).interrupt()
    original = w.store.run
    attempts = []

    def unavailable(*args):
        attempts.append(clock.now)
        raise OSError("store unavailable")

    monkeypatch.setattr(w.store, "run", unavailable)
    assert owner.step().failures == 1
    assert owner.step().failures == 0
    clock.now = SECOND // 2
    assert owner.step().failures == 0 and len(attempts) == 1
    clock.now = SECOND
    assert owner.step().failures == 1 and len(attempts) == 2
    monkeypatch.setattr(w.store, "run", original)
    clock.now = 3 * SECOND
    assert owner.step().finalized == ((aid, "interrupted"),)
    assert owner.matches == {}


def test_terminal_race_accepts_exact_durable_interruption_without_rewrite():
    from sameplace.activities.realtime.host_lifecycle import interrupt_marked

    env, owner, _ = running()
    w, aid, start_owner, _, _, _, _, fence, _ = env
    session = start_owner.session(fence)
    session.state.finished = True
    session.state.reason = "time"
    session.state.winners = (0,)
    session._terminal()

    def interrupt(unit):
        record = p.activity(unit, fence.room_id, aid)
        index = p.index(unit, fence.room_id)
        record["revision"] += 1
        assert interrupt_marked(w.host, unit, record, index, w.host.now())
        p.save_activity(unit, record)

    w.store.run(interrupt)
    before = deepcopy(w.store.records)
    assert owner.flush(fence).phase == "interrupted"
    assert w.store.records == before
    assert owner.matches == {}


def test_start_prepares_and_activates_via_one_owner():
    env = setup(activate=False)
    w, aid, start_owner, _, hub, _, _, fence, _ = env
    start_owner.cancel_prepared(fence)
    owner = MatchOwner(hub, start_owner)
    new_fence = owner.start(
        w.actor("alice"), "friday", "alice_one", aid, w.record(aid)["revision"], "second_request"
    )
    assert new_fence != fence and new_fence.activity_id == aid
    assert w.record(aid)["lifecycle"] == "running"
    assert owner.authorize(w.actor("alice"), "friday", "alice_one", new_fence).binding.seat == 0
