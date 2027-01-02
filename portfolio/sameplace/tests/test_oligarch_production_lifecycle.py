"""Production registry + real host + real catalogue policy, synthetic MemoryStore only."""

from copy import deepcopy
from dataclasses import replace
from uuid import uuid4

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.catalogue import CatalogueService, project
from sameplace.activities.catalogue_models import CatalogueChange, EntryPolicy, LicenceChange
from sameplace.activities.host import ActivityHost
from sameplace.activities.ports import ActivityError
from sameplace.activities.registry import module_ref
from sameplace.games.oligarch.domain import clocks
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch.editions.zaporizhzhia import edition
from sameplace.games.oligarch_activity import codec
from sameplace.games.oligarch_activity.registration import default_config, oligarch_registration
from sameplace.games.registration import production_configuration
from sameplace.rooms.models import Actor
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import MemoryStore

from test_activity_host import World
from test_oligarch_bankruptcy import debt_state
from test_oligarch_host_recovery import OligarchWorld
from test_oligarch_market import bundle
from test_oligarch_turns import active, cash

PEOPLE = ("alice", "bob", "carol", "dave", "erin", "frank")


class ProductionWorld(OligarchWorld):
    """Use the exact registered city and policy, never the test-only factory."""

    def __init__(self, *, express_ms=1_800_000):
        self.edition = edition()
        self.registry, self.access = production_configuration()
        self.module = self.registry.resolve_saved(
            module_ref(oligarch_registration().module.manifest())
        )
        self.store = MemoryStore()
        self.clock = 1_000_000
        self.express_ms = express_ms
        self.host = ActivityHost(
            self.store, self.registry, self.access, now=lambda: self.clock, process_id="process_one"
        )
        for slug, rid in (("friday", "a" * 32), ("sunday", "b" * 32)):
            self.room(slug, rid)
            room = self.store.records["room_" + rid]
            room["capacity"] = 6
            room["version"] = 1
            room["activities"] = {"included": ["oligarch"]}
            for uid in PEOPLE[4:]:
                room["members"][uid] = {"status": "active", "roles": []}

    def proof(self, uid, slug="friday", *, people=PEOPLE, connection=None):
        return super().proof(uid, slug, people=people, connection=connection)

    def create_request(self, uids=("alice", "bob"), request_id=None):
        return World.create_request(self, uids, request_id).model_copy(
            update={
                "config": {**default_config(), "express_ms": self.express_ms},
                "spectator_mode": "public_board",
            }
        )

    def publish(self, publication, *, licensing="free"):
        CatalogueService(self.store).change(
            Actor(uid="alice", platform_owner=True),
            CatalogueChange(
                request_id=uuid4().hex,
                revision=self.store.run(project)["revision"],
                activity="oligarch",
                policy=EntryPolicy(publication=publication, licensing=licensing),
            ),
        )

    def grant(self, slug="friday", *, granted=True):
        CatalogueService(self.store).licence(
            Actor(uid="alice", platform_owner=True),
            LicenceChange(request_id=uuid4().hex, slug=slug, activity="oligarch", granted=granted),
        )

    def start_players(self, count):
        aid = self.create(uids=PEOPLE[:count])
        self.ready(aid)
        self.intent(aid, "alice", "start")
        return aid


