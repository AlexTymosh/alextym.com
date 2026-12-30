"""Pure migration planning: no provider calls, no writes, no private output."""

from copy import deepcopy

import pytest

from sameplace.decor.retirement_migration import prepare

RID = "a" * 32
KEY = "room_" + RID


def world(interior="memory_wall"):
    return {
        KEY: {
            "schema_version": 1,
            "id": RID,
            "status": "archived",
            "version": 5,
            "capacity": 4,
            "interior": interior,
            "members": {"private-uid": {"status": "active", "roles": []}},
            "invites": {},
            "name": "private-name",
            "transfer": None,
        },
        "activity_test": {"room_id": RID, "private": "private-state"},
    }


@pytest.mark.parametrize(
    "source,target", [("memory_wall", "memory_wall_v11"), ("film_strip", "window_house")]
)
def test_exact_fields_and_no_mutation(source, target):
    records = world(source)
    before = deepcopy(records)
    report, private = prepare(records, {RID})
    assert records == before
    assert report["ready_for_review"] and report["firestore_writes"] == 0
    assert report["firestore_deletes"] == 0
    assert private[KEY]["before"] == before[KEY]
    assert private[KEY]["after"] == {**before[KEY], "interior": target, "version": 6}
    assert "private" not in str(report)
    assert set(private) == {KEY}


def test_retired_cached_cover_only_is_removed_from_proposal():
    records = world()
    records[KEY]["catalogue_cover"] = {"asset": "memory_wall", "revision": 1}
    report, private = prepare(records, {RID})
    assert report["ready_for_review"]
    assert report["changes"][0]["remove_stale_cover"]
    assert "catalogue_cover" not in private[KEY]["after"]
    assert "catalogue_cover" in records[KEY]


@pytest.mark.parametrize("case", ["active", "decor", "version", "extra", "missing", "library"])
def test_unexpected_data_blocks_entire_proposal(case):
    records = world()
    if case == "active":
        records[KEY]["status"] = "active"
    elif case == "decor":
        records["decor_" + RID] = {"scenes": {}}
    elif case == "version":
        records[KEY]["version"] = True
    elif case == "extra":
        rid = "b" * 32
        records["room_" + rid] = {**records[KEY], "id": rid}
    elif case == "missing":
        records[KEY]["interior"] = "window_house"
    elif case == "library":
        records["scene_library_test"] = {"templates": [{"scene": {"background": "film_strip"}}]}
    report, _ = prepare(records, {RID})
    assert not report["ready_for_review"] and report["blockers"]
