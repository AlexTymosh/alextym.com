"""DOM01 adapter and actual SDK integration gates (local full checkout)."""

from copy import deepcopy

import pytest
from sameplace.activities.host import ActivityHost
from sameplace.activities.module_catalog import SPECS
from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.activities.registry import Access, Registry, module_ref
from sameplace.games.domino_activity.adapter import DominoActivity, presentation_payload
from sameplace.games.domino_activity.registration import (
    test_registration as domino_registration,
)
from sameplace.games.registration import production_configuration
from sameplace.rooms.service import RoomError

from test_activity_host import World


def test_trusted_production_registration_and_test_only_isolation():
    entry = domino_registration()
    with pytest.raises(ActivityError, match="TEST_MODULE_FORBIDDEN"):
        Registry((entry,), trusted_loaders=frozenset({"domino_classic"}))
    production, _ = production_configuration()
    access = Access(True, True, True, False)
    expected = {spec.module_id for spec in SPECS if spec.implemented}
    assert "domino" in expected
    assert {m.module_id for m in production.catalogue(lambda _: access)} == expected


def test_adapter_private_views_and_serialization():
    m = DominoActivity()
    a = Viewer("player", "seat_1", organizer=True)
    b = Viewer("player", "seat_2")
    s = m.create_state({"deal": "auto"}, ("seat_1", "seat_2"), "seed")
    t = m.start(s, CommandContext(a, 1, "seed"))
    assert m.decode(m.encode(t.state), 1) == t.state
    av, bv = m.project(t.state, a), m.project(t.state, b)
    assert len(av["hand"]) == len(bv["hand"]) == 7
    assert not set(av["hand"]) & set(bv["hand"])
    assert "hand" not in m.project(t.state, Viewer("spectator", spectator_mode="public_board"))
    assert m.project(t.state, Viewer("spectator", spectator_mode="social_only")) == {}
    assert "domino_json" not in av and "stock" not in av and "undo" not in av
    assert all(set(e.payload) == {"round_no"} for e in t.events)
    with pytest.raises(ActivityError, match="ACTIVITY_VERSION_UNAVAILABLE"):
        m.decode(t.state, 2)
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        m.apply_command(t.state, "place", {}, CommandContext(Viewer("spectator"), 1, "seed"))


def test_dealing_layout_is_public_only_to_board_viewers():
    m = DominoActivity()
    player = Viewer("player", "seat_1", organizer=True)
    initial = m.create_state({"deal": "manual"}, ("seat_1", "seat_2"), "seed")
    state = m.start(initial, CommandContext(player, 1, "seed")).state
    own = m.project(state, player)
    board = m.project(state, Viewer("spectator", spectator_mode="public_board"))
    summary = m.project(state, Viewer("spectator", spectator_mode="public_summary"))
    assert board["stock_layout"] == own["stock_slots"]
    assert len(board["stock_layout"]) == 28
    assert own["deal_attempt"] == board["deal_attempt"] == 0
    assert not {"hand", "stock", "stock_slots", "placements"} & board.keys()
    assert not {"stock_layout", "stock_slots", "action_seats", "deal_attempt"} & summary.keys()
    assert m.project(state, Viewer("spectator", spectator_mode="social_only")) == {}


class DominoWorld(World):
    def __init__(self):
        super().__init__()
        entry = domino_registration()
        self.module = entry.module
        self.registry = Registry(
            (entry,), trusted_loaders=frozenset({"domino_classic"}), test_mode=True
        )
        self.host = ActivityHost(
            self.store,
            self.registry,
            self.access,
            now=lambda: self.clock,
            process_id="process_one",
        )

    def create_request(self, uids=("alice", "bob"), request_id=None):
        return (
            super()
            .create_request(uids, request_id)
            .model_copy(update={"config": {"deal": "manual", "target": 125}})
        )


