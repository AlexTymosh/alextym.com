"""Generic archive persistence contract; no module-specific branching in the store."""

from copy import deepcopy
from types import SimpleNamespace

import pytest
from sameplace.activities import notebook_archive as archive
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import MemoryStore


def module():
    return SimpleNamespace(
        notebook_archive_page_size=32,
        archived_notebook_reference=lambda action, payload: (
            payload.get("reverses") if action == "score_adjust" else None
        ),
    )


def page(offset, *, reverses=None):
    rows = [{"id": offset + i + 1, "kind": "adjustment", "delta": {"a": 1}} for i in range(32)]
    if reverses is not None:
        rows[0]["reverses"] = reverses
    return {"offset": offset, "rows": rows}


def create_pages(store, pages):
    def run(unit):
        record = unit.get("record") or {"id": "test-session"}
        archive.append(unit, record, module(), tuple(pages))
        unit.set("record", record)

    store.run(run)


def test_append_and_cross_boundary_exact_reads():
    store = MemoryStore()
    create_pages(store, [page(0), page(32)])
    record = store.records["record"]
    assert record["notebook_archived"] == 64
    rows = store.run(lambda unit: archive.read_rows(unit, record, module(), 28, 8))
    assert [r["id"] for r in rows] == list(range(29, 37))
    original = deepcopy(store.records)
    rows[0]["delta"]["a"] = 99
    assert store.records == original
    with pytest.raises(RoomError, match="INVALID_MODULE_TRANSITION"):
        create_pages(store, [page(32)])
    assert store.records == original


def test_archive_reversal_index_only_when_reversal_leaves_tail():
    store = MemoryStore()
    create_pages(store, [page(0)])

    def reference(unit):
        return archive.reference(
            unit, unit.get("record"), module(), "score_adjust", {"reverses": 2}
        )

    assert store.run(reference)["id"] == 2
    create_pages(store, [page(32, reverses=2)])
    with pytest.raises(RoomError, match="ILLEGAL_ACTION"):
        store.run(reference)
    assert store.records["activity_notebook_reversal_test-session_2"]["reversal"] == 33


def test_append_rollback_invalid_id_and_reversal_marker():
    store = MemoryStore()
    create_pages(store, [page(0)])
    original = deepcopy(store.records)

    def abort(unit):
        record = unit.get("record")
        archive.append(unit, record, module(), (page(32, reverses=2),))
        unit.set("record", record)
        raise RuntimeError("transaction abort")

    with pytest.raises(RuntimeError, match="transaction abort"):
        store.run(abort)
    assert store.records == original
    invalid = page(64)
    invalid["rows"][0]["id"] = 0
    with pytest.raises(RoomError, match="INVALID_MODULE_TRANSITION"):
        create_pages(store, [page(32, reverses=2), invalid])
    assert store.records == original


def test_missing_page_and_unopted_module_fail_closed():
    store = MemoryStore()
    create_pages(store, [page(0)])
    record = store.records["record"]
    store.records.pop("activity_notebook_test-session_0")
    with pytest.raises(RoomError, match="ACTIVITY_STATE_UNAVAILABLE"):
        store.run(lambda unit: archive.read_rows(unit, record, module(), 0, 1))
    with pytest.raises(RoomError, match="INVALID_MODULE_TRANSITION"):
        store.run(lambda unit: archive.append(unit, {"id": "other"}, object(), (page(0),)))


def test_empty_transition_and_ordinary_action_do_not_touch_archive():
    class ForbiddenUnit:
        def get(self, key):
            raise AssertionError(key)

        def set(self, key, value):
            raise AssertionError(key)

    unit = ForbiddenUnit()
    record = {"id": "test-session", "notebook_archived": 32}
    archive.append(unit, record, object(), ())
    assert archive.reference(unit, record, module(), "place", {}) is None
    assert archive.reference(unit, record, module(), "score_adjust", {"reverses": 40}) is None
