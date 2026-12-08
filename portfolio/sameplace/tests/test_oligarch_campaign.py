"""Campaign integrity tests; the actual domain smoke is intentionally small."""

from collections import Counter

import pytest
from oligarch_campaign import (
    atomic_json,
    case,
    plan,
    read_json,
    run_case,
    summarize,
    validate_shard,
)


def settings(total=2):
    return {
        "total": total,
        "max_commands": 10,
        "edition": "zaporizhzhia",
        "edition_digest": "digest",
    }


def row(seed, outcome="capped"):
    return {
        **case(seed),
        "edition": "zaporizhzhia",
        "edition_digest": "digest",
        "outcome": outcome,
        "error": {"type": "Example"} if outcome == "error" else None,
        "result_kind": "classic" if outcome == "completed" else None,
        "commands": 10,
        "actions": {"roll": 10},
        "journal": 3,
        "retired": 0,
        "peak_state_bytes_sampled": 20,
        "peak_page_bytes": 0,
    }


def test_default_campaign_balanced():
    counts = Counter(
        (r["seats"], r["mode"], r["strategy"], r["trades"]) for r in map(case, range(10000))
    )
    assert len(counts) == 40
    assert set(counts.values()) == {250}
    assert plan(10000, 100)[-1] == (9900, 10000)
    assert plan(205, 100) == [(0, 100), (100, 200), (200, 205)]


def test_atomic_shard_roundtrip(tmp_path):
    data = {"settings": settings(), "range": [0, 2], "matches": [row(0), row(1)]}
    target = tmp_path / "shard.json"
    atomic_json(target, data)
    assert validate_shard(read_json(target), settings(), 0, 2) == data["matches"]
    assert not target.with_suffix(".json.tmp").exists()


@pytest.mark.parametrize(
    "mutate",
    [
        lambda d: d["matches"].pop(),
        lambda d: d["matches"].__setitem__(1, row(0)),
        lambda d: d["matches"][0].update(edition_digest="other"),
        lambda d: d["matches"][0].update(seats=6),
        lambda d: d["matches"][0].update(commands=9),
        lambda d: d["matches"][0].update(error={"message": "hidden"}),
        lambda d: d["matches"][0].update(result_kind="classic"),
        lambda d: d["settings"].update(max_commands=9),
    ],
)
def test_reject_inconsistent_shards(mutate):
    data = {"settings": settings(), "range": [0, 2], "matches": [row(0), row(1)]}
    mutate(data)
    with pytest.raises(ValueError):
        validate_shard(data, settings(), 0, 2)


def test_censored_classic_distinct_from_completed():
    result = summarize([row(0), row(1, "completed")], settings())
    assert result["campaign_passed"]
    assert result["outcomes"] == {"capped": 1, "completed": 1}
    assert not summarize([row(0)], settings())["campaign_passed"]


def test_express_cap_and_error_are_not_passes():
    assert not summarize([row(10)], settings(1))["campaign_passed"]
    result = summarize([row(0, "error")], settings(1))
    assert not result["campaign_passed"]
    assert result["errors"][0]["seed"] == 0


@pytest.mark.parametrize("seed", [0, 19, 58])
def test_production_city_smoke(seed):
    result = run_case((seed, 200, 120000))
    assert result["edition"] == "zaporizhzhia"
    assert (
        result["edition_digest"]
        == "c90933b0bbfc215031b049ce72bb06d4e3aa2e556c0a1692f504b98f17fe224d"
    )
    assert result["error"] is None, result
    if result["mode"] == "express":
        assert result["outcome"] == "completed", result


def test_express_deadline_precedes_auction_without_bids_seed_155():
    result = run_case((155, 2000, 1_800_000))
    assert result["seats"] == 4 and result["trades"] is True
    assert result["strategy"] == "conservative" and result["mode"] == "express"
    assert result["error"] is None, result
    assert result["outcome"] == "completed", result
    assert result["result_kind"] == "express", result
    assert result["actions"]["express"] == 1
