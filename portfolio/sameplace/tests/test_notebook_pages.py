"""Independent pagination regression checks; no external services."""

from copy import deepcopy

import pytest
from sameplace.games.preferans_activity.notebook_pages import notebook_page


def sheet(count=47):
    return {
        "exact": True,
        "hill": [list(range(1, count + 1)), [], []],
        "pool": [[], [], []],
        "vists": [[[], [], []] for _ in range(3)],
        "steps": [
            {
                "kind": "manual",
                "entries": [
                    {
                        "field": "hill",
                        "seat": 0,
                        "against": None,
                        "index": i,
                        "delta": 1,
                        "reason": "Correction",
                    }
                    for i in range(count)
                ],
            }
        ],
    }


def test_pages_split_large_step_without_missing_entries():
    source = sheet()
    before = deepcopy(source)
    pages = [notebook_page(source, offset) for offset in (0, 20, 40)]
    assert [page["next_offset"] for page in pages] == [20, 40, None]
    assert [len(page["rows"]) for page in pages] == [20, 20, 7]
    rows = [row for page in pages for row in page["rows"]]
    assert [row["balance"] for row in rows] == list(range(1, 48))
    assert all(row["step"] == 1 for row in rows)
    assert source == before


@pytest.mark.parametrize("offset", [-1, True, 47, 1000000000000])
def test_invalid_offsets(offset):
    with pytest.raises(ValueError):
        notebook_page(sheet(), offset)


def test_incomplete_legacy_and_empty_history():
    source = sheet()
    source["exact"] = False
    assert notebook_page(source, 0) == {
        "exact": False,
        "offset": 0,
        "total": 0,
        "next_offset": None,
        "rows": [],
    }
    assert notebook_page(sheet(0), 0)["exact"]
    assert notebook_page(sheet(0), 0)["rows"] == []
