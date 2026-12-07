"""Actual SDK/MemoryStore archive integration; run in full checkout."""

from copy import deepcopy
from dataclasses import replace

import pytest
from sameplace.activities import notebook_archive, persistence as p
from sameplace.activities.host import ActivityHost
from sameplace.activities.ports import ActivityError
from sameplace.games.domino_activity.adapter import _load
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError

from test_domino_activity import DominoWorld
from test_domino_followup_domain import finish, review
from test_domino_followup_sdk import command, inject, start


class CountedRecords(dict):
    def __init__(self, records):
        super().__init__(records)
        self.reads = []

    def get(self, key, default=None):
        self.reads.append(key)
        return super().get(key, default)

    def archive_reads(self):
        return [k for k in self.reads if k.startswith("activity_notebook_")]


def game_world():
    w = DominoWorld()
    aid = start(w, ("alice", "bob"))
    s, actor = review(("seat_1", "seat_2"))
    inject(w, aid, finish(s, actor))
    w.store.records = CountedRecords(w.store.records)
    return w, aid


def adjust(w, aid, amount=1, **extra):
    return command(
        w,
        aid,
        "alice",
        "score_adjust",
        {"delta": {"seat_2": amount}, "reason": "Correction", **extra},
    )


def stored(w, aid):
    return w.store.run(lambda unit: _load(p.read_state(unit, w.record(aid), w.module)))


def archive_docs(w):
    return {
        k: deepcopy(v) for k, v in w.store.records.items() if k.startswith("activity_notebook_")
    }


def joined(w, aid, uid):
    room_id = w.record(aid)["room_id"]
    child_id = "c" * 32
    members = ("alice", "bob", "carol")
    if not w.store.run(lambda unit: child_rooms.find(unit, room_id, child_id)):
        w.store.run(
            lambda unit: child_rooms.create(
                unit,
                room_id,
                child_id,
                w.record(aid)["module"],
                p.public_id("alice"),
                [p.public_id(u) for u in members],
                True,
                activity_id=aid,
            )
        )
    return replace(w.proof(uid), scope_members=members, scope_id=child_id, scope_activity=aid)


def page(w, aid, uid, offset, revision=None):
    proof = joined(w, aid, uid)
    rev = w.record(aid)["revision"] if revision is None else revision
    view = w.host.view(
        w.actor(uid), "friday", aid, proof, notebook_offset=offset, notebook_revision=rev
    )
    return view.view["notebook_page"]


