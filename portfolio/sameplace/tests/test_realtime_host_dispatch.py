"""Actual ActivityHost paths must not treat RAM matches as tabletop games."""

from copy import deepcopy

import pytest

from sameplace.activities import persistence as p
from sameplace.activities.realtime.lifecycle import Terminal
from sameplace.activities.realtime.runtime import RuntimeErrorCode
from sameplace.rooms.service import RoomError

from test_activity_host import World
from test_realtime_host_lifecycle import completed, prepared


def assert_interrupted(w, fence, prior_revision):
    record = w.record(fence.activity_id)
    assert record["revision"] == prior_revision + 1
    assert record["lifecycle"] == "abandoned"
    assert record["state_revision"] is None
    assert record["realtime_marker"]["terminal"] == Terminal("interrupted").record()
    assert w.store.records["activity_index_" + fence.room_id]["active"] is None
    assert all(
        w.store.records[p.lock_key(uid)] == {"activity_id": None} for uid in ("alice", "bob")
    )
    assert "activity_result_" + fence.activity_id not in w.store.records


def test_tabletop_start_cannot_activate_realtime_lobby():
    w, fence, _, _ = prepared()
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="REALTIME_RUNTIME_REQUIRED"):
        w.intent(fence.activity_id, "alice", "start")
    assert w.store.records == before


def test_transport_departure_does_not_release_realtime_slot():
    w, fence, port, _ = prepared()
    port.begin(fence)
    before = deepcopy(w.store.records)
    assert not w.host.interrupt_meeting(fence.room_id, fence.meeting_id, {"alice"})
    assert w.host.reconcile(w.actor("alice"), "friday", w.proof("alice", people=("alice",))) is None
    assert w.store.records == before


def test_tabletop_intent_and_command_fail_closed_for_running_realtime():
    w, fence, port, _ = prepared()
    port.begin(fence)
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="REALTIME_RUNTIME_REQUIRED"):
        w.intent(fence.activity_id, "alice", "pause_propose")
    with pytest.raises(RoomError, match="REALTIME_RUNTIME_REQUIRED"):
        w.move(fence.activity_id, "alice")
    assert w.store.records == before


def test_restart_recovery_releases_exact_locks_without_paused_snapshot():
    w, fence, port, _ = prepared()
    port.begin(fence)
    previous = w.record(fence.activity_id)["revision"]
    w.host.process_id = "process_two"
    w.store.records[p.RUNTIME_GENERATION_KEY] = {"process_id": w.host.process_id}
    assert w.host.reconcile(w.actor("alice"), "friday", w.proof("alice")) == fence.activity_id
    assert_interrupted(w, fence, previous)


def test_entitlement_revocation_interrupts_and_terminal_replay_is_exact():
    w, fence, port, _ = prepared()
    port.begin(fence)
    previous = w.record(fence.activity_id)["revision"]
    w.denied.add("bob")
    assert w.host.reconcile(w.actor("alice"), "friday", w.proof("alice")) == fence.activity_id
    assert_interrupted(w, fence, previous)
    before = deepcopy(w.store.records)
    port.finish(fence, Terminal("interrupted"))
    with pytest.raises(RuntimeErrorCode, match="TERMINAL_CONFLICT"):
        port.finish(fence, completed())
    assert w.store.records == before


def test_room_policy_mutation_interrupts_in_same_transaction():
    w, fence, port, _ = prepared()
    port.begin(fence)
    previous = w.record(fence.activity_id)["revision"]

    def revoke(unit):
        room = unit.get("room_" + fence.room_id)
        room["members"]["bob"]["status"] = "blocked"
        assert w.host.fence_room_change(unit, room)
        unit.set("room_" + fence.room_id, room)

    w.store.run(revoke)
    assert_interrupted(w, fence, previous)
    assert w.store.records["room_" + fence.room_id]["members"]["bob"]["status"] == "blocked"


def test_turn_based_departure_preserves_existing_pause_semantics():
    w = World()
    aid = w.start()
    record = w.record(aid)
    assert w.host.interrupt_meeting(record["room_id"], record["meeting_id"], {"alice"})
    assert w.record(aid)["lifecycle"] == "paused"
    assert "realtime_marker" not in w.record(aid)


def test_host_interrupt_helper_uses_existing_terminal_transaction():
    from sameplace.activities.realtime.host_lifecycle import interrupt_marked

    w, fence, port, _ = prepared()
    port.begin(fence)
    previous = w.record(fence.activity_id)["revision"]

    def interrupt(unit):
        record = p.activity(unit, fence.room_id, fence.activity_id)
        index = p.index(unit, fence.room_id)
        record["revision"] += 1
        assert interrupt_marked(w.host, unit, record, index, w.host.now())
        p.save_activity(unit, record)

    w.store.run(interrupt)
    assert_interrupted(w, fence, previous)
    before = deepcopy(w.store.records)
    port.finish(fence, Terminal("interrupted"))
    assert w.store.records == before
