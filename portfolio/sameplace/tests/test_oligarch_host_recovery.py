"""Actual ActivityHost/MemoryStore gates; explicit test-only activation."""

from copy import deepcopy
from dataclasses import replace

import pytest
from oligarch_fixtures import zaporizhzhia
from test_activity_host import World
from test_oligarch_activity import config

from sameplace.activities import persistence as p
from sameplace.activities.host import ActivityHost
from sameplace.activities.ports import ActivityError
from sameplace.activities.registry import Registry
from sameplace.games.oligarch_activity import codec
from sameplace.games.oligarch_activity.registration import test_registration as registration
from sameplace.rooms.service import RoomError


class OligarchWorld(World):
    def __init__(self):
        super().__init__()
        self.edition = zaporizhzhia()
        candidate = registration(codec.EditionCatalog([self.edition]))
        entry = replace(candidate, available_for_new=True)
        self.module = entry.module
        self.registry = Registry(
            (entry,), trusted_loaders=frozenset({"oligarch_classic"}), test_mode=True
        )
        self.host = ActivityHost(
            self.store, self.registry, self.access, now=lambda: self.clock, process_id="process_one"
        )

    def create_request(self, uids=("alice", "bob"), request_id=None):
        return (
            super()
            .create_request(uids, request_id)
            .model_copy(update={"config": config(self.edition, express_ms=1_800_000)})
        )

    def snapshot(self, aid):
        return self.store.run(lambda unit: p.read_state(unit, self.record(aid), self.module))

    def timed(self, aid):
        return codec.unpack(codec.EditionCatalog([self.edition]), self.snapshot(aid), 1)[1]

    def command(self, aid, uid, action, payload=None):
        cmd = self.move_request(aid, uid).model_copy(
            update={"action": action, "payload": payload or {}}
        )
        return self.move(aid, uid, cmd)

    def order(self, aid):
        for _ in range(128):
            game = self.timed(aid).game
            if game.phase != "initial_order":
                return
            rolled = {seat for seat, _ in game.order_rolls}
            pending = next(s for s in game.candidates if s not in rolled)
            self.command(aid, self.uid(aid, pending), "order_roll")
        pytest.fail("Initial order did not resolve within the test bound")

    def uid(self, aid, seat):
        return next(s["uid"] for s in self.record(aid)["seats"] if s["seat_id"] == seat)

    def start_counter(self, aid):
        self.order(aid)
        target = self.uid(aid, self.timed(aid).game.current)
        other = "bob" if target == "alice" else "alice"
        self.command(aid, other, "counter_start")
        assert self.record(aid)["remaining_ms"] == 180_000
        return target, other

    def restart(self):
        self.host = ActivityHost(
            self.store, self.registry, self.access, now=lambda: self.clock, process_id="process_two"
        )

    def finalize(self, aid, revision=None):
        return self.host.finalize_deadline(
            self.actor("alice"),
            "friday",
            self.proof("alice"),
            aid,
            self.record(aid)["revision"] if revision is None else revision,
        )


@pytest.mark.parametrize("interruption", ["restart", "departure"])
def test_real_host_technical_recovery_preserves_budget_and_fences_deadline(interruption):
    w = OligarchWorld()
    aid = w.start()
    target, _ = w.start_counter(aid)
    before = w.timed(aid)
    stale_revision = w.record(aid)["revision"]
    w.clock += 60_000
    if interruption == "restart":
        w.restart()
        assert w.host.reconcile(w.actor("alice"), "friday", w.proof("alice")) == aid
    else:
        record = w.record(aid)
        assert w.host.interrupt_meeting(record["room_id"], record["meeting_id"], {"alice"})
    assert w.record(aid)["lifecycle"] == "paused"
    assert w.record(aid)["deadline_ms"] is None
    assert w.timed(aid) == before
    assert w.record(aid)["remaining_ms"] == 180_000
    view = w.view(aid, target)
    assert view.lifecycle == "paused" and not view.actions
    assert "actions" not in view.view
    w.clock += 86_400_000
    w.ready(aid)
    w.intent(aid, "alice", "resume")
    assert w.record(aid)["lifecycle"] == "running"
    assert w.record(aid)["deadline_ms"] == w.clock + 180_000
    assert w.timed(aid) == replace(before, anchor_ms=w.clock)
    assert not w.finalize(aid, stale_revision)
    w.clock += 179_999
    assert not w.finalize(aid)
    w.clock += 1
    assert w.finalize(aid)
    assert w.record(aid)["remaining_ms"] == 1_620_000
    assert w.timed(aid).game.economy.account(before.game.current).cash == 145_000
    assert not w.finalize(aid)


def test_real_host_voluntary_pause_preserves_elapsed_active_time():
    w = OligarchWorld()
    aid = w.start()
    w.start_counter(aid)
    w.clock += 12_000
    w.intent(aid, "alice", "pause_propose")
    w.intent(aid, "bob", "pause_accept")
    assert w.record(aid)["remaining_ms"] == 168_000
    before = w.timed(aid)
    assert before.paused
    w.clock += 5_000_000
    w.ready(aid)
    w.intent(aid, "alice", "resume")
    assert w.timed(aid) == replace(before, paused=False, anchor_ms=w.clock)
    assert w.record(aid)["deadline_ms"] == w.clock + 168_000


def test_real_host_recovery_budget_conflict_rolls_back_activation():
    w = OligarchWorld()
    aid = w.start()
    w.start_counter(aid)
    w.restart()
    assert w.host.reconcile(w.actor("alice"), "friday", w.proof("alice")) == aid
    w.record(aid)["remaining_ms"] = 179_999
    w.ready(aid)
    before = deepcopy(w.store.records)
    with pytest.raises((ActivityError, RoomError), match="CLOCK_RECOVERY_FAILED"):
        w.intent(aid, "alice", "resume")
    assert w.store.records == before
    assert w.record(aid)["lifecycle"] == "paused"
