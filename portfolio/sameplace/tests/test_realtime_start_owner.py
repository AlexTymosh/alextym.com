"""Captains registration, virtual slots and the internal start owner."""

from copy import deepcopy
from dataclasses import replace

import pytest

from sameplace.activities import persistence as p
from sameplace.activities.ports import ActivityError
from sameplace.activities.realtime.lifecycle import Terminal, encode_result
from sameplace.activities.realtime.runtime import RuntimeErrorCode
from sameplace.activities.realtime.start_owner import StartOwner
from sameplace.activities.registry import Registry
from sameplace.games.battle_of_captains_activity.module import (
    CaptainsActivity,
    LOADER,
    candidate_registration,
)
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError

from test_activity_host import World


@pytest.mark.parametrize(
    "humans,bots,category",
    [
        (1, [], "training"),
        (1, ["Easy"] * 7, "mixed"),
        (8, [], "human_only"),
        (2, ["Normal", "Hard"], "mixed"),
    ],
)
def test_virtual_roster_and_binding(humans, bots, category):
    module = CaptainsActivity()
    seats = [
        dict(seat_id=f"seat_{i + 1}", connection=f"link_{i}", generation=1) for i in range(humans)
    ]
    config = module.validate_config({"bots": bots}, tuple(s["seat_id"] for s in seats))
    session = module.create_realtime_session(config, seats, "activity", "epoch", 9, 0)
    assert len(session.state.boats) == humans + len(bots)
    assert list(session.controllers) == list(range(humans))
    assert [b.bot for b in session.state.boats] == [None] * humans + bots
    assert session.state.category == category
    assert module.realtime_category(config, tuple(s["seat_id"] for s in seats)) == category
    assert (
        session.snapshot()
        == module.create_realtime_session(config, seats, "activity", "epoch", 9, 0).snapshot()
    )


@pytest.mark.parametrize(
    "config,seats",
    [
        ({"bots": ["Easy"] * 8}, ("seat_1",)),
        ({"bots": ["Expert"]}, ("seat_1",)),
        ({"bots": [1]}, ("seat_1",)),
        ({"bots": "Easy"}, ("seat_1",)),
        ({"duration": True}, ("seat_1",)),
        ({"speed": 999}, ("seat_1",)),
        ({"mode": "invalid"}, ("seat_1",)),
        ({"lives": 0}, ("seat_1",)),
        ({"unknown": 1}, ("seat_1",)),
        ({}, ()),
        ({}, ("seat_1", "seat_1")),
    ],
)
def test_config_rejects_invalid_roster_and_rules(config, seats):
    with pytest.raises(ActivityError, match="INVALID_CONFIG"):
        CaptainsActivity().validate_config(config, seats)


def test_candidate_registration_cannot_enter_production_registry():
    registration = candidate_registration()
    with pytest.raises(ActivityError, match="TEST_MODULE_FORBIDDEN"):
        Registry((registration,), trusted_loaders=frozenset({LOADER}))
    registry = Registry((registration,), trusted_loaders=frozenset({LOADER}), test_mode=True)
    assert registry.catalogue(lambda _: None) == ()
    assert registration.module.manifest().kind == "realtime"
    with pytest.raises(ActivityError, match="REALTIME_RUNTIME_REQUIRED"):
        registration.module.create_state({}, ("seat_1",), "seed")


class Clock:
    def __init__(self):
        self.now = 0

    def __call__(self):
        return self.now


