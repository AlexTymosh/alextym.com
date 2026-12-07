"""DOM01 follow-up: exercise pure scorekeeper, retirement and capacity rules."""

from copy import deepcopy

import pytest
from sameplace.games.domino.domain import game
from sameplace.games.domino.domain.tiles import TILES


def review(seats=("seat_1", "seat_2", "seat_3", "seat_4"), loser="seat_2"):
    s = game.create({"ending": "elimination", "topology": "two", "deal": "auto"}, seats)
    actor = next(p for p in seats if p != loser)
    hands = {p: [t] for p, t in zip(seats, ["0:1", "4:5", "0:2", "0:3"])}
    # Construct an exact valid tree with one open end and unique tiles.
    hands[actor] = ["2:2"]
    hands[loser] = ["6:6"]
    board = [
        {"tile": "1:1", "parent": None, "closed": False},
        {"tile": "1:2", "parent": "1:1/0", "closed": False},
        {"tile": "1:3", "parent": "1:1/1", "closed": False},
        {"tile": "3:3", "parent": "1:3/0", "closed": True},
    ]
    used = {t for h in hands.values() for t in h} | {r["tile"] for r in board}
    s.update(
        phase="playing",
        round=1,
        hands=hands,
        board=board,
        ends={"1:2/0": 2},
        turn=actor,
        last_player=actor,
        excluded=[t for t in TILES if t not in used],
    )
    s["scores"][loser] = 80
    game.validate_state(s)
    return s, actor


def finish(s, actor):
    return game.apply(
        s, actor, "place", {"placements": [{"tile": "2:2", "end": "1:2/0"}], "closed": True}, "seed"
    )


def test_designated_scorekeeper_can_adjust_but_cannot_play_or_confirm():
    s, actor = review()
    s = finish(s, actor)
    assert game.actions(s, "game_master") == ()
    assert game.actions(s, "game_master", scorekeeper=True) == ("score_adjust",)
    with pytest.raises(ValueError):
        game.apply(s, "game_master", "confirm_round", {}, "seed", scorekeeper=True)
    corrected = game.apply(
        s,
        "game_master",
        "score_adjust",
        {"delta": {"seat_2": -10}, "reason": "Correction"},
        "seed",
        scorekeeper=True,
    )
    assert corrected["scores"]["seat_2"] == 120
    assert corrected["result"] is None
    assert corrected["journal"][-1]["authority"] == "game_master"
    assert corrected["journal"][-1]["actor"] == "game_master"
    assert s["scores"]["seat_2"] == 130
    confirmed = game.apply(
        corrected, "game_master", "confirm_round", {}, "seed", organizer=True, scorekeeper=True
    )
    assert confirmed["phase"] == "between" and len(confirmed["active"]) == 4


def test_elimination_is_monotone_and_retired_organizer_can_manage_next_round():
    s, actor = review(loser="seat_1")
    s = finish(s, actor)
    s = game.apply(s, "seat_1", "confirm_round", {}, "seed", organizer=True)
    assert s["active"] == ["seat_2", "seat_3", "seat_4"]
    assert "next_round" in game.actions(s, "seat_1", True)
    assert game.actions(s, "seat_1") == ()
    s = game.apply(s, "seat_1", "next_round", {}, "seed", organizer=True)
    assert len(s["stock"]) == 7 and s["hands"]["seat_1"] == []
    assert s["scores"]["seat_1"] == 130


def test_reserve_blocks_optional_adjustment_but_not_round_settlement():
    s, actor = review()
    # Create a high count journal through ordinary bounded entries; inject only
    # fixture history, not an SDK mutation or a replacement at the same revision.
    s["journal"] = [{"id": i + 1, "reason": "existing"} for i in range(game.MAX_JOURNAL - 2)]
    assert "score_adjust" not in game.actions(s, "seat_1", True)
    s = finish(s, actor)
    assert s["phase"] == "review" and len(s["journal"]) == game.MAX_JOURNAL - 1
    assert "confirm_round" in game.actions(s, "seat_1", True)
    assert "undo_request" not in game.actions(s, actor)
    s = game.apply(s, "seat_1", "confirm_round", {}, "seed", organizer=True)
    assert s["phase"] == "between" and "next_round" not in game.actions(s, "seat_1", True)


def test_unicode_journal_is_measured_as_outer_serialized_bytes():
    s, _ = review()
    row = {"id": 1, "reason": "\U0001f600" * 240}
    s["journal"] = [deepcopy(row) for _ in range(50)]
    assert len(s["journal"]) < game.MAX_JOURNAL - 8
    assert not game.journal_room(s, 9, 32768)
    assert "score_adjust" not in game.actions(s, "seat_1", True)


