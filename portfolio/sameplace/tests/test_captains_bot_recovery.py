"""Decision-level tests for recovering a boat without an anchored net."""

from copy import deepcopy
from types import SimpleNamespace

import pytest
from sameplace.games.battle_of_captains.bots import choose_inputs
from sameplace.games.battle_of_captains.geometry import LAND, NEUTRAL, Arena


def make(level, *, blocked=False, tick=2):
    # Seat one is stranded two cells east of its protected base. The seed,
    # difficulty, and tick must not hide the absence of an active net.
    arena = Arena(
        12,
        12,
        frozenset({4 * 12 + 3}) if blocked else frozenset(),
        (frozenset({10 * 12 + 10}), frozenset({4 * 12 + 2})),
    )
    owners = [LAND if i in arena.land else NEUTRAL for i in range(arena.size)]
    for seat, base in enumerate(arena.bases):
        for cell in base:
            owners[cell] = seat
    boat = SimpleNamespace(
        bot=level,
        status="alive",
        seat=1,
        position=arena.center(4 * 12 + 4),
        path=[],
        heading=0,
        suspended=False,
    )
    human = SimpleNamespace(bot=None, status="alive", seat=0, path=[])
    return SimpleNamespace(arena=arena, owners=owners, boats=[human, boat], tick=tick, seed=71)


@pytest.mark.parametrize("level", ["Easy", "Normal", "Hard"])
def test_stranded_bot_returns_toward_owned_water_without_boost(level):
    match = make(level)
    before = deepcopy(match)
    command = choose_inputs(match)[1]
    assert command.heading == 8 and not command.boost
    assert match == before
    assert choose_inputs(match) == {1: command}


@pytest.mark.parametrize("level", ["Easy", "Normal", "Hard"])
def test_return_route_does_not_steer_through_land(level):
    match = make(level, blocked=True)
    command = choose_inputs(match)[1]
    assert command.heading in (4, 12) and not command.boost


def test_recovery_search_is_staggered_and_non_alive_bots_are_ignored():
    match = make("Hard", tick=1)
    assert choose_inputs(match) == {}
    match.tick = 2
    assert 1 in choose_inputs(match)
    match.boats[1].status = "respawning"
    assert choose_inputs(match) == {}


def test_no_recovery_search_for_active_net_or_own_water():
    match = make("Hard")
    match.boats[1].path = [4 * 12 + 3, 4 * 12 + 4]
    assert choose_inputs(match) == {}
    match.boats[1].path.clear()
    match.boats[1].position = match.arena.center(4 * 12 + 2)
    assert choose_inputs(match) == {}
