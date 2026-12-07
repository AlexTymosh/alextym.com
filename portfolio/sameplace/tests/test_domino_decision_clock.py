"""Clock policy and settlement tests, independent of real time and Firestore."""

from copy import deepcopy

import pytest
from sameplace.games.domino.domain import decision_clock as clock, game


def opened(config=None, seats=("a", "b")):
    ready = game.create({"deal": "auto", **(config or {})}, seats)
    state = game.start(ready, "seed")
    assert state["phase"] == "opening"
    timing = clock.sync(None, ready, state, 1000, None)
    return state, timing


def begin(state, timing):
    other = next(p for p in state["active"] if p != state["turn"])
    return clock.command(timing, state, other, "counter_start")


def test_counter_is_opponent_started_and_not_automatic():
    state, timing = opened()
    target = state["turn"]
    other = next(p for p in state["active"] if p != target)
    assert clock.remaining_ms(timing, state) is None
    assert clock.actions(timing, state, target) == ()
    assert clock.actions(timing, state, "spectator") == ()
    assert clock.actions(timing, state, other) == ("counter_start",)
    active = begin(state, timing)
    assert clock.remaining_ms(active, state) == 180_000
    assert clock.actions(active, state, other) == ("counter_cancel",)
    assert clock.actions(active, state, target) == ()
    assert clock.remaining_ms(clock.command(active, state, other, "counter_cancel"), state) is None


@pytest.mark.parametrize(
    "config",
    [
        {"counter_enabled": False},
        {
            "ending": "first_winner",
            "exit_formula": "winner_others",
            "fish_formula": "winner_others",
        },
    ],
)
def test_disabled_and_positive_score_modes(config):
    state, timing = opened(config)
    assert not clock.enabled(state)
    assert all(not clock.actions(timing, state, p) for p in state["active"])
    with pytest.raises(ValueError):
        begin(state, timing)


def test_repeated_penalties_keep_turn_and_defer_limit_to_round_end():
    state, timing = opened()
    actor = state["turn"]
    state["scores"][actor] = 120
    timing = begin(state, timing)
    for i in range(2):
        timing = clock.expired(
            timing,
            state,
            lambda p, amount: game.record_time_penalty(state, p, (i + 1) * 180_000, amount),
        )
        assert state["scores"][actor] == 130 + i * 10
        assert state["turn"] == actor and state["phase"] == "opening"
        assert state["result"] is None
        assert timing["counter"]["charged"] == (i + 1) * 10
        assert clock.remaining_ms(timing, state) == 180_000
        assert state["journal"][-1]["kind"] == "penalty"
        assert state["journal"][-1]["delta"] == {actor: 10}
    game.validate_state(state)


def test_team_penalty_charges_team_once():
    state, timing = opened({"team_size": 2}, ("a", "b", "c", "d"))
    target = state["turn"]
    timing = clock.expired(
        begin(state, timing),
        state,
        lambda p, amount: game.record_time_penalty(state, p, 181000, amount),
    )
    assert state["scores"][state["teams"][target]] == 10
    assert sum(state["scores"].values()) == 10
    assert timing["counter"]["charged"] == 10


def test_vote_pause_and_resume_keep_remaining_budget():
    state, timing = opened()
    timing = begin(state, timing)
    paused = deepcopy(state)
    paused["vote"] = {"kind": "redeal_request"}
    paused_clock = clock.sync(timing, state, paused, 41000, 140000)
    assert clock.remaining_ms(paused_clock, paused) is None
    assert paused_clock["counter"]["remaining_ms"] == 140000
    resumed_clock = clock.sync(paused_clock, paused, state, 100000, None)
    assert clock.remaining_ms(resumed_clock, state) == 140000
    assert clock.project(resumed_clock, 130000)["counter"]["remaining_ms"] == 130000


def test_authoritative_placement_ends_counter_and_starts_new_thinking_time():
    state, timing = opened()
    timing = begin(state, timing)
    played = game.apply(
        state,
        state["turn"],
        "place",
        {"placements": [{"tile": state["opening_tile"], "end": None}], "closed": False},
        "move",
        5000,
    )
    updated = clock.sync(timing, state, played, 5000, 176000)
    assert updated is not None and updated["counter"] is None
    assert updated["target"] == played["turn"] and updated["started_at_ms"] == 5000


def test_legacy_rules_stay_frozen():
    state, timing = opened()
    state["rules"].pop("counter_enabled")
    before = deepcopy(state["rules"])
    assert game.validate_state(state)["rules"] == before
    assert not clock.enabled(state)
    assert all(not clock.actions(timing, state, p) for p in state["active"])


def test_clock_expiry_stops_at_defensive_budget_limit():
    state, timing = opened()
    timing = clock.expired(begin(state, timing), state, lambda *_: False)
    assert timing["counter"] is None and clock.remaining_ms(timing, state) is None
