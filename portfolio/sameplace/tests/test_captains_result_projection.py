"""Result projection uses actual domain output and refuses unexpected payloads."""

from copy import deepcopy

import pytest
from sameplace.activities.ports import ActivityError
from sameplace.games.battle_of_captains import game
from sameplace.games.battle_of_captains.maps import tropical
from sameplace.games.battle_of_captains_activity.module import CaptainsActivity
from sameplace.games.battle_of_captains_activity.runtime_adapter import CaptainsEngine
from sameplace.activities.realtime.lifecycle import encode_result


@pytest.mark.parametrize("count", range(1, 9))
def test_terminal_chart_is_bounded_and_not_a_summary(count):
    state = game.create(tropical(count), game.Rules(), (None,) * count, 42)
    game.advance(state, {0: game.Input(0.125)})
    game._check_finish(state, deadline=True)
    saved = CaptainsEngine().result(state)
    assert encode_result(saved)
    module = CaptainsActivity()
    assert module.project_result_summary(saved) == game.result(state)
    chart = module.project_result(saved)["chart"]
    assert [int(d) - 2 for d in chart["owners"][3:]] == state.owners
    assert chart["poses"][0] == [*state.boats[0].position, state.boats[0].heading]
    saved["chart"]["poses"][0].append("private")
    with pytest.raises(ActivityError, match="INVALID_CAPTAINS_RESULT"):
        module.project_result(saved)


@pytest.mark.parametrize("roster", [(None,), (None, "Easy", "Normal", "Hard"), (None,) * 8])
def test_result_projection_preserves_domain_values_and_detaches(roster):
    state = game.create(tropical(len(roster)), game.Rules(early_percent=None), roster, 42)
    game._check_finish(state, deadline=True)
    saved = game.result(state)
    projected = CaptainsActivity().project_result(saved)
    assert projected == saved
    projected["players"][0]["area"] = 0
    projected["winners"].clear()
    assert saved == game.result(state)


@pytest.mark.parametrize(
    "corruption", ["extra", "private", "bool", "wrong_seat", "nested", "category"]
)
def test_result_projection_rejects_invalid_or_private_data(corruption):
    state = game.create(tropical(2), game.Rules(early_percent=None), (None, "Easy"), 42)
    game._check_finish(state, deadline=True)
    saved = deepcopy(game.result(state))
    if corruption == "extra":
        saved["seed"] = 42
    elif corruption == "private":
        saved["players"][0]["uid"] = "private"
    elif corruption == "bool":
        saved["players"][0]["kills"] = True
    elif corruption == "wrong_seat":
        saved["players"][1]["seat"] = 0
    elif corruption == "nested":
        saved["players"][0]["bot"] = {"identity": "private"}
    elif corruption == "category":
        saved["category"] = "human_only"
    with pytest.raises(ActivityError, match="INVALID_CAPTAINS_RESULT"):
        CaptainsActivity().project_result(saved)