def prepared(bots=None, uids=("alice", "bob")):
    w = World()
    registration = candidate_registration()
    w.module = registration.module
    w.registry = Registry((registration,), trusted_loaders=frozenset({LOADER}), test_mode=True)
    w.host.registry = w.registry
    request = w.create_request(uids).model_copy(update={"config": {"bots": bots or []}})
    aid = w.create(request=request)
    w.ready(aid)
    record = w.record(aid)
    rid = record["room_id"]
    scope = "child_fixture"
    w.store.run(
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
    w.store.records[p.RUNTIME_GENERATION_KEY] = {"process_id": w.host.process_id}

    def auth():
        proof = replace(
            w.proof("alice", people=uids), scope_members=uids, scope_id=scope, scope_activity=aid
        )
        return w.actor("alice"), "friday", proof

    clock = Clock()
    owner = StartOwner(w.host, clock=clock)
    return w, aid, owner, auth, clock


def prepare(owner, w, aid, auth):
    return owner.prepare(aid, w.record(aid)["revision"], "request_1", auth)


@pytest.mark.parametrize(
    "uids,bots,category",
    [
        (("alice",), [], "training"),
        (("alice",), ["Hard"] * 7, "mixed"),
        (("alice", "bob"), [], "human_only"),
    ],
)
def test_real_start_and_finish_only_lock_humans(uids, bots, category):
    w, aid, owner, auth, clock = prepared(bots, uids)
    before = deepcopy(w.store.records)
    fence = prepare(owner, w, aid, auth)
    assert w.store.records == before
    with pytest.raises(RuntimeErrorCode, match="START_UNCONFIRMED"):
        owner.session(fence)
    owner.confirm_and_activate(fence, lambda _: True)
    record = w.record(aid)
    assert record["eligibility"] == category and record["state_revision"] is None
    assert len(record["seats"]) == len(uids)
    assert {k for k in w.store.records if k.startswith("activity_seat_")} == {
        p.lock_key(uid) for uid in uids
    }
    session = owner.session(fence)
    assert session.state.category == category
    before = deepcopy(w.store.records)
    clock.now += 33_333_334
    original_run = w.store.run

    def forbidden(*args, **kwargs):
        raise AssertionError("storage call on tick")

    w.store.run = forbidden
    try:
        assert owner.pump(fence).ticks == 1
    finally:
        w.store.run = original_run
    assert w.store.records == before  # no durable reads or writes on tick
    session.state.finished = True  # force terminal for a bounded integration test
    session.state.reason = "time"
    clock.now += 33_333_334
    owner.pump(fence)
    terminal = owner.flush_terminal(fence)
    assert terminal.phase == "completed"
    assert w.record(aid)["lifecycle"] == "completed"
    assert w.store.records["activity_result_" + aid]["eligibility"] == category
    assert not any(k.startswith("activity_rank_") for k in w.store.records)
    assert all(w.store.records[p.lock_key(uid)] == {"activity_id": None} for uid in uids)
    with pytest.raises(RuntimeErrorCode, match="STALE_FENCE"):
        owner.session(fence)


def test_legacy_start_rolls_back_instead_of_writing_physics():
    w, aid, _, auth, _ = prepared(["Easy"])
    before = deepcopy(w.store.records)
    with pytest.raises(ActivityError, match="REALTIME_RUNTIME_REQUIRED"):
        w.intent(aid, "alice", "start", proof=auth()[2])
    assert w.store.records == before


def test_stale_configuration_cannot_activate_prepared_state():
    w, aid, owner, auth, _ = prepared()
    fence = prepare(owner, w, aid, auth)
    w.record(aid)["revision"] += 1
    with pytest.raises(RoomError, match="STALE_VERSION"):
        owner.confirm_and_activate(fence, lambda _: True)
    assert w.record(aid)["lifecycle"] == "ready"
    owner.cancel_prepared(fence)


def test_post_commit_live_fence_failure_never_exposes_ram():
    w, aid, owner, auth, _ = prepared(["Hard"])
    fence = prepare(owner, w, aid, auth)
    decisions = iter([True, False])
    with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
        owner.confirm_and_activate(fence, lambda _: next(decisions))
    assert w.record(aid)["lifecycle"] == "running"
    with pytest.raises(RuntimeErrorCode, match="START_UNCONFIRMED"):
        owner.session(fence)
    owner.cancel_prepared(fence)
    assert w.record(aid)["lifecycle"] == "abandoned"


def test_uncertain_start_reuses_same_prepared_state():
    w, aid, owner, auth, _ = prepared(["Hard"])
    fence = prepare(owner, w, aid, auth)
    original = w.store.run

    def lost(operation):
        original(operation)
        raise TimeoutError("lost response")

    w.store.run = lost
    with pytest.raises(TimeoutError):
        owner.confirm_and_activate(fence, lambda _: True)
    w.store.run = original
    assert w.record(aid)["eligibility"] == "mixed"
    with pytest.raises(RuntimeErrorCode, match="START_UNCONFIRMED"):
        owner.session(fence)
    owner.confirm_and_activate(fence, lambda _: True)
    assert owner.session(fence).ticks == 0
    assert w.record(aid)["revision"] == owner.ports.entries[aid].plan.revision + 1


def test_terminal_category_cannot_be_forged_by_engine_output():
    w, aid, owner, auth, _ = prepared(["Easy"])
    fence = prepare(owner, w, aid, auth)
    owner.confirm_and_activate(fence, lambda _: True)
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="TERMINAL_CONFLICT"):
        owner.ports.entries[aid].finish(
            fence, Terminal("completed", encode_result({"category": "human_only"}))
        )
    assert w.store.records == before


def test_duplicate_prepare_does_not_allocate_second_session():
    w, aid, owner, auth, _ = prepared()
    fence = prepare(owner, w, aid, auth)
    with pytest.raises(RuntimeErrorCode, match="DUPLICATE_RUNTIME"):
        prepare(owner, w, aid, auth)
    owner.cancel_prepared(fence)
    assert not owner.ports.entries
    assert w.record(aid)["lifecycle"] == "ready"
