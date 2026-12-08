"""DOM01 domain acceptance, no provider or SDK fixtures required."""

from copy import deepcopy
import random

import pytest
from sameplace.games.domino.domain import game
from sameplace.games.domino.domain.rulesets import default_rules, validate
from sameplace.games.domino.domain.scoring import allocate, candidate, record_threshold, value
from sameplace.games.domino.domain.tiles import DOUBLES, TILES, pips


@pytest.mark.parametrize(
    ("hand", "expected"),
    [
        ([], 0),
        (["0:0"], 25),
        (["6:6"], 50),
        (["0:0", "6:6"], 100),
        (["0:0", "2:3"], 5),
        (["6:6", "2:3"], 17),
        (["0:0", "6:6", "2:3"], 17),
        (["3:3"], 6),
        (list(TILES), 168),
    ],
)
def test_valuation(hand, expected):
    assert value(hand, default_rules()) == expected


def test_custom_combinations_priority_and_conflict():
    rules = default_rules()
    rules["combinations"] = [
        {"tiles": ["0:0", "6:6"], "mode": "contains", "value": 100, "priority": 2},
        {"tiles": ["5:5", "6:6"], "mode": "contains", "value": 80, "priority": 1},
    ]
    assert value(["0:0", "5:5", "6:6"], rules) == 110
    assert value(["0:0", "6:6", "2:3"], rules) == 105
    rules["combinations"][1]["priority"] = 2
    with pytest.raises(ValueError):
        validate(rules, ("a", "b"))
    rules["combinations"][1]["priority"] = 1
    rules["combinations"].append(
        {"tiles": ["0:0", "5:5", "6:6"], "mode": "exact", "value": 60, "priority": 0}
    )
    assert value(["0:0", "5:5", "6:6"], rules) == 60


@pytest.mark.parametrize(
    ("mode", "expected"),
    [("discard", [0, 0, 18, 21]), ("accumulate", [0, 14, 32, 35]), ("large", [0, 0, 32, 35])],
)
def test_first_entry(mode, expected):
    rules = {**default_rules(), "threshold": 13, "threshold_mode": mode}
    total = memory = 0
    opened = False
    history = []
    for amount in (5, 9, 18, 3):
        delta, memory, opened = record_threshold(amount, memory, opened, rules)
        total += delta
        history.append(total)
    assert history == expected


def test_allocations():
    rest = dict(a=0, b=8, c=17, d=31)
    assert allocate(rest, ["a"], "own", "split") == rest
    assert allocate(rest, ["a"], "worst_all", "split") == dict(a=0, b=0, c=0, d=56)
    assert allocate(rest, ["a"], "winner_others", "split") == dict(a=56, b=0, c=0, d=0)
    assert allocate(dict(a=5, b=10, c=20, d=30), ["a"], "difference", "split") == dict(
        a=0, b=5, c=15, d=25
    )
    assert allocate(dict(a=1, b=2, c=2), ["a"], "worst_all", "split") == dict(a=0, b=3, c=2)


@pytest.mark.parametrize(
    ("scores", "winners", "places"),
    [
        ([90, 100, 128, 140], ["a"], [1, 2, 3, 4]),
        ([125, 130, 131, 140], [], [1, 2, 3, 4]),
        ([90, 90, 128, 140], ["a", "b"], [1, 1, 3, 4]),
    ],
)
def test_first_loser(scores, winners, places):
    s = game.create({}, ("a", "b", "c", "d"))
    s["scores"] = dict(zip(s["seats"], scores))
    result = candidate(s)
    assert result["winners"] == winners
    assert list(result["places"].values()) == places


def test_elimination_final_wave():
    s = game.create({"ending": "elimination"}, ("a", "b", "c", "d"))
    s["round"] = 12
    s["active"] = ["a", "b", "c"]
    s["scores"] = dict(a=130, b=130, c=145, d=126)
    s["eliminated"] = {"d": 7}
    result = candidate(s)
    assert result["winners"] == ["a", "b"]
    assert result["places"] == dict(a=1, b=1, c=3, d=4)