@pytest.mark.parametrize("count", [2, 6])
def test_production_policy_trade_and_recovery(count):
    w = ProductionWorld()
    with pytest.raises((RoomError, ActivityError), match="ACTIVITY_NOT_FOUND"):
        w.create(uids=PEOPLE[:count])
    w.publish("published", licensing="paid")
    with pytest.raises((RoomError, ActivityError), match="ACTIVITY_NOT_FOUND"):
        w.create(uids=PEOPLE[:count])
    w.grant()
    # The grant belongs to one room, never to all rooms owned by this actor.
    with pytest.raises((RoomError, ActivityError), match="ACTIVITY_NOT_FOUND"):
        w.create("sunday", uids=PEOPLE[:count])
    aid = w.create(uids=PEOPLE[:count])
    with pytest.raises(RoomError, match="PLAYERS_NOT_READY"):
        w.intent(aid, "alice", "start")
    w.ready(aid)
    w.intent(aid, "alice", "start")
    w.order(aid)
    assert w.timed(aid).game.phase == "await_roll"
    first = w.view(aid, "alice")
    assert len(first.view["board_layout"]["cells"]) == 40
    assert len(first.view["players"]) == count
    w.command(
        aid,
        "alice",
        "trade_propose",
        {"recipient": "seat_2", "give": bundle(money=100), "receive": bundle(), "counter_id": None},
    )
    offer = w.view(aid, "alice").view["offers"][0]
    assert w.view(aid, "bob").view["offers"] == [offer]
    for uid in PEOPLE[2:]:
        view = w.view(aid, uid)
        if uid in PEOPLE[:count]:
            assert view.role == "player" and view.view["offers"] == []
        else:
            assert view.role == "spectator" and not view.actions
            assert not {"offers", "held", "notebook_count"} & view.view.keys()
    accept = w.move_request(aid, "bob").model_copy(
        update={"action": "trade_accept", "payload": {"offer_id": offer["id"]}}
    )
    receipt = w.move(aid, "bob", accept)
    committed = deepcopy(w.store.records)
    assert w.move(aid, "bob", accept) == receipt
    assert w.store.records == committed
    ledger = w.timed(aid).game.economy
    assert ledger.account("seat_1").cash == 149_900
    assert ledger.account("seat_2").cash == 150_100
    assert reconcile(w.edition, ledger, ())
    target = w.timed(aid).game.current
    initiator = "bob" if target == "seat_1" else "alice"
    w.command(aid, initiator, "counter_start")
    budget = w.record(aid)["remaining_ms"]
    assert budget == 180_000
    before = w.timed(aid)
    old = w.move_request(aid, "bob")
    w.clock += 60_000
    w.restart()
    assert w.host.reconcile(w.actor("alice"), "friday", w.proof("alice")) == aid
    assert w.record(aid)["lifecycle"] == "paused"
    assert w.record(aid)["remaining_ms"] == budget
    assert w.timed(aid) == before
    # Grant the other room so this checks publication independently of entitlement.
    w.grant("sunday")
    w.publish("disabled", licensing="paid")
    with pytest.raises((RoomError, ActivityError), match="ACTIVITY_NOT_FOUND"):
        w.create("sunday", uids=PEOPLE[:count])
    # Disable new starts but preserve entitlement to the paused game.
    assert not w.view(aid, "alice").actions
    w.clock += 3_600_000
    w.ready(aid)
    w.intent(aid, "alice", "resume")
    assert w.record(aid)["deadline_ms"] == w.clock + budget
    assert w.timed(aid) == replace(before, anchor_ms=w.clock)
    with pytest.raises(RoomError, match="CONTROLLER_STALE"):
        w.move(aid, "bob", old)
    w.clock += budget - 1
    assert not w.finalize(aid)
    w.clock += 1
    assert w.finalize(aid)
    after = w.timed(aid).game.economy
    assert after.account(target).cash == ledger.account(target).cash - 5000
    assert reconcile(w.edition, after, ())
    assert not w.finalize(aid)


def test_production_bankruptcy_releases_seat_then_completes_once():
    w = ProductionWorld(express_ms=None)
    w.publish("published")
    aid = w.start_players(3)
    ed = w.edition
    seats = ("seat_1", "seat_2", "seat_3")

    def debt(debtor, creditor):
        # Legal deterministic debt fixture, not a natural-play bankruptcy claim.
        # Keep all prior postings/retirements after the first bankruptcy.
        game = w.timed(aid).game
        if game.phase == "initial_order":
            game = active(ed, seats=seats, seat="seat_1")
        game = cash(game, debtor, 0, ed)
        game = debt_state(ed, game, debtor=debtor, creditor=creditor)
        timed = clocks.attach(ed, game, now_ms=w.clock)

        def install(unit):
            record = p.activity(unit, w.record(aid)["room_id"], aid)
            record["revision"] += 1
            p.write_state(unit, record, w.module, codec.pack(ed, timed, started=True))
            record["remaining_ms"] = None
            record["deadline_ms"] = None
            p.save_activity(unit, record)

        w.store.run(install)

    debt("seat_2", "seat_3")
    w.command(aid, "bob", "declare_bankruptcy")
    assert w.record(aid)["retired_seats"] == ["seat_2"]
    assert w.store.records[p.lock_key("bob")] == {"activity_id": None}
    assert w.view(aid, "bob").role == "spectator"
    assert not w.view(aid, "bob").actions
    debt("seat_3", "seat_1")
    last = w.move_request(aid, "carol").model_copy(update={"action": "declare_bankruptcy"})
    w.move(aid, "carol", last)
    assert w.record(aid)["lifecycle"] == "completed"
    result = deepcopy(w.store.records["activity_result_" + aid])
    assert w.timed(aid).game.winner == "seat_1"
    assert reconcile(ed, w.timed(aid).game.economy, ())
    assert w.host.list_sessions(w.actor("alice"), "friday")["active"] is None
    # The final retired controller loses command/receipt authority; no duplicate result.
    with pytest.raises(RoomError):
        w.move(aid, "carol", last)
    assert w.store.records["activity_result_" + aid] == result
    new_aid = w.start_players(3)
    assert new_aid != aid
    assert all(p["cash"] == 150_000 for p in w.view(new_aid, "alice").view["players"])
    assert w.store.records["activity_result_" + aid] == result


def test_production_revoked_grant_blocks_prepared_start():
    w = ProductionWorld()
    w.publish("published", licensing="paid")
    w.grant()
    aid = w.create()
    w.ready(aid)
    before = deepcopy(w.record(aid))
    w.grant(granted=False)
    with pytest.raises((RoomError, ActivityError), match="ACTIVITY_NOT_FOUND"):
        w.intent(aid, "alice", "start")
    assert w.record(aid) == before
    w.grant()
    w.intent(aid, "alice", "start")
    assert w.record(aid)["lifecycle"] == "running"
