"""Full-checkout transaction gates for Oligarch's existing SDK archive."""

from copy import deepcopy
from dataclasses import replace

import pytest
from sameplace.activities import persistence as p
from sameplace.games.oligarch.domain import clocks, economy
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch_activity import codec
from sameplace.rooms.service import RoomError

from test_oligarch_host_recovery import OligarchWorld
from test_oligarch_host_retirement import child, page
from test_oligarch_market import bundle
from test_oligarch_turns import active


class CountedRecords(dict):
    def __init__(self, records):
        super().__init__(records)
        self.reads = []

    def get(self, key, default=None):
        self.reads.append(key)
        return super().get(key, default)

    def archive_reads(self):
        return [key for key in self.reads if key.startswith("activity_notebook_")]


def position():
    w = OligarchWorld()
    aid = w.start()
    ed = w.edition
    game = active(ed, seats=("seat_1", "seat_2"), seat="seat_1")
    ledger = game.economy
    for _ in range(47):
        change = economy.bank_payment(ed, ledger, "seat_1", 1, credit=True)
        assert not change.pages
        ledger = change.state
    timed = clocks.attach(ed, replace(game, economy=ledger), now_ms=w.clock, express_ms=1_800_000)

    def install(unit):
        record = p.activity(unit, w.record(aid)["room_id"], aid)
        record["revision"] += 1
        p.write_state(unit, record, w.module, codec.pack(ed, timed, started=True))
        record.update(remaining_ms=1_800_000, deadline_ms=w.clock + 1_800_000)
        p.save_activity(unit, record)

    w.store.run(install)
    w.store.records = CountedRecords(w.store.records)
    return w, aid


def offer(w, aid, sender="alice", recipient="seat_2"):
    w.command(
        aid,
        sender,
        "trade_propose",
        {
            "recipient": recipient,
            "give": bundle(money=100),
            "receive": bundle(),
            "counter_id": None,
        },
    )
    return w.move_request(aid, "bob" if sender == "alice" else "alice").model_copy(
        update={"action": "trade_accept", "payload": {"offer_id": w.timed(aid).game.offer_seq}}
    )


def test_archive_commit_and_receipt_replay_do_not_repeat_postings():
    w, aid = position()
    command = offer(w, aid)
    w.store.records.reads.clear()
    receipt = w.move(aid, "bob", command)
    key = f"activity_notebook_{aid}_0"
    assert w.store.records.archive_reads() == [key]
    assert w.record(aid)["notebook_archived"] == 32
    assert w.timed(aid).game.economy.count == 48
    before = deepcopy(dict(w.store.records))
    w.store.records.reads.clear()
    assert w.move(aid, "bob", command) == receipt
    assert w.store.records.archive_reads() == []
    assert dict(w.store.records) == before
    w.store.records.reads.clear()
    w.view(aid, "alice")
    w.view(aid, "bob")
    assert w.store.records.archive_reads() == []


def test_archive_and_state_rollback_when_write_fails(monkeypatch):
    w, aid = position()
    command = offer(w, aid)
    key = f"activity_notebook_{aid}_0"
    before = deepcopy(dict(w.store.records))
    original = p.write_state

    def fail_after_staging(unit, record, module, state):
        assert key in unit.writes
        original(unit, record, module, state)
        raise RuntimeError("injected failure after staged state and archive")

    with monkeypatch.context() as patch:
        patch.setattr(p, "write_state", fail_after_staging)
        with pytest.raises(RuntimeError, match="injected failure"):
            w.move(aid, "bob", command)
    assert dict(w.store.records) == before
    w.move(aid, "bob", command)
    assert w.record(aid)["notebook_archived"] == 32
    assert w.timed(aid).game.economy.count == 48


def test_archive_reads_are_bounded_and_reconcile_after_recovery():
    w, aid = position()
    for index in range(65):
        sender, recipient, acceptor = (
            ("alice", "seat_2", "bob") if index % 2 == 0 else ("bob", "seat_1", "alice")
        )
        command = offer(w, aid, sender, recipient)
        w.store.records.reads.clear()
        w.move(aid, acceptor, command)
        assert len(w.store.records.archive_reads()) <= 1
    ledger = w.timed(aid).game.economy
    assert ledger.count == 112 and ledger.archived == 96
    pages = []
    for offset in range(0, ledger.archived, 32):
        stored = w.store.records[f"activity_notebook_{aid}_{offset}"]
        rows = p.JSON_OBJECT.validate_json(stored["rows_json"], strict=True)["rows"]
        pages.append(economy.Page(offset, tuple(codec.decode_entry(r) for r in rows)))
    assert reconcile(w.edition, ledger, pages)
    child_id, people = child(w, aid)
    before = deepcopy(dict(w.store.records))
    for offset, expected in ((28, 2), (92, 1), (104, 0)):
        w.store.records.reads.clear()
        view = page(w, aid, "alice", child_id, people, offset).view["notebook_page"]
        assert [row["id"] for row in view["rows"]] == list(range(offset + 1, offset + 9))
        assert len(w.store.records.archive_reads()) == expected
    assert dict(w.store.records) == before
    w.restart()
    assert w.host.reconcile(w.actor("alice"), "friday", w.proof("alice")) == aid
    w.ready(aid)
    w.intent(aid, "alice", "resume")
    assert w.timed(aid).game.economy == ledger
    assert reconcile(w.edition, w.timed(aid).game.economy, pages)
    with pytest.raises(RoomError, match="STALE_VERSION"):
        page(w, aid, "alice", child_id, people, revision=w.record(aid)["revision"] - 1)
