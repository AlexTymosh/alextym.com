"""Full-checkout integration: real shared ADR 0018 host plus Oligarch adapter."""

from copy import deepcopy
from dataclasses import replace

import pytest
from sameplace.activities import persistence as p
from sameplace.rooms.service import RoomError

from test_oligarch_host_retirement import child, page, setup
from test_oligarch_market import bundle


def scoped_proof(w, aid, child_id, people, uid):
    return replace(
        w.proof(uid, people=people),
        scope_members=people,
        scope_id=child_id,
        scope_activity=aid,
    )


@pytest.mark.parametrize("technical", [False, True])
def test_handoff_after_retirement_preserves_archive_and_exact_clock(technical):
    w, aid = setup()
    w.command(aid, "bob", "declare_bankruptcy")
    w.command(
        aid,
        "alice",
        "trade_propose",
        {"recipient": "seat_3", "give": bundle(money=100), "receive": bundle(), "counter_id": None},
    )
    stale = w.move_request(aid, "carol")
    assert w.view(aid, "carol").view["offers"]
    child_id, _ = child(w, aid)
    w.clock += 3000
    if technical:
        record = w.record(aid)
        assert w.host.interrupt_meeting(record["room_id"], record["meeting_id"], {"alice", "dave"})
        people = ("alice", "dave")
    else:
        w.intent(aid, "alice", "pause_propose")
        w.intent(aid, "carol", "pause_accept")
        people = ("alice", "carol", "dave")
    before = w.timed(aid)
    budget = w.record(aid)["remaining_ms"]
    archives = {
        k: deepcopy(v) for k, v in w.store.records.items() if k.startswith("activity_notebook_")
    }
    w.clock += 10_000_000

    def proof(uid):
        return scoped_proof(w, aid, child_id, people, uid)

    w.intent(
        aid,
        "alice",
        "replacement_propose",
        target=p.public_id("dave"),
        seat_id="seat_3",
        proof=proof("alice"),
    )
    assert set(w.record(aid)["vote"]["eligible"]) == set(people)
    for uid in people:
        w.intent(aid, uid, "replacement_accept", proof=proof(uid))
    record = w.record(aid)
    assert record["retired_seats"] == ["seat_2"]
    assert record["seats"][2]["uid"] == "dave" and record["eligibility"] == "mixed"
    assert record["remaining_ms"] == budget and record["deadline_ms"] is None
    assert w.timed(aid) == replace(before, game=replace(before.game, offers=()))
    assert all(w.store.records[k] == v for k, v in archives.items())
    assert w.view(aid, "carol").role == "spectator" and "offers" not in w.view(aid, "carol").view
    assert w.view(aid, "dave").view["offers"] == []
    # A retired player remains entitled to historical rows, not a replacement predecessor.
    all_people = ("alice", "bob", "carol", "dave")
    rows = page(w, aid, "bob", child_id, all_people, 28).view["notebook_page"]
    assert [row["id"] for row in rows["rows"]] == list(range(29, 37))
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        page(w, aid, "carol", child_id, all_people, 28)
    for uid in ("alice", "dave"):
        w.intent(aid, uid, "ready", proof=proof(uid))
    w.intent(aid, "alice", "resume", proof=proof("alice"))
    assert w.record(aid)["deadline_ms"] == w.clock + budget
    assert w.timed(aid) == replace(
        before, game=replace(before.game, offers=()), paused=False, anchor_ms=w.clock
    )
    assert w.store.records[p.lock_key("dave")]["activity_id"] == aid
    assert w.store.records[p.lock_key("carol")] == {"activity_id": None}
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        w.move(aid, "carol", stale)


def test_cannot_handoff_while_counter_is_active():
    from test_oligarch_host_recovery import OligarchWorld

    w = OligarchWorld()
    aid = w.start()
    w.start_counter(aid)
    w.intent(aid, "alice", "pause_propose")
    w.intent(aid, "bob", "pause_accept")
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="NOT_SUPPORTED"):
        w.intent(aid, "alice", "replacement_propose", target=p.public_id("carol"), seat_id="seat_2")
    assert w.store.records == before