def position(hands, stock=(), *, turn="a", last="a", config=None):
    s = game.create({"topology": "two", **(config or {})}, tuple(hands))
    board = [
        {"tile": "1:1", "parent": None, "closed": False},
        {"tile": "1:2", "parent": "1:1/0", "closed": False},
        {"tile": "1:3", "parent": "1:1/1", "closed": False},
        {"tile": "3:3", "parent": "1:3/0", "closed": True},
    ]
    used = {t for h in hands.values() for t in h} | set(stock) | {r["tile"] for r in board}
    s.update(
        phase="playing",
        round=1,
        hands=deepcopy(hands),
        board=board,
        ends={"1:2/0": 2},
        stock={str(i): t for i, t in enumerate(stock)},
        turn=turn,
        last_player=last,
        excluded=[t for t in TILES if t not in used],
    )
    return game.validate_state(s)


@pytest.mark.parametrize("last_tile", [False, True], ids=["B03-fish", "B04-exit"])
def test_closing_last_end_ignores_stock_and_exit_has_priority(last_tile):
    s = position({"a": ["2:2"] if last_tile else ["2:2", "0:4"], "b": ["4:5"]}, ["2:6"])
    s = finish(s, "a")
    assert s["phase"] == "review" and len(s["stock"]) == 1
    assert s["last_round"]["reason"] == ("exit" if last_tile else "fish")
    assert s["last_round"]["fish"] == (None if last_tile else "a")


def test_B06_failed_last_draw_preserves_fish_author():
    s = position({"a": ["0:4"], "b": ["4:5"]}, ["0:6"], turn="b", last="a")
    s = game.apply(s, "b", "draw", {"slot": "0"}, "seed")
    assert s["phase"] == "review" and s["last_round"]["fish"] == "a"


def test_B07_legal_move_forbids_draw_and_pass():
    s = position({"a": ["2:2", "0:4"], "b": ["4:5"]}, ["0:6"])
    assert "place" in game.actions(s, "a")
    for action, payload in [("draw", {"slot": "0"}), ("pass", {})]:
        with pytest.raises(ValueError):
            game.apply(s, "a", action, payload, "seed")


def test_B08_three_players_draw_once_when_unsuccessful():
    s = position({"a": ["0:4"], "b": ["4:5"], "c": ["2:6"]}, ["0:6", "2:5"])
    s = game.apply(s, "a", "draw", {"slot": "0"}, "seed")
    assert s["turn"] == "b" and "draw" not in game.actions(s, "a")
    assert len(s["stock"]) == 1


def test_B09_two_players_draw_until_playable_and_U02_no_undo():
    s = position({"a": ["0:4"], "b": ["4:5"]}, ["0:6", "2:5"])
    s = game.apply(s, "a", "draw", {"slot": "0"}, "seed")
    assert s["turn"] == "a" and "draw" in game.actions(s, "a")
    s = game.apply(s, "a", "draw", {"slot": "1"}, "seed")
    assert s["turn"] == "a" and "place" in game.actions(s, "a")
    assert "draw" not in game.actions(s, "a") and "undo_request" not in game.actions(s, "a")


def test_B05_automatic_fish_without_legal_move_or_stock():
    s = position({"a": ["2:5", "0:4"], "b": ["4:6"]})
    s = game.apply(
        s, "a", "place", {"placements": [{"tile": "2:5", "end": "1:2/0"}], "closed": False}, "seed"
    )
    assert s["phase"] == "review" and s["last_round"]["fish"] == "a"


def test_E08_whole_team_eliminated_then_four_player_profile():
    s = position(
        {"a": ["0:4"], "b": ["2:2"], "c": ["4:5"], "d": ["6:6"], "e": ["0:5"], "f": ["0:6"]},
        turn="b",
        config={"ending": "elimination", "team_size": 2, "deal": "auto"},
    )
    s["scores"]["team_1"] = 125
    s = finish(s, "b")
    s = game.apply(s, "a", "confirm_round", {}, "seed", organizer=True)
    assert s["active"] == ["b", "c", "e", "f"]
    assert s["eliminated"] == {"team_1": 1}
    scores = s["scores"].copy()
    s = game.apply(s, "a", "next_round", {}, "seed", organizer=True)
    assert all(len(s["hands"][p]) == 7 for p in s["active"])
    assert not s["stock"] and s["scores"] == scores
    assert not s["hands"]["a"] and not s["hands"]["d"]


def test_C03_invalid_negative_adjustment_is_atomic():
    s, actor = review()
    s = finish(s, actor)
    before = deepcopy(s)
    with pytest.raises(ValueError):
        game.apply(
            s,
            "seat_1",
            "score_adjust",
            {"delta": {"seat_1": -10}, "reason": "Invalid"},
            "seed",
            organizer=True,
        )
    assert s == before
