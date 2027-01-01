"""Pure-domain retirement does not change elimination into DNF."""

import pytest
from sameplace.activities.realtime.runtime import Binding, RuntimeErrorCode
from sameplace.games.battle_of_captains import game
from sameplace.games.battle_of_captains.maps import tropical
from sameplace.games.battle_of_captains_activity.runtime_adapter import create_session


def session():
    state = game.create(tropical(3), game.Rules(early_percent=None), [None, None, "Easy"], 42)
    return create_session("activity", "epoch", state, (Binding(0, "a", 1), Binding(1, "b", 1)), 0)


def test_elimination_preserves_area_and_permanently_fences_controller():
    match = session()
    match.state.boats[1].status = "eliminated"
    before = match.state.areas()
    match._terminal()
    assert match.retired_indices() == frozenset({1})
    assert match.state.areas() == before
    assert match.state.boats[1].status == "eliminated"
    with pytest.raises(RuntimeErrorCode, match="STALE_CONTROLLER"):
        match.submit("epoch", Binding(1, "b", 1), 1, game.Input(1, False), 0)
    with pytest.raises(RuntimeErrorCode, match="STALE_CONTROLLER"):
        match.rebind("epoch", Binding(1, "b", 1), Binding(1, "new", 2), 0)


def test_respawning_human_and_eliminated_bot_are_not_retired_human_seats():
    match = session()
    match.state.boats[1].status = "respawning"
    match.state.boats[2].status = "eliminated"
    match._terminal()
    assert match.retired_indices() == frozenset()


def test_explicit_dnf_remains_distinct_from_elimination():
    match = session()
    match.retire("epoch", Binding(1, "b", 1), 0)
    assert match.state.boats[1].status == "dnf"
    assert match.state.areas()[1] == 0
    assert match.retired_indices() == frozenset({1})


def test_natural_elimination_of_all_humans_does_not_abandon_bot_match():
    match = session()
    for boat in match.state.boats[:2]:
        boat.status = "eliminated"
    match._terminal()
    assert match.retired_indices() == frozenset({0, 1})
    assert match.phase == "running"