def test_host_long_notebook_bounded_reads_reversal_and_recovery():
    w, aid = game_world()
    adjust(w, aid, 10)  # id 2, later reversed after archival
    for i in range(260):
        adjust(w, aid, 1 if i % 2 == 0 else -1)
    snapshot = stored(w, aid)
    assert snapshot["journal_offset"] > 220
    assert snapshot["journal_offset"] == w.record(aid)["notebook_archived"]
    assert w.view(aid, "alice").view["notebook_count"] == 262
    assert len(snapshot["journal"]) < 48
    assert snapshot["scores"]["seat_2"] == 140

    # Views and ordinary corrections do not read old pages, and the exact
    # original request receipt bypasses even archival reversal resolution.
    w.store.records.reads.clear()
    w.view(aid, "alice")
    w.view(aid, "bob")
    w.view(aid, "carol")
    assert not w.store.records.archive_reads()
    old_pages = archive_docs(w)
    w.store.records.reads.clear()
    adjust(w, aid, 1)
    assert not w.store.records.archive_reads()
    assert archive_docs(w) == old_pages

    request = w.move_request(aid, "alice").model_copy(
        update={
            "action": "score_adjust",
            "payload": {"delta": {"seat_2": -10}, "reason": "Reverse", "reverses": 2},
        }
    )
    w.store.records.reads.clear()
    receipt = w.move(aid, "alice", request)
    assert len(w.store.records.archive_reads()) == 2  # one page + one reversal marker
    w.store.records.reads.clear()
    assert w.move(aid, "alice", request) == receipt
    assert not w.store.records.archive_reads()
    assert w.view(aid, "alice").view["scores"]["seat_2"] == 131
    with pytest.raises((ActivityError, RoomError), match="ILLEGAL_ACTION"):
        adjust(w, aid, -10, reverses=2)

    # Once the reversal itself is archived the persistent marker rejects a
    # different request ID too, after all old rows leave the active state.
    for i in range(64):
        adjust(w, aid, 1 if i % 2 == 0 else -1)
    marker = f"activity_notebook_reversal_{aid}_2"
    assert marker in w.store.records
    with pytest.raises(RoomError, match="ILLEGAL_ACTION"):
        adjust(w, aid, -10, reverses=2)
    assert all(w.store.records[k] == v for k, v in old_pages.items())

    # A page crossing a storage page boundary and one crossing into the live tail.
    joined(w, aid, "alice")
    w.store.records.reads.clear()
    crossing = page(w, aid, "alice", 28)
    assert [r["id"] for r in crossing["rows"]] == list(range(29, 37))
    assert len(w.store.records.archive_reads()) == 2
    cursor = w.record(aid)["notebook_archived"]
    crossing = page(w, aid, "alice", cursor - 4)
    assert [r["id"] for r in crossing["rows"]] == list(range(cursor - 3, cursor + 5))
    with pytest.raises(RoomError, match="STALE_VERSION"):
        page(w, aid, "alice", 0, w.record(aid)["revision"] - 1)
    w.store.records.reads.clear()
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        page(w, aid, "carol", 0)
    assert not w.store.records.archive_reads()

    # Recovery and complete replay of notebook rows from a new host process.
    before = stored(w, aid)
    old_pages = archive_docs(w)
    w.host = ActivityHost(
        w.store, w.registry, w.access, now=lambda: w.clock, process_id="process_two"
    )
    assert w.host.reconcile(w.actor("alice"), "friday", w.proof("alice")) == aid
    w.ready(aid)
    w.intent(aid, "alice", "resume")
    assert stored(w, aid) == before
    assert archive_docs(w) == old_pages
    rows = []
    offset = 0
    while offset is not None:
        current = page(w, aid, "alice", offset)
        assert current["exact"]
        rows.extend(current["rows"])
        offset = current["next_offset"]
    assert [r["id"] for r in rows] == list(range(1, 329))
    assert rows[-1]["after"] == before["scores"]
    command(w, aid, "alice", "confirm_round")
    assert w.record(aid)["lifecycle"] == "completed"
    assert page(w, aid, "alice", 0)["rows"] == rows[:8]


def test_archive_transaction_rollback_and_missing_page_fails_closed():
    w, aid = game_world()
    size = w.module.notebook_archive_page_size
    rows = [{"id": i + 1, "kind": "round"} for i in range(size)]
    before = dict(deepcopy(w.store.records))

    def abort(unit):
        record = p.activity(unit, w.record(aid)["room_id"], aid)
        notebook_archive.append(unit, record, w.module, ({"offset": 0, "rows": rows},))
        p.save_activity(unit, record)
        raise RuntimeError("abort after staging")

    with pytest.raises(RuntimeError, match="abort after staging"):
        w.store.run(abort)
    assert dict(w.store.records) == before
    for _ in range(50):
        adjust(w, aid)
    key = f"activity_notebook_{aid}_0"
    assert key in w.store.records
    saved = w.store.records.pop(key)
    with pytest.raises(RoomError, match="ACTIVITY_STATE_UNAVAILABLE"):
        page(w, aid, "alice", 0)
    w.store.records[key] = saved
    assert page(w, aid, "alice", 0)["rows"][0]["id"] == 1


def test_P05_P06_same_rules_new_roster_requires_ready_but_no_reapproval():
    w = DominoWorld()
    first = w.create()
    w.ready(first)
    w.intent(first, "alice", "abandon_propose")
    assert w.record(first)["lifecycle"] == "abandoned"
    second = w.create(uids=("alice", "carol"))
    assert w.view(second, "alice").view["rules_confirmation"]["previously_confirmed"]
    assert not w.view(second, "carol").view["rules_confirmation"]["previously_confirmed"]
    assert all(not seat["ready"] for seat in w.record(second)["seats"])
    w.intent(second, "alice", "ready")
    with pytest.raises(RoomError, match="PLAYERS_NOT_READY"):
        w.intent(second, "alice", "start")
    w.intent(second, "carol", "ready")
    w.intent(second, "alice", "start")
    assert w.record(second)["lifecycle"] == "running"
