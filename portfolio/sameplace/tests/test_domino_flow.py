"""Server-only automatic round transition and score ledger regressions."""

from copy import deepcopy

from sameplace.activities.ports import CommandContext, Viewer
from sameplace.games.domino.domain import game
from sameplace.games.domino_activity.adapter import DominoActivity, _pack

from test_domino_domain import controlled_board


def _review():
    state = controlled_board(
        {"a": ["1:2"], "b": ["3:4"]},
        [{"tile": "1:1", "parent": None, "closed": False}],
        {f"1:1/{i}": 1 for i in range(4)},
    )
    module = DominoActivity()
    transition = module.apply_command(
        _pack(state),
        "place",
        {"placements": [{"tile": "1:2", "end": "1:1/1"}], "closed": False},
        CommandContext(Viewer("player", "a", organizer=True), 1000, "seed"),
    )
    return module, transition


def test_automatic_round_deadline_preserves_scores_and_starts_once():
    module, review = _review()
    assert review.remaining_ms == 12000
    view = module.project(review.state, Viewer("player", "a", organizer=True))
    assert view["phase"] == "review"
    row = view["notebook"][-1]
    assert row["end_reason"] == "exit" and row["winners"] == ["a"]
    before = deepcopy(review.state)
    advanced = module.on_deadline(review.state, CommandContext(Viewer("spectator"), 13000, "next"))
    assert review.state == before
    next_view = module.project(advanced.state, Viewer("player", "a", organizer=True))
    assert next_view["round"] == 2 and next_view["phase"] == "dealing"
    assert next_view["scores"] == view["scores"]
    assert next_view["notebook_count"] == view["notebook_count"]
    assert advanced.round_completed and advanced.remaining_ms is None


def test_manual_correction_has_review_window_before_finalization():
    module, review = _review()
    corrected = module.apply_command(
        review.state,
        "score_adjust",
        {"delta": {"b": 125}, "reason": "Owner correction"},
        CommandContext(Viewer("player", "a", organizer=True), 5000, "seed"),
    )
    assert corrected.remaining_ms == 12000
    final = module.on_deadline(corrected.state, CommandContext(Viewer("spectator"), 17000, "next"))
    assert final.result["final"] is True and final.remaining_ms is None
    assert module.project(final.state, Viewer("player", "a"))["phase"] == "completed"


def test_seating_only_before_first_pick_of_first_round():
    state = game.start(game.create({}, ("a", "b")), "seed")
    assert "shuffle_seats" in game.actions(state, "a", True)
    state = game.apply(state, "a", "deal_pick", {"slots": [next(iter(state["stock"]))]}, "seed")
    assert "shuffle_seats" not in game.actions(state, "a", True)
    _, review = _review()
    # The existing manual API remains a compatibility/recovery path.
    from sameplace.games.domino_activity.adapter import _load

    following = game.advance_automatically(_load(review.state), "next")
    assert following["round"] == 2
    assert "shuffle_seats" not in game.actions(following, "a", True)
