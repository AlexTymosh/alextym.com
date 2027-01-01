"""Regression for bot steering near foreign water with an anchored net."""

from copy import deepcopy

import pytest
from sameplace.games.battle_of_captains import game
from sameplace.games.battle_of_captains.bots import choose_inputs
from sameplace.games.battle_of_captains.geometry import HEADINGS, NEUTRAL, Arena


def cell(x, y):
    return y * 12 + x


def make(level, mode):
    arena = Arena(12, 12, frozenset(), (frozenset({cell(10, 10)}), frozenset({cell(2, 4)})))
    match = game.create(arena, game.Rules(mode=mode, early_percent=None), (None, level), 0)
    boat = match.boats[1]
    boat.position = match.arena.center(cell(4, 4))
    boat.heading = boat.desired = 0
    boat.anchor = cell(2, 4)
    boat.path = [cell(3, 4), cell(4, 4)]
    for y in (3, 4, 5):
        match.owners[cell(5, y)] = 0
    return match


def next_owner(match, command):
    x, y = match.boats[1].position
    dx, dy = HEADINGS[command.heading]
    return match.owners[match.arena.cell(x + dx, y + dy)]


@pytest.mark.parametrize("level", ["Easy", "Normal", "Hard"])
def test_guest_prefers_available_neutral_water_to_foreign_water(level):
    match = make(level, "guest")
    before = deepcopy(match)
    command = choose_inputs(match)[1]
    assert next_owner(match, command) == NEUTRAL
    assert match == before
    assert choose_inputs(match)[1] == command


@pytest.mark.parametrize("level", ["Easy", "Normal", "Hard"])
def test_aggressive_still_permits_heading_into_foreign_water(level):
    match = make(level, "aggressive")
    assert next_owner(match, choose_inputs(match)[1]) == 0