def step(s, p, action, payload=None, seed="test", organizer=False):
    before = deepcopy(s)
    out = game.apply(s, p, action, payload or {}, seed, 1000, organizer)
    assert s == before
    assert out == game.apply(s, p, action, payload or {}, seed, 1000, organizer)
    return out


def pick_all(s):
    for p in s["active"]:
        if s["phase"] == "dealing":
            slots = list(s["stock"])[: s["rules"]["profiles"][str(len(s["active"]))]["hand"]]
            s = step(s, p, "deal_pick", {"slots": slots})
    return s


def test_manual_deal_and_conflict():
    s = game.start(game.create({}, ("a", "b", "c", "d")), "seed")
    slots = list(s["stock"])[:7]
    s = step(s, "a", "deal_pick", {"slots": slots})
    with pytest.raises(ValueError):
        game.apply(s, "b", "deal_pick", {"slots": slots}, "seed")
    for p in ("b", "c", "d"):
        s = step(s, p, "deal_pick", {"slots": list(s["stock"])[:7]})
    assert s["phase"] == "opening"
    assert s["opening_tile"] == "1:1"
    assert not s["stock"]


def controlled_board(hands, board, ends, turn="a", config=None):
    s = game.create(config or {}, tuple(hands))
    used = [t for h in hands.values() for t in h] + [r["tile"] for r in board]
    s.update(
        phase="playing",
        round=1,
        hands=deepcopy(hands),
        board=deepcopy(board),
        ends=ends.copy(),
        turn=turn,
        excluded=[t for t in TILES if t not in used],
        last_player=turn,
    )
    return game.validate_state(s)


def test_group_close_and_undo():
    s = controlled_board(
        {"a": ["2:2", "3:3", "0:1"], "b": ["4:5"]},
        [
            {"tile": "1:1", "parent": None, "closed": False},
            {"tile": "1:2", "parent": "1:1/0", "closed": False},
            {"tile": "1:3", "parent": "1:1/1", "closed": False},
        ],
        {"1:2/0": 2, "1:3/0": 3},
        config={"topology": "two"},
    )
    payload = {
        "placements": [{"tile": "2:2", "end": "1:2/0"}, {"tile": "3:3", "end": "1:3/0"}],
        "closed": True,
    }
    new = step(s, "a", "place", payload)
    assert new["phase"] == "review" and new["last_round"]["fish"] == "a"
    assert new["scores"] == dict(a=1, b=9)
    new = step(new, "a", "undo_request")
    refused = step(new, "b", "vote", {"approve": False})
    assert refused["undo_feedback"]["actor"] == "a"
    assert refused["undo_feedback"]["approved"] is False
    assert refused["board"] == new["board"]
    new = step(new, "b", "vote", {"approve": True})
    assert new["undo_feedback"]["actor"] == "a"
    assert new["undo_feedback"]["approved"] is True
    assert new["hands"] == s["hands"] and new["board"] == s["board"]
    assert new["scores"] == s["scores"] and new["journal"][-1]["kind"] == "undo"


def test_correction_and_review():
    s = controlled_board(
        {"a": ["2:2"], "b": ["6:6"]},
        [
            {"tile": "1:1", "parent": None, "closed": False},
            {"tile": "1:2", "parent": "1:1/0", "closed": False},
            {"tile": "1:3", "parent": "1:1/1", "closed": False},
            {"tile": "3:3", "parent": "1:3/0", "closed": True},
        ],
        {"1:2/0": 2},
        config={"topology": "two"},
    )
    s["scores"]["b"] = 80
    s = step(s, "a", "place", {"placements": [{"tile": "2:2", "end": "1:2/0"}], "closed": True})
    assert s["last_round"]["reason"] == "exit" and s["scores"]["b"] == 130
    assert s["result"]["final"]
    s = step(s, "a", "score_adjust", {"delta": {"b": -10}, "reason": "Correction"}, organizer=True)
    assert s["result"] is None and s["scores"]["b"] == 120
    s = step(s, "a", "confirm_round", organizer=True)
    assert s["phase"] == "between" and s["stats"]["a"]["exits"] == 1


