"""Run against the real ActivityHost and MemoryStore in the full checkout."""

from copy import deepcopy
from dataclasses import replace

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.ports import Transition
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError

from test_activity_completion import ReplacementModule
from test_activity_host import World


class RetiringReplacement(ReplacementModule):
    """Synthetic three-seat module; no production game or registry dependency."""

    supports_seat_retirement = True
    allows_absent_controller_replacement = True

    def manifest(self):
        manifest = super().manifest()
        manifest.players = type(manifest.players)(min=3, max=3, allowed=[3])
        return manifest

    def validate_config(self, config, seats):
        assert len(seats) == 3 and len(set(seats)) == 3
        return super().validate_config(config, seats[:2])

    def legal_actions(self, state, viewer):
        if viewer.role == "player" and viewer.seat_id not in state.get("retired", []):
            return ("retire",)
        return ()

    def apply_command(self, state, action, payload, context):
        assert action == "retire" and not payload
        assert action in self.legal_actions(state, context.viewer)
        retired = [*state.get("retired", []), context.viewer.seat_id]
        return Transition(
            {**state, "retired": retired},
            remaining_ms=context.remaining_ms,
            retired_seats=tuple(retired),
        )

    def replace_controller(self, state, seat_id, context):
        transition = super().replace_controller(state, seat_id, context)
        return replace(
            transition,
            retired_seats=tuple(state.get("retired", [])),
            remaining_ms=context.remaining_ms,
        )


def setup(module=None):
    w = World(module or RetiringReplacement())
    aid = w.create(uids=("alice", "bob", "carol"))
    w.ready(aid)
    w.intent(aid, "alice", "start")
    stale = w.move_request(aid, "bob")
    w.move(aid, "bob", stale.model_copy(update={"action": "retire"}))
    assert w.record(aid)["retired_seats"] == ["seat_2"]
    assert w.store.records[p.lock_key("bob")] == {"activity_id": None}
    return w, aid


def voluntary_pause(w, aid):
    w.intent(aid, "alice", "pause_propose")
    w.intent(aid, "carol", "pause_accept")
    assert w.record(aid)["lifecycle"] == "paused"


def departed(w, aid):
    record = w.record(aid)
    assert w.host.interrupt_meeting(record["room_id"], record["meeting_id"], {"alice", "dave"})
    assert w.record(aid)["pause_reason"] == "participant_unavailable"


def propose(w, aid, *, seat="seat_3", target="dave", proof=None):
    return w.intent(
        aid,
        "alice",
        "replacement_propose",
        proof=proof,
        seat_id=seat,
        target=p.public_id(target),
    )


def vote(w, aid, uid, proof=None):
    return w.intent(aid, uid, "replacement_accept", proof=proof)


def ready_current(w, aid):
    for seat in p.controllers(w.record(aid)):
        w.intent(aid, seat["uid"], "ready")


def test_retirement_and_consented_replacement_coexist():
    w, aid = setup()
    old = w.view(aid, "carol").view["private"]
    stale = w.move_request(aid, "carol")
    voluntary_pause(w, aid)
    before = deepcopy(w.store.records)
    for seat, target, code in (
        ("seat_2", "dave", "NOT_SUPPORTED"),
        ("seat_3", "bob", "INVALID_ROSTER"),
        ("seat_1", "dave", "NOT_SUPPORTED"),
    ):
        with pytest.raises(RoomError, match=code):
            propose(w, aid, seat=seat, target=target)
        assert w.store.records == before
    propose(w, aid)
    assert set(w.record(aid)["vote"]["eligible"]) == {"alice", "carol", "dave"}
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        vote(w, aid, "bob")
    for uid in ("alice", "carol", "dave"):
        vote(w, aid, uid)
    record = w.record(aid)
    assert record["retired_seats"] == ["seat_2"]
    assert record["seats"][1]["uid"] == "bob"
    assert record["seats"][2]["uid"] == "dave"
    assert record["occupancy"][-1]["outgoing"] == "carol"
    assert record["eligibility"] == "mixed"
    assert record["remaining_ms"] == 10000 and record["deadline_ms"] is None
    assert w.view(aid, "carol").role == "spectator"
    assert "private" not in w.view(aid, "carol").view
    assert w.view(aid, "dave").view["private"] != old
    ready_current(w, aid)
    w.intent(aid, "alice", "resume")
    assert w.record(aid)["deadline_ms"] == w.clock + 10000
    assert w.store.records[p.lock_key("dave")]["activity_id"] == aid
    assert w.store.records[p.lock_key("carol")] == {"activity_id": None}
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        w.move(aid, "carol", stale)


