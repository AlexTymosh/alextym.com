from copy import deepcopy
from types import SimpleNamespace

import pytest

from sameplace.activities import early_rated as policy


def record():
    return {
        "id": "game",
        "state_revision": 3,
        "revision": 4,
        "config_json": "{}",
        "organizer": "a",
        "meeting_id": "meeting",
        "process_id": "process",
        "eligibility": "human_only",
        "lifecycle": "running",
        "deadline_ms": None,
        "seats": [
            {"seat_id": str(i), "uid": uid, "generation": 1, "connection": uid + "_1"}
            for i, uid in enumerate("abc")
        ],
        "retired_seats": ["0"],
        "game_master": {"uid": "master"},
    }


def test_requires_every_current_player_and_excludes_retired_organizer_and_master():
    row = record()
    vote = policy.proposal(row, 1000, "scope", "{}", {})
    assert vote["eligible"] == ["b", "c"] and not vote["accepted"]
    row["revision"] += 1
    assert not policy.accept(row, vote, "b")
    assert policy.current(row, vote, 1001, "scope")
    with pytest.raises(ValueError):
        policy.accept(row, vote, "b")
    with pytest.raises(ValueError):
        policy.accept(row, vote, "a")
    row["revision"] += 1
    assert policy.accept(row, vote, "c")


@pytest.mark.parametrize(
    "key,value",
    [
        ("state_revision", 5),
        ("config_json", '{"new": true}'),
        ("organizer", "b"),
        ("meeting_id", "new"),
        ("process_id", "new"),
        ("eligibility", "mixed"),
        ("deadline_ms", 5000),
        ("lifecycle", "completed"),
        ("revision", 8),
        ("retired_seats", ["0", "1"]),
    ],
)
def test_changed_binding_invalidates(key, value):
    row = record()
    vote = policy.proposal(row, 1000, "scope", "{}", {})
    row[key] = value
    assert not policy.current(row, vote, 1001, "scope")


def test_expiry_scope_generation_and_connection_fences():
    row = record()
    vote = policy.proposal(row, 1000, "scope", "{}", {})
    assert policy.current(row, vote, 120999, "scope")
    assert not policy.current(row, vote, 121000, "scope")
    assert not policy.current(row, vote, 1001, "other")
    for key, value in (("generation", 2), ("connection", "b_2")):
        changed = deepcopy(row)
        changed["seats"][1][key] = value
        assert not policy.current(changed, vote, 1001, "scope")


def test_requires_explicit_module_evaluator_and_ranking_capability():
    row = record()
    caps = SimpleNamespace(rankings=True)
    module = SimpleNamespace(manifest=lambda: SimpleNamespace(capabilities=caps))
    assert not policy.supported(module, row)
    module.early_rated_result = lambda state: {}
    assert not policy.supported(module, row)
    module.project_result = lambda result: result
    assert policy.supported(module, row)
    caps.rankings = False
    assert not policy.supported(module, row)


def test_deadline_expiry_fences_vote_before_deadline_callback():
    row = record()
    row["deadline_ms"] = 5000
    vote = policy.proposal(row, 1000, "scope", "{}", {})
    assert policy.current(row, vote, 4999, "scope")
    assert not policy.current(row, vote, 5000, "scope")


def test_opt_in_rated_vote_requires_no_active_deadline():
    row = record()
    module = SimpleNamespace(
        manifest=lambda: SimpleNamespace(capabilities=SimpleNamespace(rankings=True)),
        early_rated_result=lambda state: {},
        project_result=lambda result: result,
        early_rated_requires_idle_deadline=True,
    )
    assert policy.supported(module, row)
    row["deadline_ms"] = 5000
    assert not policy.supported(module, row)
    module.early_rated_requires_idle_deadline = False
    assert policy.supported(module, row)
    module.early_rated_requires_idle_deadline = True
    row["deadline_ms"] = None
    assert policy.supported(module, row)