@pytest.mark.parametrize(
    ("n", "team"), [(2, 1), (3, 1), (4, 1), (5, 1), (6, 1), (4, 2), (6, 2), (6, 3)]
)
@pytest.mark.parametrize("topology", ["two", "central_four", "all_doubles"])
def test_deterministic_randomized_full_match(n, team, topology):
    rng = random.Random(n * 10 + team)
    seats = tuple(f"p{i}" for i in range(n))
    s = game.start(
        game.create({"target": 40, "deal": "auto", "team_size": team, "topology": topology}, seats),
        "start",
    )
    for i in range(1500):
        seed = f"action-{i}"
        if s["phase"] == "completed":
            break
        if s["phase"] in ("review", "between", "redeal_required"):
            action = {
                "review": "confirm_round",
                "between": "next_round",
                "redeal_required": "redeal",
            }[s["phase"]]
            s = step(s, seats[0], action, seed=seed, organizer=True)
        elif s["phase"] == "opening_draw":
            p = next(p for p in s["active"] if "opening_draw" in game.actions(s, p))
            s = step(s, p, "opening_draw", {"slot": rng.choice(list(s["stock"]))}, seed)
        elif s["phase"] == "opening":
            s = step(
                s,
                s["turn"],
                "place",
                {"placements": [{"tile": s["opening_tile"], "end": None}], "closed": False},
                seed,
            )
        else:
            p = s["turn"]
            choices = game.placements(s, p)
            if choices:
                c = rng.choice(choices)
                s = step(
                    s,
                    p,
                    "place",
                    {"placements": [c], "closed": c["tile"] in DOUBLES and rng.random() < 0.2},
                    seed,
                )
            elif s["stock"]:
                s = step(s, p, "draw", {"slot": rng.choice(list(s["stock"]))}, seed)
            else:
                s = step(s, p, "pass", seed=seed)
        assert sum(sum(pips(t)) for t in TILES) == 168
    assert s["phase"] == "completed"
    assert s["result"]["final"]


def test_team_combined_and_separate():
    from sameplace.games.domino.domain.scoring import residuals

    s = game.create({"team_size": 2}, ("a", "b", "c", "d"))
    s["hands"] = {"a": ["0:0"], "b": ["1:2"], "c": ["6:6"], "d": []}
    assert residuals(s) == {"team_1": 100, "team_2": 3}
    s["rules"]["team_valuation"] = "separate"
    assert residuals(s) == {"team_1": 75, "team_2": 3}


def test_opening_draw_waits_for_entire_circle():
    s = game.create({}, ("a", "b"))
    ordinary = [t for t in TILES if t not in DOUBLES]
    hands = {"a": ordinary[:7], "b": ordinary[7:14]}
    rest = [t for t in TILES if t not in ordinary[:14]]
    s.update(
        phase="opening_draw", round=1, hands=hands, stock={str(i): t for i, t in enumerate(rest)}
    )
    game.validate_state(s)

    def slot(t):
        return next(k for k, v in s["stock"].items() if v == t)

    s = step(s, "a", "opening_draw", {"slot": slot("5:5")})
    assert s["phase"] == "opening_draw" and "opening_draw" not in game.actions(s, "a")
    s = step(s, "b", "opening_draw", {"slot": slot("2:2")})
    assert s["phase"] == "opening" and s["turn"] == "b" and s["opening_tile"] == "2:2"


