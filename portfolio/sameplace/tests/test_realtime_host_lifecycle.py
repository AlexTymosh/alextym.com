"""Actual ActivityHost + MemoryStore: internal realtime transaction boundaries."""

from copy import deepcopy
from dataclasses import replace

import pytest

from sameplace.activities import persistence as p
from sameplace.activities.realtime.host_lifecycle import (
    HostLifecyclePort,
    StartPlan,
    recover_old_process,
)
from sameplace.activities.realtime.lifecycle import Fence, Terminal, encode_result
from sameplace.activities.realtime.runtime import RuntimeErrorCode
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError

from test_activity_host import World
from test_activity_sdk_contract import FixtureModule


class RealtimeFixture(FixtureModule):
    supports_realtime_lifecycle = True

    def manifest(self):
        value = super().manifest()
        value.kind = "realtime"
        return value


def prepared(module=None):
    world = World(module=module or RealtimeFixture())
    aid = world.create()
    world.ready(aid)
    record = world.record(aid)
    rid = record["room_id"]
    scope = "child_fixture"
    uids = ("alice", "bob")
    world.store.run(
        lambda unit: child_rooms.create(
            unit,
            rid,
            scope,
            record["module"],
            p.public_id("alice"),
            [p.public_id(uid) for uid in uids],
            True,
            aid,
        )
    )
    world.store.records[p.RUNTIME_GENERATION_KEY] = {"process_id": world.host.process_id}
    fence = Fence(aid, rid, record["meeting_id"], record["process_id"], "epoch_1", "request_1")
    plan = StartPlan.from_record(record, scope)

    def authorize(uid="alice", people=uids):
        proof = replace(
            world.proof(uid, people=people),
            scope_members=uids,
            scope_id=scope,
            scope_activity=aid,
        )
        return world.actor(uid), "friday", proof

    port = HostLifecyclePort(world.host, fence, plan, authorize)
    return world, fence, port, authorize


def completed():
    return Terminal("completed", encode_result({"score": 2, "winners": [0]}))


def test_start_and_finish_use_existing_records_and_exact_locks():
    w, f, port, _ = prepared()
    port.begin(f)
    record = w.record(f.activity_id)
    assert record["lifecycle"] == "running" and record["state_revision"] is None
    assert record["realtime_marker"]["terminal"] is None
    for seat in record["seats"]:
        assert w.store.records[p.lock_key(seat["uid"])] == p.lock_value(record, seat)
    before = deepcopy(w.store.records)
    port.begin(f)
    assert w.store.records == before
    port.finish(f, completed())
    record = w.record(f.activity_id)
    assert record["lifecycle"] == "completed" and record["result_available"]
    assert w.store.records["activity_index_" + f.room_id]["active"] is None
    assert f.activity_id not in w.store.records["activity_index_" + f.room_id]["unfinished"]
    assert all(
        w.store.records[p.lock_key(uid)] == {"activity_id": None} for uid in ("alice", "bob")
    )
    assert "activity_result_" + f.activity_id in w.store.records
    assert not any(key.startswith("activity_rank_") for key in w.store.records)
    before = deepcopy(w.store.records)
    port.finish(f, completed())
    assert w.store.records == before
    with pytest.raises(RuntimeErrorCode, match="TERMINAL_CONFLICT"):
        port.finish(f, Terminal("interrupted"))
    assert w.store.records == before


@pytest.mark.parametrize(
    "fault",
    ["scope", "actor", "missing", "entitlement", "revision", "lock", "epoch", "grant", "config"],
)
def test_denied_start_is_atomic(fault):
    w, f, port, auth = prepared()
    if fault == "scope":
        a, slug, proof = auth()
        port.authorize = lambda: (a, slug, replace(proof, scope_id="wrong_scope"))
    elif fault == "actor":
        port.authorize = lambda: auth("bob")
    elif fault == "missing":
        port.authorize = lambda: auth(people=("alice",))
    elif fault == "entitlement":
        w.denied.add("bob")
    elif fault == "revision":
        w.record(f.activity_id)["revision"] += 1
    elif fault == "lock":
        w.store.records[p.lock_key("bob")] = {"activity_id": "another_game"}
    elif fault == "epoch":
        w.store.records[p.RUNTIME_GENERATION_KEY] = {"process_id": "other_process"}
    elif fault == "grant":
        w.store.records[child_rooms.key(f.room_id)]["rooms"][port.plan.scope_id]["grants"] = [
            p.public_id("alice")
        ]
    elif fault == "config":
        w.record(f.activity_id)["config_json"] = '{"limit":4}'
    before = deepcopy(w.store.records)
    with pytest.raises((RoomError, RuntimeErrorCode)):
        port.begin(f)
    assert w.store.records == before


