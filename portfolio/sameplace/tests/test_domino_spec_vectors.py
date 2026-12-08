"""Additional literal control vectors from the approved rules, section 18."""

from copy import deepcopy

import pytest
from sameplace.games.domino.domain import game
from sameplace.games.domino.domain.scoring import allocate, candidate, residuals

from test_domino_followup_domain import finish, position, review


def test_V09_V10_combined_team_special_residue():
    s = game.create({"team_size": 3}, tuple("abcdef"))
    s["hands"] = {"a": ["0:0"], "b": [], "c": ["6:6"], "d": [], "e": [], "f": []}
    assert residuals(s)["team_1"] == 100
    s = game.create({"team_size": 2}, tuple("abcd"))
    s["hands"] = {"a": ["0:0", "6:6"], "b": [], "c": ["2:3"], "d": []}
    assert residuals(s)["team_1"] == 17


def test_S02_S03_S04_own_residue():
    assert allocate(dict(a=5, b=10, c=20, d=30), ["a"], "own", "split") == {
        "a": 5,
        "b": 10,
        "c": 20,
        "d": 30,
    }
    s = game.create({"team_size": 2}, tuple("abcd"))
    s["hands"] = {"a": [], "b": ["3:5"], "c": ["5:6", "2:4"], "d": ["4:6", "5:5", "3:6", "0:2"]}
    assert residuals(s) == {"team_1": 17, "team_2": 39}
    assert allocate({"team_1": 22, "team_2": 41}, ["team_1"], "own", "split") == {
        "team_1": 22,
        "team_2": 41,
    }


def test_E04_final_two_both_over_target():
    s = game.create({"ending": "elimination"}, ("a", "b"))
    s["scores"] = {"a": 130, "b": 145}
    assert candidate(s)["winners"] == ["a"]
    assert candidate(s)["places"] == {"a": 1, "b": 2}


def test_E05_later_elimination_outranks_earlier_lower_score():
    s = game.create({"ending": "elimination"}, tuple("abcd"))
    s.update(
        active=["c", "d"],
        eliminated={"a": 7, "b": 9},
        scores={"a": 130, "b": 145, "c": 150, "d": 100},
    )
    result = candidate(s)
    assert result["places"] == {"a": 4, "b": 3, "c": 2, "d": 1}


def test_E09_two_equal_fish_winners_individual():
    s = position(
        {"a": ["2:2", "0:5"], "b": ["1:4"], "c": ["4:6", "5:5"], "d": ["6:6", "5:6", "3:4"]}
    )
    s = finish(s, "a")
    assert s["last_round"]["winners"] == ["a", "b"]
    assert s["scores"] == {"a": 5, "b": 5, "c": 20, "d": 30}
    s = game.apply(s, "a", "confirm_round", {}, "seed", organizer=True)
    assert s["fish_wins"] == {"a": 1, "b": 1, "c": 0, "d": 0}
    assert s["stats"]["a"]["fish"] == 1


def test_E10_two_equal_fish_winners_combined_teams():
    s = position(
        {
            "a": ["2:2", "5:6"],
            "b": ["6:6"],
            "c": ["5:5", "3:6", "4:5"],
            "d": ["4:6", "0:1"],
            "e": ["4:4", "0:2"],
            "f": ["3:5", "0:5"],
        },
        config={"team_size": 2},
    )
    s = finish(s, "a")
    assert s["last_round"]["winners"] == ["team_1", "team_2"]
    assert s["scores"] == {"team_1": 22, "team_2": 22, "team_3": 41}
    s = game.apply(s, "a", "confirm_round", {}, "seed", organizer=True)
    assert s["fish_wins"] == {"team_1": 1, "team_2": 1, "team_3": 0}


