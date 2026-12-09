"""Full-checkout ActivityHost gates for retirement and financial history ACL.

The setup installs a legal deterministic debt position; bankruptcy and all
subsequent operations use the real host command/view/transaction path.
"""

from copy import deepcopy
from dataclasses import replace

import pytest
from test_oligarch_bankruptcy import debt_state
from test_oligarch_host_recovery import OligarchWorld
from test_oligarch_turns import active, cash

from sameplace.activities import persistence as p
from sameplace.activities.ports import ActivityError
from sameplace.games.oligarch.domain import clocks, economy
from sameplace.games.oligarch_activity import codec
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError


def setup(debtor="seat_2"):
    w = OligarchWorld()
    aid = w.create(uids=("alice", "bob", "carol"))
    w.ready(aid)
    w.intent(aid, "alice", "start")
    ed = w.edition
    seats = ("seat_1", "seat_2", "seat_3")
    game = cash(active(ed, seats=seats, seat="seat_1"), debtor, 0, ed)
    ledger = game.economy
    for _ in range(46):
        change = economy.bank_payment(ed, ledger, "seat_3", 1, credit=True)
        assert not change.pages
        ledger = change.state
    game = debt_state(ed, replace(game, economy=ledger), debtor=debtor, creditor="seat_3")
    timed = clocks.attach(ed, game, now_ms=w.clock, express_ms=1_800_000)

    def install(unit):
        record = p.activity(unit, w.record(aid)["room_id"], aid)
        record["revision"] += 1
        p.write_state(unit, record, w.module, codec.pack(ed, timed, started=True))
        record["remaining_ms"] = 1_800_000
        record["deadline_ms"] = w.clock + 1_800_000
        p.save_activity(unit, record)

    w.store.run(install)
    return w, aid


def child(w, aid):
    record = w.record(aid)
    child_id = "c" * 32
    people = ("alice", "bob", "carol", "dave")
    w.store.run(
        lambda unit: child_rooms.create(
            unit,
            record["room_id"],
            child_id,
            record["module"],
            p.public_id("alice"),
            [p.public_id(uid) for uid in people],
            True,
            activity_id=aid,
        )
    )
    return child_id, people


def page(w, aid, uid, child_id, people, offset=0, revision=None):
    proof = replace(w.proof(uid), scope_members=people, scope_id=child_id, scope_activity=aid)
    if revision is None:
        revision = w.record(aid)["revision"]
    return w.host.view(
        w.actor(uid), "friday", aid, proof, notebook_offset=offset, notebook_revision=revision
    )


def test_host_retirement_releases_lock_and_keeps_read_only_history():
    w, aid = setup()
    stale = w.move_request(aid, "bob").model_copy(update={"action": "declare_bankruptcy"})
    w.move(aid, "bob", stale)
    record = w.record(aid)
    assert record["retired_seats"] == ["seat_2"]
    assert record["notebook_archived"] == 32
    assert w.store.records[p.lock_key("bob")] == {"activity_id": None}
    assert w.store.records[p.lock_key("alice")] == p.lock_value(record, record["seats"][0])
    assert w.store.records[p.lock_key("carol")] == p.lock_value(record, record["seats"][2])
    observer = w.view(aid, "bob")
    assert observer.role == "spectator" and not observer.actions
    assert "offers" not in observer.view and "held" not in observer.view
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        w.move(aid, "bob", stale)
    assert not w.host.interrupt_meeting(record["room_id"], record["meeting_id"], {"alice", "carol"})
    child_id, people = child(w, aid)
    snapshot = deepcopy(w.store.records)
    view = page(w, aid, "bob", child_id, people, 28)
    assert view.role == "spectator" and view.viewer_seat_id is None
    assert view.controller_generation is None and not view.actions
    rows = view.view["notebook_page"]
    assert [row["id"] for row in rows["rows"]] == list(range(29, 37))
    assert rows["total"] == 48
    assert page(w, aid, "alice", child_id, people, 28).view["notebook_page"] == rows
    assert (
        page(w, aid, "bob", child_id, people, 47).view["notebook_page"]["rows"][0]["kind"]
        == "bankruptcy"
    )
    assert w.store.records == snapshot


def test_retired_history_requires_current_entitlement_scope_and_revision():
    w, aid = setup()
    w.command(aid, "bob", "declare_bankruptcy")
    child_id, people = child(w, aid)
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        page(w, aid, "dave", child_id, people)  # ordinary spectator, even with grant
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        page(w, aid, "bob", "d" * 32, people)
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        page(w, aid, "bob", child_id, ("alice", "carol", "dave"))
    with pytest.raises(RoomError, match="STALE_VERSION"):
        page(w, aid, "bob", child_id, people, revision=w.record(aid)["revision"] - 1)
    w.denied.add("bob")
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        page(w, aid, "bob", child_id, people)
    assert w.store.records == before
    w.denied.remove("bob")
    # Corrupt/missing page is not an empty history or silent fallback.
    archived_key = f"activity_notebook_{aid}_0"
    saved_page = w.store.records.pop(archived_key)
    with pytest.raises((ActivityError, RoomError), match="ACTIVITY_STATE_UNAVAILABLE"):
        page(w, aid, "bob", child_id, people)
    w.store.records[archived_key] = saved_page
    assert page(w, aid, "bob", child_id, people).view["notebook_page"]["rows"][0]["id"] == 1


def test_retired_organizer_keeps_admin_control_not_game_control():
    w, aid = setup(debtor="seat_1")
    w.command(aid, "alice", "declare_bankruptcy")
    record = w.record(aid)
    assert record["retired_seats"] == ["seat_1"]
    assert w.store.records[p.lock_key("alice")] == p.lock_value(record, record["seats"][0])
    view = w.view(aid, "alice")
    assert view.view["retired"] == ["seat_1"] and not view.actions
    assert not {"offers", "held"} & view.view.keys()
    w.intent(aid, "alice", "transfer_propose", target=p.public_id("bob"))
    w.intent(aid, "bob", "transfer_accept")
    record = w.record(aid)
    assert record["organizer"] == "bob"
    assert w.store.records[p.lock_key("alice")] == {"activity_id": None}
    assert not w.host.interrupt_meeting(record["room_id"], record["meeting_id"], {"bob", "carol"})
    assert w.view(aid, "alice").role == "spectator"
