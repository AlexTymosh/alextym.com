"""Full source integration tests: frozen domain, controls, host-owned time, private preview."""

from copy import deepcopy

import pytest
from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.activities.registry import PRODUCTION_REGISTRY, module_ref
from sameplace.games.preferans_activity import clock
from sameplace.games.preferans_activity.registration import preview_configuration
from sameplace.games.preferans_activity.table import PreferansTable, load
from sameplace.contracts.activity_runtime import bounded_json

TABLE = PreferansTable()
SEATS = ("seat_1", "seat_2", "seat_3")
SEED = "ab" * 32


def ctx(seat=0, *, now=1000, remaining=None, organizer=False, seed=SEED):
    return CommandContext(
        Viewer("player", SEATS[seat], organizer=organizer, remaining_ms=remaining),
        now,
        seed,
        remaining,
    )


def start(config=None):
    state = TABLE.create_state(config or {}, SEATS, SEED)
    return TABLE.start(state, ctx()).state


def act(state, seat, action, payload=None, **kw):
    return TABLE.apply_command(state, action, payload or {}, ctx(seat, **kw))


def test_undo_exact_two_opponents_and_private_snapshot():
    state = start()
    old = load(state)[2].game
    state = act(state, 0, "bid", {"bid": {"kind": "regular", "level": 7, "suit": "H"}}).state
    state = act(state, 0, "undo_request", {"reason": "Wrong bid"}).state
    observer = TABLE.project(state, Viewer("spectator", spectator_mode="public_board"))
    assert "controls" not in observer and "hand" not in observer
    with pytest.raises(ActivityError):
        act(state, 0, "undo_vote", {"approve": True})
    state = act(state, 1, "undo_vote", {"approve": True}, remaining=110000).state
    assert load(state)[2].game != old
    state = act(state, 2, "undo_vote", {"approve": True}, remaining=100000).state
    assert load(state)[2].game == old
    assert clock.active(load(state)[1])[0] is None


def test_counter_single_penalty_after_pause_and_no_duplicate():
    state = start()
    with pytest.raises(ActivityError):
        act(state, 0, "counter_start")
    transition = act(state, 1, "counter_start")
    assert transition.remaining_ms == 180000
    # Host restores remaining time after a long interruption, rather than charging downtime.
    state = transition.state
    assert TABLE.pause(state, ctx()).state == state
    assert TABLE.resume(state, ctx(now=9999999)).state == state
    final = TABLE.on_deadline(state, ctx(now=10000000, remaining=0))
    assert load(final.state)[2].score.hill == (6, 0, 0)
    assert final.remaining_ms is None
    with pytest.raises(ActivityError):
        TABLE.on_deadline(final.state, ctx(now=10000001, remaining=0))
    with pytest.raises(ActivityError):
        act(final.state, 1, "counter_start")


def test_admin_correction_uses_trusted_role_and_retains_journal():
    state = start()
    payload = {
        "field": "hill",
        "seat": 1,
        "against": None,
        "delta": 3,
        "reason": "Correction approved",
    }
    with pytest.raises(ActivityError):
        act(state, 0, "score_adjust", payload)
    original = deepcopy(state)
    next_state = act(state, 0, "score_adjust", payload, organizer=True).state
    assert state == original and load(next_state)[2].score.hill == (0, 3, 0)
    assert load(next_state)[1]["score_sheet_adjustments"][0]["delta"] == 3
    assert "controls" not in TABLE.project(
        next_state, Viewer("spectator", spectator_mode="public_summary")
    )
    bounded_json(
        TABLE.project(next_state, Viewer("player", SEATS[0], organizer=True)),
        max_nodes=4096,
        max_text=32768,
    )


def won_round(state):
    first = load(state)[2].game.first_hand
    bid = {"bid": {"kind": "regular", "level": 7, "suit": "H"}}
    state = act(state, first, "bid", bid).state
    for i in (1, 2):
        state = act(state, (first + i) % 3, "pass").state
    view = TABLE.project(state, Viewer("player", SEATS[first]))
    state = act(
        state, first, "discard", {"cards": view["discard_options"][:2], "hide_under_sheet": True}
    ).state
    state = act(state, first, "declare", bid).state
    state = act(state, (first + 1) % 3, "defense", {"decision": "pass"}).state
    return act(state, (first + 2) % 3, "defense", {"decision": "pass"})


def test_next_deal_host_clock_and_replacement_boundary():
    state = start()
    assert not TABLE.can_replace(state, SEATS[0], ctx())
    transition = won_round(state)
    assert transition.round_completed and transition.remaining_ms == 5000
    state = transition.state
    assert TABLE.can_replace(state, SEATS[0], ctx())
    assert "hand" not in TABLE.project(state, Viewer("player", SEATS[0]))
    assert TABLE.replace_controller(state, SEATS[0], ctx()).state == state
    next_deal = TABLE.on_deadline(state, ctx(now=6000, remaining=0, seed="cd" * 32))
    assert load(next_deal.state)[2].round_no == 2
    assert load(next_deal.state)[2].score.version == 1
    assert "redeal_gag" in TABLE.project(next_deal.state, Viewer("player", SEATS[0]))


def test_technical_finish_no_cards_and_exact_metrics():
    state = start()
    transition = act(state, 1, "sheet_discard", {"confirm": True})
    assert transition.result["technical_loser"] == 1 and not transition.review_required
    assert transition.result["players"][1]["technical_losses"] == 1
    metrics = TABLE.ranking_delta(transition.result, SEATS)
    assert metrics[SEATS[1]]["technical_losses"] == 1
    assert "hand" not in TABLE.project(transition.state, Viewer("player", SEATS[1]))
    assert not TABLE.legal_actions(transition.state, Viewer("player", SEATS[1]))


def test_preview_explicit_room_scope_and_default_off(monkeypatch):
    monkeypatch.delenv("SAMEPLACE_PREFERANS_PREVIEW_ENABLED", raising=False)
    assert preview_configuration(lambda: True) == (None, None)
    assert not PRODUCTION_REGISTRY.has_modules
    monkeypatch.setenv("SAMEPLACE_PREFERANS_PREVIEW_ENABLED", "true")
    monkeypatch.setenv("SAMEPLACE_PREFERANS_PREVIEW_ROOMS", "friday")
    assert preview_configuration(lambda: False) == (None, None)
    registry, access = preview_configuration(lambda: True)
    ref = module_ref(TABLE.manifest())
    room = {"slug": "friday", "status": "active", "members": {"alice": {"status": "active"}}}
    assert registry.catalogue(lambda r: access(None, room, "alice", r))
    assert not access(None, room, "stranger", ref).permits()
    assert not access(None, {**room, "slug": "elsewhere"}, "alice", ref).permits()
    assert not access(None, {**room, "status": "archived"}, "alice", ref).permits()


def test_state_limit_trace():
    # Exercise multiple settled rounds, preserving all postings. This is not a quota measurement.
    state = start({"parameters": {"pool_target": 40}})
    for i in range(10):
        t = won_round(state)
        assert t.round_completed
        assert len(str(t.state).encode()) < 256 * 1024
        if load(t.state)[2].phase == "final_review":
            break
        state = TABLE.on_deadline(
            t.state, ctx(now=6000 + i * 10000, remaining=0, seed=f"{i + 1:064x}")
        ).state