def test_C01_C02_C03_literal_adjustment_boundaries():
    s = position({"a": ["2:2"], "b": ["4:6", "5:5"]})
    s["scores"]["b"] = 110
    s = finish(s, "a")
    assert s["scores"]["b"] == 130 and s["result"]["final"]
    s = game.apply(
        s, "a", "score_adjust", {"delta": {"b": -10}, "reason": "Correct"}, "seed", organizer=True
    )
    assert s["scores"]["b"] == 120 and s["result"] is None
    s["scores"]["a"] = 5
    before = deepcopy(s)
    with pytest.raises(ValueError):
        game.apply(
            s,
            "a",
            "score_adjust",
            {"delta": {"a": -10}, "reason": "Invalid"},
            "seed",
            organizer=True,
        )
    assert s == before


def test_C04_one_of_two_losers_corrected_other_still_loses():
    s, actor = review()
    s["rules"]["ending"] = "first_loser"
    s["scores"]["seat_3"] = 125
    s = finish(s, actor)
    assert s["result"]["final"]
    s = game.apply(
        s,
        "seat_1",
        "score_adjust",
        {"delta": {"seat_2": -10}, "reason": "Correct"},
        "seed",
        organizer=True,
    )
    assert s["scores"]["seat_2"] == 120 and s["result"]["final"]
    assert s["result"]["statuses"]["seat_2"] == "survivor"
    assert s["result"]["statuses"]["seat_3"] == "loser"


def test_C05_correction_does_not_resurrect_confirmed_retirement():
    s, actor = review()
    s = finish(s, actor)
    s = game.apply(s, "seat_1", "confirm_round", {}, "seed", organizer=True)
    s = game.apply(s, "seat_1", "next_round", {}, "seed", organizer=True)
    before = deepcopy(s)
    with pytest.raises(ValueError):
        game.apply(
            s,
            "seat_1",
            "score_adjust",
            {"delta": {"seat_2": -20}, "reason": "Retired"},
            "seed",
            organizer=True,
        )
    assert s == before and "seat_2" not in s["active"]


def test_P01_P02_P04_mutual_swap_only_at_safe_boundary():
    s = position({"a": ["2:2"], "b": ["4:5"], "c": ["0:4"], "d": ["0:5"]}, config={"team_size": 2})
    with pytest.raises(ValueError):
        game.apply(s, "a", "swap_request", {"target": "b"}, "seed")
    s = finish(s, "a")
    s = game.apply(s, "a", "confirm_round", {}, "seed", organizer=True)
    with pytest.raises(ValueError):
        game.apply(s, "a", "swap_request", {"target": "b"}, "seed")
    assert "shuffle_seats" not in game.actions(s, "a", True)
    s = game.start(game.create({"team_size": 2}, tuple("abcd")), "seed")
    original = deepcopy(s)
    s = game.apply(s, "a", "swap_request", {"target": "b"}, "seed")
    assert s["active"] == original["active"]
    s = game.apply(s, "b", "vote", {"approve": False}, "seed")
    assert s == original
    s = game.apply(s, "a", "swap_request", {"target": "b"}, "seed")
    s = game.apply(s, "b", "vote", {"approve": True}, "seed")
    assert s["active"] == ["b", "a", "c", "d"]
    for key in ("teams", "scores", "stats"):
        assert s[key] == original[key]


def test_P03_shuffle_six_players_preserves_teams_and_scores():
    s = game.start(game.create({"team_size": 3}, tuple("abcdef")), "start")
    before = deepcopy(s)
    s = game.apply(s, "a", "shuffle_seats", {}, "new", organizer=True)
    assert sorted(s["active"]) == sorted(before["active"])
    assert s["teams"] == before["teams"] and s["scores"] == before["scores"]


def test_A02_A09_difference_and_deterministic_remainder():
    assert allocate(dict(a=5, b=10, c=20, d=30), ["a"], "difference", "split") == {
        "a": 0,
        "b": 5,
        "c": 15,
        "d": 25,
    }
    assert allocate(dict(a=0, b=0, c=5), ["b", "a"], "winner_others", "split") == {
        "a": 3,
        "b": 2,
        "c": 0,
    }