def test_host_receipt_replay_and_stale_stock_pick():
    w = DominoWorld()
    aid = w.start()
    a, b, c = (w.view(aid, u) for u in ("alice", "bob", "carol"))
    slots = a.view["stock_slots"][:7]
    assert "hand" not in c.view and not c.actions
    assert a.view["hand"] == b.view["hand"] == []
    assert a.view["stock_layout"] == b.view["stock_layout"] == a.view["stock_slots"]
    assert set(a.view["action_seats"]) == {"seat_1", "seat_2"}
    assert "stock_slots" not in c.view
    ca = w.move_request(aid, "alice").model_copy(
        update={"action": "deal_pick", "payload": {"slots": slots}}
    )
    cb = w.move_request(aid, "bob").model_copy(
        update={"action": "deal_pick", "payload": {"slots": slots}}
    )
    receipt = w.move(aid, "alice", ca)
    snapshot = deepcopy(w.store.records)
    assert w.move(aid, "alice", ca) == receipt
    assert w.store.records == snapshot
    with pytest.raises(RoomError, match="STALE_VERSION"):
        w.move(aid, "bob", cb)
    assert w.store.records == snapshot
    av, bv = (w.view(aid, u) for u in ("alice", "bob"))
    assert len(av.view["hand"]) == 7 and bv.view["hand"] == []
    assert not set(slots) & set(bv.view["stock_slots"])
    assert av.view["stock_layout"] == bv.view["stock_layout"] == bv.view["stock_slots"]
    assert "stock_slots" not in av.view
    assert av.view["action_seats"] == bv.view["action_seats"] == ["seat_2"]
    assert not set(slots) & set(av.view["stock_layout"])
    assert w.record(aid)["revision"] == ca.expected_revision + 1
    assert module_ref(w.module.manifest()).module_id == "domino"


def test_domino_counter_host_deadline_replay_and_pause():
    w = DominoWorld()
    aid = w.start()
    for uid in ("alice", "bob"):
        view = w.view(aid, uid)
        slots = view.view["stock_slots"][:7]
        w.move(
            aid,
            uid,
            w.move_request(aid, uid).model_copy(
                update={"action": "deal_pick", "payload": {"slots": slots}}
            ),
        )
    for _ in range(20):
        if w.view(aid, "alice").view["phase"] != "opening_draw":
            break
        for uid in ("alice", "bob"):
            view = w.view(aid, uid)
            if "opening_draw" in {a.action for a in view.actions}:
                slot = view.view["stock_slots"][0]
                w.move(
                    aid,
                    uid,
                    w.move_request(aid, uid).model_copy(
                        update={"action": "opening_draw", "payload": {"slot": slot}}
                    ),
                )
    view = w.view(aid, "alice")
    assert view.view["phase"] == "opening"
    target = view.view["turn"]
    target_uid = next(seat["uid"] for seat in w.record(aid)["seats"] if seat["seat_id"] == target)
    initiator = "bob" if target_uid == "alice" else "alice"
    command = w.move_request(aid, initiator).model_copy(
        update={"action": "counter_start", "payload": {}}
    )
    w.move(aid, initiator, command)
    assert w.record(aid)["deadline_ms"] == w.clock + 180000
    for charge in (10, 20):
        revision = w.record(aid)["revision"]
        assert not w.host.finalize_deadline(
            w.actor("alice"), "friday", w.proof("alice"), aid, revision
        )
        w.clock += 180000
        assert w.host.finalize_deadline(w.actor("alice"), "friday", w.proof("alice"), aid, revision)
        assert not w.host.finalize_deadline(
            w.actor("alice"), "friday", w.proof("alice"), aid, revision
        )
        view = w.view(aid, target_uid)
        assert view.view["scores"][target] == charge
        assert view.view["counter"]["charged"] == charge
        assert view.view["turn"] == target
    w.clock += 40000
    assert (
        w.host.reconcile(
            w.actor("alice"),
            "friday",
            w.proof("alice", people=("alice", "carol", "dave")),
        )
        == aid
    )
    assert w.record(aid)["remaining_ms"] == 140000
    w.clock += 600000
    w.ready(aid)
    w.intent(aid, "alice", "resume")
    assert w.record(aid)["deadline_ms"] == w.clock + 140000
    view = w.view(aid, target_uid)
    assert view.view["scores"][target] == 20
    w.move(
        aid,
        target_uid,
        w.move_request(aid, target_uid).model_copy(
            update={
                "action": "place",
                "payload": {
                    "placements": [{"tile": view.view["opening_tile"], "end": None}],
                    "closed": False,
                },
            }
        ),
    )
    assert w.record(aid)["deadline_ms"] is None
    assert "counter" not in w.view(aid, "alice").view


