"""Bounded maintenance, exact discard fences, and immutable neighboring games."""

from copy import deepcopy
from types import SimpleNamespace

import pytest

from sameplace.activities import notebook_archive as archive
from sameplace.activities.discard_retention import scrub_discarded_notebook
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import MemoryStore

ROOM = "a" * 32
GAME = "b" * 32
OTHER = "c" * 32
ACTIVITY = "activity_" + GAME
PAGE0 = f"activity_notebook_{GAME}_0"
PAGE1 = f"activity_notebook_{GAME}_2"
MARKER = f"activity_notebook_reversal_{GAME}_1"
STATE = "activity_state_" + GAME
INDEX = "activity_index_" + ROOM


def fixture():
    store = MemoryStore()
    module = SimpleNamespace(notebook_archive_page_size=2)
    record = {
        "id": GAME,
        "room_id": ROOM,
        "schema_version": 1,
        "revision": 17,
        "lifecycle": "abandoned",
        "discarded": True,
        "result_available": False,
        "state_revision": None,
        "pending_result": None,
        "receipts": {"receipt": {"fingerprint": "unchanged"}},
    }

    def create(unit):
        archive.append(
            unit,
            record,
            module,
            (
                {"offset": 0, "rows": [{"id": 1, "kind": "adjustment"}, {"id": 2}]},
                {"offset": 2, "rows": [{"id": 3, "kind": "adjustment", "reverses": 1}, {"id": 4}]},
            ),
        )
        unit.set(ACTIVITY, record)
        unit.set(STATE, {"revision": 17, "discarded": True})
        unit.set(INDEX, {"active": OTHER, "ids": [OTHER], "unfinished": [OTHER]})
        unit.set("activity_result_" + OTHER, {"preserve": True})
        unit.set("activity_notebook_" + OTHER + "_0", {"preserve": True})

    store.run(create)
    return store


def scrub(store, *, apply=False):
    return scrub_discarded_notebook(store, ROOM, GAME, apply=apply)


def test_dry_run_is_read_only():
    store = fixture()
    before = deepcopy(store.records)
    result = scrub(store)
    assert result == {
        "applied": False,
        "pages": 1,
        "markers": 1,
        "remaining_rows": 4,
        "remaining_after_apply": 2,
        "writes": 0,
        "planned_writes": 3,
    }
    assert store.records == before


def test_batches_preserve_receipts_and_other_activity():
    store = fixture()
    before = deepcopy(store.records)
    result = scrub(store, apply=True)
    assert result["writes"] == 3 and result["remaining_rows"] == 2
    assert store.records[PAGE0] == before[PAGE0]
    for key in (PAGE1, MARKER):
        assert store.records[key] == {"schema_version": 1, "activity_id": GAME, "discarded": True}
    assert store.records[ACTIVITY] == {**before[ACTIVITY], "notebook_archived": 2}
    result = scrub(store, apply=True)
    assert result["writes"] == 2 and result["remaining_rows"] == 0
    assert store.records[PAGE0]["discarded"] is True
    for key in before.keys() - {ACTIVITY, PAGE0, PAGE1, MARKER}:
        assert store.records[key] == before[key]
    final = deepcopy(store.records)
    assert scrub(store, apply=True)["writes"] == 0
    assert store.records == final


@pytest.mark.parametrize(
    "key, change",
    [
        (ACTIVITY, {"discarded": False}),
        (ACTIVITY, {"lifecycle": "running"}),
        (ACTIVITY, {"lifecycle": "completed"}),
        (ACTIVITY, {"state_revision": 17}),
        (ACTIVITY, {"result_available": True}),
        (ACTIVITY, {"id": OTHER}),
        (INDEX, {"active": GAME}),
        (INDEX, {"ids": [GAME]}),
        (INDEX, {"unfinished": [GAME]}),
        (STATE, {"state_json": "private"}),
        (PAGE1, {"activity_id": OTHER}),
        (MARKER, {"reversal": 4}),
    ],
)
def test_invalid_record_or_archive_fails_without_writes(key, change):
    store = fixture()
    store.records[key].update(change)
    before = deepcopy(store.records)
    with pytest.raises(RoomError):
        scrub(store, apply=True)
    assert store.records == before


def test_existing_result_and_wrong_room_are_rejected():
    store = fixture()
    before = deepcopy(store.records)
    with pytest.raises(RoomError):
        scrub_discarded_notebook(store, OTHER, GAME, apply=True)
    assert store.records == before
    store.records["activity_result_" + GAME] = {"preserve": True}
    before = deepcopy(store.records)
    with pytest.raises(RoomError, match="RESULT_ALREADY_EXISTS"):
        scrub(store, apply=True)
    assert store.records == before


def test_missing_marker_and_invalid_identity_are_rejected():
    store = fixture()
    store.records.pop(MARKER)
    before = deepcopy(store.records)
    with pytest.raises(RoomError):
        scrub(store, apply=True)
    with pytest.raises(RoomError, match="INVALID_REQUEST"):
        scrub_discarded_notebook(store, ROOM, "../bad", apply=True)
    assert store.records == before


def test_no_archive_creates_no_documents():
    store = fixture()
    store.records[ACTIVITY].pop("notebook_archived")
    for key in (PAGE0, PAGE1, MARKER):
        store.records.pop(key)
    before = deepcopy(store.records)
    assert scrub(store, apply=True)["writes"] == 0
    assert store.records == before