def test_absent_controller_replaced_only_after_remaining_unanimous_vote():
    w, aid = setup()
    departed(w, aid)
    people = ("alice", "dave")

    def proof(uid):
        return w.proof(uid, people=people)

    propose(w, aid, proof=proof("alice"))
    assert w.record(aid)["vote"]["without_outgoing"] is True
    vote(w, aid, "alice", proof("alice"))
    assert w.record(aid)["seats"][2]["uid"] == "carol"
    vote(w, aid, "dave", proof("dave"))
    assert w.record(aid)["seats"][2]["uid"] == "dave"
    assert w.record(aid)["retired_seats"] == ["seat_2"]


def test_returning_outgoing_changes_electorate_and_rolls_back():
    w, aid = setup()
    departed(w, aid)
    absent = ("alice", "dave")
    propose(w, aid, proof=w.proof("alice", people=absent))
    vote(w, aid, "alice", w.proof("alice", people=absent))
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="VOTE_UNAVAILABLE"):
        vote(w, aid, "dave")
    assert w.store.records == before


def test_legacy_module_cannot_use_absent_controller_path():
    w = World(ReplacementModule())
    aid = w.start()
    record = w.record(aid)
    assert w.host.interrupt_meeting(record["room_id"], record["meeting_id"], {"alice", "carol"})
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="PLAYERS_NOT_READY"):
        propose(
            w, aid, seat="seat_2", target="carol", proof=w.proof("alice", people=("alice", "carol"))
        )
    assert w.store.records == before


def test_child_admission_cannot_be_granted_by_replacement():
    w, aid = setup()
    voluntary_pause(w, aid)
    record = w.record(aid)
    child_id = "c" * 32
    w.store.run(
        lambda unit: child_rooms.create(
            unit,
            record["room_id"],
            child_id,
            record["module"],
            p.public_id("alice"),
            [p.public_id(uid) for uid in ("alice", "bob", "carol")],
            True,
            activity_id=aid,
        )
    )
    people = ("alice", "carol", "dave")

    def proof(uid):
        return replace(
            w.proof(uid, people=people), scope_id=child_id, scope_activity=aid, scope_members=people
        )

    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        propose(w, aid, proof=proof("alice"))
    assert w.store.records == before
    w.store.run(
        lambda unit: child_rooms.grant(unit, record["room_id"], child_id, p.public_id("dave"))
    )
    propose(w, aid, proof=proof("alice"))
    vote(w, aid, "alice", proof("alice"))
    vote(w, aid, "carol", proof("carol"))
    w.denied.add("alice")
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        vote(w, aid, "dave", proof("dave"))
    assert w.store.records == before
    w.denied.remove("alice")
    vote(w, aid, "dave", proof("dave"))
    assert w.record(aid)["seats"][2]["uid"] == "dave"
    child = w.store.run(lambda unit: child_rooms.by_session(unit, record["room_id"], aid))
    assert set(child["grants"]) == {p.public_id(uid) for uid in ("alice", "bob", "carol", "dave")}


@pytest.mark.parametrize("invalid", ["retire", "budget", "page"])
def test_invalid_module_transition_rolls_back_handoff(invalid):
    class InvalidModule(RetiringReplacement):
        def replace_controller(self, state, seat_id, context):
            transition = super().replace_controller(state, seat_id, context)
            if invalid == "retire":
                return replace(transition, retired_seats=("seat_2", "seat_3"))
            if invalid == "budget":
                return replace(transition, remaining_ms=1)
            return replace(transition, notebook_pages=({"offset": 0, "rows": []},))

    w, aid = setup(InvalidModule())
    voluntary_pause(w, aid)
    propose(w, aid)
    vote(w, aid, "alice")
    vote(w, aid, "carol")
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="INVALID_MODULE_TRANSITION"):
        vote(w, aid, "dave")
    assert w.store.records == before