def test_remaining_stock_layout_and_first_player_projection():
    m = DominoActivity()
    # Two players, seven each: stock remains after dealing.
    first = Viewer("player", "seat_1", organizer=True)
    second = Viewer("player", "seat_2")
    initial = m.create_state({"deal": "auto"}, ("seat_1", "seat_2"), "seed")
    started = m.start(initial, CommandContext(first, 1, "seed")).state
    a = m.project(started, first)
    b = m.project(started, second)
    assert len(a["stock_layout"]) == 14
    assert a["stock_layout"] == b["stock_layout"]
    board = m.project(started, Viewer("spectator", spectator_mode="public_board"))
    summary = m.project(started, Viewer("spectator", spectator_mode="public_summary"))
    assert board["stock_layout"] == a["stock_layout"]
    assert "stock_slots" not in board and "hand" not in board
    assert "stock_layout" not in summary and "first_player" not in summary
    if a["phase"] == "opening":
        actor = first if a["turn"] == "seat_1" else second
        tile = m.project(started, actor)["opening_tile"]
        placed = m.apply_command(
            started,
            "place",
            {"placements": [{"tile": tile, "end": None}], "closed": False},
            CommandContext(actor, 2, "seed"),
        ).state
        assert m.project(placed, first)["first_player"] == a["turn"]


def test_undo_feedback_is_visible_only_to_requester_and_old_state_reads():
    import json

    m = DominoActivity()
    a = Viewer("player", "seat_1", organizer=True)
    b = Viewer("player", "seat_2")
    state = m.start(
        m.create_state({"deal": "auto"}, ("seat_1", "seat_2"), "seed"),
        CommandContext(a, 1, "seed"),
    ).state
    raw = json.loads(state["domino_json"])
    raw.pop("undo_feedback", None)
    old = {**state, "domino_json": json.dumps(raw)}
    assert "undo_feedback" not in m.project(old, a)
    raw["undo_feedback"] = {"actor": "seat_1", "approved": False, "at_ms": 10}
    updated = {**state, "domino_json": json.dumps(raw)}
    assert m.project(updated, a)["undo_feedback"]["approved"] is False
    assert "undo_feedback" not in m.project(updated, b)
    assert "undo_feedback" not in m.project(updated, Viewer("game_master"))
    assert "undo_feedback" not in m.project(
        updated, Viewer("spectator", spectator_mode="public_board")
    )


def test_sp_ux2_c_public_presentation_payload():
    state = {
        "round": 1,
        "deal_attempt": 0,
        "phase": "playing",
        "active": ["seat_0", "seat_1", "seat_2"],
        "turn": "seat_2",
        "last_player": "seat_0",
        "stock": {},
        "board": [{"tile": "1:1", "parent": None, "closed": False}],
        "vote": None,
        "hands": {"seat_0": ["1:2"], "seat_1": ["3:3"], "seat_2": ["4:4"]},
        "ends": {"1:1/0": 1, "1:1/1": 1},
    }
    after = dict(state, turn="seat_0")
    assert presentation_payload(state, after, "pass", "seat_2") == {
        "round_no": 1,
        "goat_mover": "seat_0",
        "deal_attempt": 0,
    }
    assert presentation_payload(state, dict(after, phase="review"), "pass", "seat_2") == {
        "round_no": 1
    }
    playable = dict(after, hands={**after["hands"], "seat_1": ["1:3"]})
    assert presentation_payload(state, playable, "pass", "seat_2") == {"round_no": 1}
    draw = dict(state, stock={"0": "4:4", "1": "1:2"})
    result = presentation_payload(draw, dict(after, stock={"1": "1:2"}), "draw", "seat_2")
    assert result == {
        "round_no": 1,
        "stock_actor": "seat_2",
        "stock_taken": 1,
        "deal_attempt": 0,
    }