def test_elimination_updates_profile_and_preserves_scores():
    s = controlled_board(
        {"a": ["2:2"], "b": ["6:6"], "c": ["4:5"], "d": ["0:1"]},
        [
            {"tile": "1:1", "parent": None, "closed": False},
            {"tile": "1:2", "parent": "1:1/0", "closed": False},
            {"tile": "1:3", "parent": "1:1/1", "closed": False},
            {"tile": "3:3", "parent": "1:3/0", "closed": True},
        ],
        {"1:2/0": 2},
        config={"ending": "elimination", "topology": "two", "deal": "auto"},
    )
    s["scores"]["b"] = 80
    s = step(s, "a", "place", {"placements": [{"tile": "2:2", "end": "1:2/0"}], "closed": True})
    s = step(s, "a", "confirm_round", organizer=True)
    assert s["active"] == ["a", "c", "d"] and s["scores"]["b"] == 130
    s = step(s, "a", "next_round", organizer=True)
    assert len(s["stock"]) == 7 and len(s["hands"]["b"]) == 0
    assert all(len(s["hands"][p]) == 7 for p in s["active"])
    assert s["scores"]["c"] == 9


def test_swap_and_cancellation_before_deal():
    s = game.start(game.create({"team_size": 2}, ("a", "b", "c", "d")), "seed")
    original = deepcopy(s)
    s = step(s, "a", "swap_request", {"target": "b"})
    s = step(s, "a", "cancel_vote")
    assert s == original
    s = step(s, "a", "swap_request", {"target": "b"})
    s = step(s, "b", "vote", {"approve": True})
    assert s["active"] == ["b", "a", "c", "d"] and s["teams"] == original["teams"]
    s = step(s, "a", "shuffle_seats", organizer=True)
    assert sorted(s["active"]) == sorted(original["active"])


def test_invalid_board_codec_input():
    s = game.start(game.create({"deal": "auto"}, ("a", "b", "c", "d")), "seed")
    s = step(
        s,
        s["turn"],
        "place",
        {"placements": [{"tile": s["opening_tile"], "end": None}], "closed": False},
    )
    s["ends"]["nonexistent/0"] = 3
    with pytest.raises(ValueError):
        game.validate_state(s)


def test_compensation_cannot_be_replayed():
    s = game.start(game.create({"deal": "auto"}, ("a", "b", "c", "d")), "seed")
    s = step(
        s,
        s["turn"],
        "place",
        {"placements": [{"tile": s["opening_tile"], "end": None}], "closed": False},
    )
    s = step(s, "a", "score_adjust", {"delta": {"b": 10}, "reason": "Test"}, organizer=True)
    payload = {"delta": {"b": -10}, "reason": "Compensation", "reverses": 1}
    s = step(s, "a", "score_adjust", payload, organizer=True)
    assert s["scores"]["b"] == 0 and len(s["journal"]) == 2
    with pytest.raises(ValueError):
        game.apply(s, "a", "score_adjust", payload, "seed", organizer=True)


def test_custom_team_assignments():
    s = game.create({"team_size": 2, "team_assignments": [0, 0, 1, 1]}, ("a", "b", "c", "d"))
    assert s["teams"] == {"a": "team_1", "b": "team_1", "c": "team_2", "d": "team_2"}
    with pytest.raises(ValueError):
        game.create({"team_size": 2, "team_assignments": [0, 0, 0, 1]}, ("a", "b", "c", "d"))


def test_first_player_persists_and_legacy_state_still_validates():
    s = game.start(game.create({"deal": "auto"}, ("a", "b", "c", "d")), "seed")
    assert s["phase"] == "opening"
    actor, tile = s["turn"], s["opening_tile"]
    s.pop("first_player")
    assert game.validate_state(s) == s
    opened = step(s, actor, "place", {"placements": [{"tile": tile, "end": None}], "closed": False})
    assert opened["first_player"] == actor
    assert opened["undo"]["state"]["first_player"] is None
    assert game.validate_state(opened)["first_player"] == actor