def test_tabletop_cannot_use_realtime_port():
    w, f, port, _ = prepared(FixtureModule())
    with pytest.raises(RoomError, match="NOT_SUPPORTED"):
        port.begin(f)
    assert w.record(f.activity_id)["lifecycle"] == "ready"


def test_wrong_lock_prevents_partial_finish():
    w, f, port, _ = prepared()
    port.begin(f)
    w.store.records[p.lock_key("bob")] = {"activity_id": "new_game"}
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="CONTROLLER_STALE"):
        port.finish(f, completed())
    assert w.store.records == before


def test_lost_response_after_commit_can_replay():
    w, f, port, _ = prepared()
    run = w.store.run

    def lost(operation):
        run(operation)
        raise TimeoutError("lost response")

    w.store.run = lost
    with pytest.raises(TimeoutError):
        port.begin(f)
    w.store.run = run
    port.begin(f)
    w.store.run = lost
    with pytest.raises(TimeoutError):
        port.finish(f, completed())
    w.store.run = run
    port.finish(f, completed())
    assert w.record(f.activity_id)["lifecycle"] == "completed"


def test_cancel_before_commit_preserves_lobby_and_after_commit_interrupts():
    w, f, port, _ = prepared()
    before = deepcopy(w.store.records)
    port.cancel_start(f)
    assert w.store.records == before
    port.begin(f)
    port.cancel_start(f)
    assert w.record(f.activity_id)["lifecycle"] == "abandoned"
    assert "activity_result_" + f.activity_id not in w.store.records
    before = deepcopy(w.store.records)
    port.cancel_start(f)
    assert w.store.records == before


@pytest.mark.parametrize("finish_first", [False, True])
def test_restart_never_recreates_or_overwrites_result(finish_first):
    w, f, port, _ = prepared()
    port.begin(f)
    if finish_first:
        port.finish(f, completed())
    w.host.process_id = "new_process"
    w.store.records[p.RUNTIME_GENERATION_KEY] = {"process_id": "new_process"}
    assert recover_old_process(w.host, f) is not finish_first
    assert w.record(f.activity_id)["lifecycle"] == ("completed" if finish_first else "abandoned")
    before = deepcopy(w.store.records)
    assert recover_old_process(w.host, f) is False
    with pytest.raises(RoomError, match="ACTIVITY_RUNTIME_FENCED"):
        port.finish(f, completed())
    assert w.store.records == before


def test_corrupt_result_replay_fails_closed():
    w, f, port, _ = prepared()
    port.begin(f)
    port.finish(f, completed())
    w.store.records["activity_result_" + f.activity_id]["result_json"] = '{"score":99}'
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="TERMINAL_CONFLICT"):
        port.finish(f, completed())
    assert w.store.records == before


def test_wrong_fence_and_current_process_recovery_are_rejected():
    w, f, port, _ = prepared()
    port.begin(f)
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="STALE_FENCE"):
        port.finish(replace(f, epoch="other_epoch"), completed())
    with pytest.raises(RuntimeErrorCode, match="RECOVERY_NOT_ALLOWED"):
        recover_old_process(w.host, f)
    assert w.store.records == before


def test_restart_rejects_conflicting_lock():
    w, f, port, _ = prepared()
    port.begin(f)
    w.host.process_id = "new_process"
    w.store.records[p.RUNTIME_GENERATION_KEY] = {"process_id": "new_process"}
    w.store.records[p.lock_key("alice")] = {"activity_id": "other_game"}
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="CONTROLLER_STALE"):
        recover_old_process(w.host, f)
    assert w.store.records == before


def test_restart_does_not_accept_corrupt_committed_result():
    w, f, port, _ = prepared()
    port.begin(f)
    port.finish(f, completed())
    w.host.process_id = "new_process"
    w.store.records[p.RUNTIME_GENERATION_KEY] = {"process_id": "new_process"}
    w.store.records["activity_result_" + f.activity_id]["result_json"] = '{"score":99}'
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="TERMINAL_CONFLICT"):
        recover_old_process(w.host, f)
    assert w.store.records == before
