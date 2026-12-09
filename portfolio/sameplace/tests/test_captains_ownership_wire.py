"""Compact full projections retain all domain information and role restrictions."""

import json
from random import Random

import pytest
from sameplace.games.battle_of_captains import game
from sameplace.games.battle_of_captains.maps import tropical
from sameplace.games.battle_of_captains_activity.ownership_wire import encode_owners
from sameplace.games.battle_of_captains_activity.runtime_adapter import CaptainsEngine


def decode(value):
    if value.startswith("d1:"):
        return [int(digit) - 2 for digit in value[3:]]
    assert value.startswith("r1:")
    return [
        int(digit) - 2
        for run in value[3:].split(",")
        for digit, count in [run.split(":")]
        for _ in range(int(count))
    ]


def test_shared_codec_vectors():
    assert encode_owners([-1] * 16) == "r1:1:16"
    assert encode_owners(list(range(-2, 8))) == "d1:0123456789"
    assert encode_owners([0, 0, -2, -1] + [-1] * 12) == "r1:2:2,0:1,1:13"


@pytest.mark.parametrize("size", [16, 576, 5476, 16384])
def test_dense_and_fragmented_roundtrip(size):
    rng = Random(size)
    for owners in ([-1] * size, [rng.randrange(-2, 8) for _ in range(size)]):
        encoded = encode_owners(owners)
        assert len(encoded) <= size + 3
        assert decode(encoded) == owners


@pytest.mark.parametrize("owners", [[], [-3], [8], [-1] * 16385])
def test_invalid_owners(owners):
    with pytest.raises(ValueError):
        encode_owners(owners)


@pytest.mark.parametrize("mode", ["aggressive", "guest"])
def test_real_projection_roundtrip_and_size(mode):
    state = game.create(tropical(8), game.Rules(mode=mode), [None] * 8, 17)
    engine = CaptainsEngine()
    for tick in range(121):
        if tick in (0, 60, 120):
            logical = game.project(state)
            for role, detail in (("player", 0), ("spectator", "public_board")):
                compact = engine.project_for(state, role, detail)
                assert isinstance(compact["owners"], str)
                assert len(json.dumps(compact, separators=(",", ":"))) < 0.5 * len(
                    json.dumps(logical, separators=(",", ":"))
                )
                compact["owners"] = decode(compact["owners"])
                assert compact == logical
            assert engine.project(state) == logical
            assert set(engine.project_for(state, "spectator", "public_summary")) == {
                "tick",
                "remaining_ticks",
                "areas",
                "boats",
            }
        if tick < 120:
            game.advance(
                state, {seat: game.Input((seat * 2 + tick // 25) % 16) for seat in range(8)}
            )
