"""Server-only automatic round transition and score ledger regressions."""

from copy import deepcopy

import pytest
from sameplace.activities.ports import ActivityError, CommandContext, Viewer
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
    assert review.remaining_ms == 5_000
    view = module.project(review.state, Viewer("player", "a", organizer=True))
    assert view["phase"] == "review"
    row = view["notebook"][-1]
    assert row["end_reason"] == "exit" and row["winners"] == ["a"]
    before = deepcopy(review.state)
    advanced = module.on_deadline(review.state, CommandContext(Viewer("spectator"), 6000, "next"))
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
    assert corrected.remaining_ms == 5_000
    final = module.on_deadline(corrected.state, CommandContext(Viewer("spectator"), 10000, "next"))
    assert final.result["final"] is True and final.remaining_ms is None
    assert module.project(final.state, Viewer("player", "a"))["phase"] == "completed"


def test_seating_only_before_first_pick_of_first_round():
    two = game.start(game.create({}, ("a", "b")), "seed")
    assert not {"swap_request", "shuffle_seats"}.intersection(game.actions(two, "a", True))
    state = game.start(game.create({}, ("a", "b", "c")), "seed")
    assert "shuffle_seats" in game.actions(state, "a", True)
    state = game.apply(state, "a", "deal_pick", {"slots": [next(iter(state["stock"]))]}, "seed")
    assert "shuffle_seats" not in game.actions(state, "a", True)
    _, review = _review()
    # The existing manual API remains a compatibility/recovery path.
    from sameplace.games.domino_activity.adapter import _load

    following = game.advance_round(_load(review.state), "next")
    assert following["round"] == 2
    assert "shuffle_seats" not in game.actions(following, "a", True)


def test_manual_stock_draw_after_simulated_idle_preserves_private_views():
    state = controlled_board(
        {"a": ["2:2", "3:4"], "b": ["1:2"], "c": ["4:5"]},
        [{"tile": "1:1", "parent": None, "closed": False}],
        {f"1:1/{i}": 1 for i in range(4)},
        config={"draw_choice": "manual"},
    )
    state["excluded"].remove("1:3")
    state["excluded"].remove("0:4")
    state["stock"] = {"0": "1:3", "1": "0:4"}
    module = DominoActivity()
    before = _pack(game.validate_state(state))
    original = deepcopy(before)
    player = Viewer("player", "a")
    other = Viewer("player", "b")
    spectator = Viewer("spectator", spectator_mode="public_board")
    assert "draw" in module.legal_actions(before, player)
    assert module.project(before, player)["stock_slots"] == ["0", "1"]
    old_hand = module.project(before, other)["hand"]
    # A logical clock jump, not a wall-clock sleep or a production realtime test.
    after = module.apply_command(
        before, "draw", {"slot": "0"}, CommandContext(player, 1_801_000, "idle-draw")
    ).state
    assert before == original
    view = module.project(after, player)
    assert "1:3" in view["hand"] and view["stock_count"] == 1
    assert "draw" not in module.legal_actions(after, player)
    assert "place" in module.legal_actions(after, player)
    assert module.project(after, other)["hand"] == old_hand
    assert "hand" not in module.project(after, spectator)
    assert "stock_slots" not in module.project(after, spectator)


def test_review_hold_is_shared_nonrenewable_and_only_holder_can_shuffle():
    module, review = _review()
    owner = Viewer("player", "a", organizer=True)
    holder = Viewer("player", "b")
    guest = Viewer("spectator", spectator_mode="public_board", remaining_ms=172_000)
    held = module.apply_command(
        review.state, "hold_auto_deal", {}, CommandContext(holder, 3100, "s", 2900)
    )
    assert held.remaining_ms == 180_000
    state = module.decode(held.state, 1)
    info = module.project(state, guest)
    assert info["round_hold_by"] == "b" and info["round_auto_remaining_ms"] == 172_000
    assert "hand" not in info and not module.legal_actions(state, guest)
    for viewer, action in [
        (owner, "shuffle_now"),
        (owner, "confirm_round"),
        (owner, "hold_auto_deal"),
        (holder, "hold_auto_deal"),
    ]:
        with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
            module.apply_command(state, action, {}, CommandContext(viewer, 3101, "s", 179999))
    revised = module.apply_command(
        state,
        "score_adjust",
        {"delta": {"a": 1}, "reason": "Correction"},
        CommandContext(owner, 4100, "s", 179000),
    )
    assert revised.remaining_ms == 179000
    manual = module.apply_command(
        revised.state, "shuffle_now", {}, CommandContext(holder, 4120, "next", 178980)
    )
    elapsed = module.on_deadline(revised.state, CommandContext(guest, 183100, "next"))
    assert manual.state == elapsed.state and manual.round_completed and elapsed.round_completed
    assert module.project(manual.state, holder)["round"] == 2
    assert "shuffle_now" not in module.legal_actions(manual.state, holder)


def test_vote_does_not_extend_hold_and_successful_undo_restores_play():
    module, review = _review()
    owner = Viewer("player", "a", organizer=True)
    other = Viewer("player", "b")
    held = module.apply_command(
        review.state, "hold_auto_deal", {}, CommandContext(other, 2100, "s", 3900)
    )
    vote = module.apply_command(
        held.state, "undo_request", {}, CommandContext(owner, 3100, "s", 179000)
    )
    assert vote.remaining_ms == 179000
    expired = module.on_deadline(vote.state, CommandContext(other, 182100, "s"))
    assert module.project(expired.state, owner)["round"] == 2
    restored = module.apply_command(
        vote.state, "vote", {"approve": True}, CommandContext(other, 4100, "s", 178000)
    )
    projected = module.project(restored.state, owner)
    assert projected["phase"] == "playing" and "round_hold_by" not in projected
    assert restored.remaining_ms is None
