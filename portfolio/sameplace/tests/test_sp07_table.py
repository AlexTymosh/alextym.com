"""Full source integration tests: frozen domain, controls, host-owned time, private preview."""

from copy import deepcopy

import pytest
from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.activities.registry import module_ref
from sameplace.rooms.store import MemoryStore
from sameplace.games.preferans_activity import clock
from sameplace.games.preferans_activity.registration import production_configuration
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
    assert transition.round_completed and transition.remaining_ms == 2500
    state = transition.state
    assert TABLE.can_replace(state, SEATS[0], ctx())
    assert "hand" not in TABLE.project(state, Viewer("player", SEATS[0]))
    assert TABLE.replace_controller(state, SEATS[0], ctx()).state == state
    next_deal = TABLE.on_deadline(state, ctx(now=6000, remaining=0, seed="cd" * 32))
    assert load(next_deal.state)[2].round_no == 2
    assert load(next_deal.state)[2].score.version == 1
    projected = TABLE.project(next_deal.state, Viewer("player", SEATS[0]))
    assert "redeal_gag" in projected
    assert projected["activity_started_at_ms"] == 20000


def test_technical_finish_no_cards_and_exact_metrics():
    state = start()
    transition = act(state, 1, "sheet_discard", {"confirm": True})
    assert transition.result["technical_loser"] == 1 and not transition.review_required
    assert transition.result["players"][1]["technical_losses"] == 1
    metrics = TABLE.ranking_delta(transition.result, SEATS)
    assert metrics[SEATS[1]]["technical_losses"] == 1
    assert "hand" not in TABLE.project(transition.state, Viewer("player", SEATS[1]))
    assert not TABLE.legal_actions(transition.state, Viewer("player", SEATS[1]))


def test_registered_preferans_uses_catalogue_policy():
    registry, access = production_configuration()
    ref = module_ref(TABLE.manifest())
    room = {"slug": "friday", "status": "active", "members": {"alice": {"status": "active"}}}
    store = MemoryStore()

    def check(unit):
        assert registry.catalogue(lambda r: access(unit, room, "alice", r))
        assert not access(unit, room, "stranger", ref).permits()
        assert access(unit, {**room, "slug": "elsewhere"}, "alice", ref).allows_new()
        assert not access(unit, {**room, "status": "archived"}, "alice", ref).permits()

    store.run(check)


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


def test_technical_finish_exposes_only_public_tear_anchor():
    transition = act(start(), 1, "sheet_discard", {"confirm": True})
    for viewer in (Viewer("player", SEATS[0]), Viewer("spectator", spectator_mode="public_board")):
        projected = TABLE.project(transition.state, viewer)
        assert projected["sheet_loser"] == 1
        assert "hand" not in projected and "command_choices" not in projected
        assert "final_accounting" not in projected


def test_final_confirmation_permission_and_elections():
    from types import SimpleNamespace
    from sameplace.games.preferans_activity import table

    session = SimpleNamespace(phase="final_review", seats=SEATS)
    control = {"sealed": False, "punches": []}
    owner = Viewer("player", SEATS[0], organizer=True)
    guest = Viewer("player", SEATS[1])
    assert table.choices(session, control, owner)["final_confirm"] == [{}]
    assert "final_confirm" not in table.choices(session, control, guest)
    control["punches"] = [{"to": 1, "replacement": None}]
    assert "final_confirm" not in table.choices(session, control, owner)
    assert "punch_choose" in table.choices(session, control, guest)
    control["punches"][0]["replacement"] = 0
    assert table.choices(session, control, owner)["final_confirm"] == [{}]


def test_notebook_history_keeps_latest_mark_and_authoritative_totals():
    state = won_round(start()).state
    view = TABLE.project(state, Viewer("player", SEATS[0], organizer=True))
    sheet = view["notebook"]
    assert sheet["exact"] and sheet["steps"]
    assert any(mark.get("latest") for mark in sheet["marks"])
    assert [row[-1] if row else 0 for row in sheet["pool"]] == view["score"]["pool"]
    assert "notebook" not in TABLE.project(
        state, Viewer("spectator", spectator_mode="public_summary")
    )


def test_defender_all_mine_awards_defender_not_declarer():
    state = start()
    first = load(state)[2].game.first_hand
    bid = {"bid": {"kind": "regular", "level": 7, "suit": "H"}}
    state = act(state, first, "bid", bid).state
    for i in (1, 2):
        state = act(state, (first + i) % 3, "pass").state
    state = act(
        state,
        first,
        "discard",
        {"cards": TABLE.project(state, Viewer("player", SEATS[first]))["discard_options"][:2]},
    ).state
    state = act(state, first, "declare", bid).state
    defender = (first + 1) % 3
    other = (first + 2) % 3
    state = act(state, defender, "defense", {"decision": "vist"}).state
    state = act(state, other, "defense", {"decision": "vist"}).state
    assert "claim_offer" in TABLE.legal_actions(state, Viewer("player", SEATS[defender]))
    state = act(state, defender, "claim_offer", {}).state
    state = act(state, first, "claim_vote", {"approve": True}).state
    state = act(state, other, "claim_vote", {"approve": True}).state
    session = load(state)[2]
    assert session.game.tricks_won[defender] == 10
    assert session.game.tricks_won[first] == 0
    assert session.score.pool[first] == 0 and session.score.hill[first] > 0


@pytest.mark.parametrize("played", [3, 7])
@pytest.mark.parametrize("defender_offset", [1, 2])
def test_claim_after_actual_tricks_preserves_winners(played, defender_offset):
    state, first = regular_with_two_visters()
    for _ in range(played):
        game = load(state)[2].game
        actor = game.controllers[game.turn]
        choices = TABLE.project(state, Viewer("player", SEATS[actor]))["command_choices"]
        state = act(state, actor, "play", choices["play"][0]).state
    before = load(state)[2].game
    assert len(before.completed_tricks) == played // 3
    assert len(before.trick) == played % 3
    claimant = (first + defender_offset) % 3
    state = act(state, claimant, "claim_offer", {}).state
    with pytest.raises(ActivityError):
        act(state, claimant, "claim_vote", {"approve": True})
    for voter in (i for i in range(3) if i != claimant):
        state = act(state, voter, "claim_vote", {"approve": True}).state
    game = load(state)[2].game
    expected = list(before.tricks_won)
    expected[claimant] += 10 - len(before.completed_tricks)
    assert game.tricks_won == tuple(expected)
    assert game.completed_tricks == before.completed_tricks
    assert sum(game.tricks_won) == 10
    assert not game.claim_pending


def regular_with_two_visters():
    state = start()
    first = load(state)[2].game.first_hand
    bid = {"bid": {"kind": "regular", "level": 7, "suit": "H"}}
    state = act(state, first, "bid", bid).state
    for i in (1, 2):
        state = act(state, (first + i) % 3, "pass").state
    state = act(
        state,
        first,
        "discard",
        {"cards": TABLE.project(state, Viewer("player", SEATS[first]))["discard_options"][:2]},
    ).state
    state = act(state, first, "declare", bid).state
    for i in (1, 2):
        state = act(state, (first + i) % 3, "defense", {"decision": "vist"}).state
    return state, first


def test_rejected_claim_keeps_played_cards_and_counts():
    state, first = regular_with_two_visters()
    game = load(state)[2].game
    actor = game.controllers[game.turn]
    choices = TABLE.project(state, Viewer("player", SEATS[actor]))["command_choices"]
    state = act(state, actor, "play", choices["play"][0]).state
    before = load(state)[2].game
    state = act(state, (first + 1) % 3, "claim_offer", {}).state
    state = act(state, first, "claim_vote", {"approve": False}).state
    game = load(state)[2].game
    assert (game.hands, game.trick, game.tricks_won, game.turn) == (
        before.hands,
        before.trick,
        before.tricks_won,
        before.turn,
    )
    assert not game.claim_pending
    repeated = act(state, (first + 1) % 3, "claim_offer", {}).state
    assert load(repeated)[2].game.claim_pending
    with pytest.raises(ActivityError):
        act(repeated, (first + 1) % 3, "claim_offer", {})


@pytest.mark.parametrize("field,against", [("hill", None), ("pool", None), ("vist", 2)])
def test_all_score_fields_preserve_exact_journal(field, against):
    state = start()
    payload = {
        "field": field,
        "seat": 1,
        "against": against,
        "delta": 3,
        "reason": "Approved correction",
    }
    with pytest.raises(ActivityError):
        act(state, 0, "score_adjust", payload)
    state = act(state, 0, "score_adjust", payload, organizer=True).state
    state = act(state, 0, "score_adjust", {**payload, "delta": -1}, organizer=True).state
    viewer = Viewer("player", SEATS[0], organizer=True)
    page = TABLE.project_notebook_page(state, viewer, 0)
    assert page["exact"] and page["total"] == 2
    assert [row["balance"] for row in page["rows"]] == [3, 2]
    assert [row["delta"] for row in page["rows"]] == [3, -1]
    assert all(row["field"] == field and row["against"] == against for row in page["rows"])
    assert page["next_offset"] is None
    before = deepcopy(state)
    with pytest.raises(ActivityError):
        act(state, 0, "score_adjust", {**payload, "delta": -3}, organizer=True)
    assert state == before
    with pytest.raises(ActivityError):
        TABLE.project_notebook_page(state, Viewer("spectator", spectator_mode="public_board"), 0)


def test_notebook_page_long_correction_trace_and_read_only():
    state = start()
    for i in range(45):
        payload = {
            "field": "hill",
            "seat": i % 3,
            "against": None,
            "delta": 1,
            "reason": "Correction",
        }
        state = act(state, 0, "score_adjust", payload, organizer=True).state
    viewer = Viewer("player", SEATS[0])
    before = deepcopy(state)
    pages = [TABLE.project_notebook_page(state, viewer, offset) for offset in (0, 20, 40)]
    assert [len(page["rows"]) for page in pages] == [20, 20, 5]
    assert [page["next_offset"] for page in pages] == [20, 40, None]
    assert all(page["exact"] and page["total"] == 45 for page in pages)
    assert [row["balance"] for row in pages[-1]["rows"]] == [14, 14, 15, 15, 15]
    for page in pages:
        bounded_json({"notebook_page": page}, max_nodes=4096, max_text=32768)
    assert state == before
    with pytest.raises(ActivityError):
        TABLE.project_notebook_page(state, viewer, 45)


@pytest.mark.parametrize("reason", ["", "x", "x" * 30])
def test_correction_reason_optional_and_bounded(reason):
    state = start()
    payload = {"field": "hill", "seat": 0, "against": None, "delta": 1, "reason": reason}
    state = act(state, 0, "score_adjust", payload, organizer=True).state
    assert load(state)[1]["adjustments"][-1]["reason"] == reason
    with pytest.raises(ActivityError):
        act(state, 0, "score_adjust", {**payload, "reason": "x" * 31}, organizer=True)


def test_declaration_undo_requires_both_opponents():
    state = start()
    first = load(state)[2].game.first_hand
    bid = {"bid": {"kind": "regular", "level": 7, "suit": "H"}}
    state = act(state, first, "bid", bid).state
    for i in (1, 2):
        state = act(state, (first + i) % 3, "pass").state
    state = act(
        state,
        first,
        "discard",
        {"cards": TABLE.project(state, Viewer("player", SEATS[first]))["discard_options"][:2]},
    ).state
    before = load(state)[2].game
    state = act(state, first, "declare", bid).state
    assert "undo_request" in TABLE.legal_actions(state, Viewer("player", SEATS[first]))
    state = act(state, first, "undo_request", {"reason": "Wrong contract"}).state
    state = act(state, (first + 1) % 3, "undo_vote", {"approve": True}, remaining=110000).state
    assert load(state)[2].game != before
    state = act(state, (first + 2) % 3, "undo_vote", {"approve": True}, remaining=100000).state
    assert load(state)[2].game == before


def test_r07_turn_clock_is_projected_and_does_not_reset_on_counter_start():
    state = start()
    player = Viewer("player", SEATS[0])
    assert TABLE.project(state, player)["activity_started_at_ms"] == 4650
    state = act(state, 1, "counter_start", now=5000).state
    assert TABLE.project(state, player)["activity_started_at_ms"] == 4650
    state = act(
        state,
        0,
        "bid",
        {"bid": {"kind": "regular", "level": 7, "suit": "H"}},
        now=6000,
        remaining=179000,
    ).state
    assert TABLE.project(state, player)["activity_started_at_ms"] == 6000


def test_r07_widow_review_ends_at_declaration():
    state = start()
    first = load(state)[2].game.first_hand
    bid = {"bid": {"kind": "regular", "level": 7, "suit": "H"}}
    state = act(state, first, "bid", bid).state
    for i in (1, 2):
        state = act(state, (first + i) % 3, "pass").state
    player = Viewer("player", SEATS[first])
    state = act(
        state, first, "discard", {"cards": TABLE.project(state, player)["discard_options"][:2]}
    ).state
    assert {"kind": "widow"} in TABLE.project(state, player)["command_choices"]["overlay_open"]
    state = act(state, first, "declare", bid).state
    for i in range(3):
        projected = TABLE.project(state, Viewer("player", SEATS[i]))
        assert "widow" not in projected
        assert {"kind": "widow"} not in projected["command_choices"].get("overlay_open", [])


def test_r07_open_defenders_see_each_other_without_disclosing_declarer():
    from dataclasses import replace
    from sameplace.games.preferans.domain.game import DefenseDecision, DefenseMode, Phase
    from sameplace.games.preferans_activity import projection

    state, declarer = regular_with_two_visters()
    session = load(state)[2]
    vister, passer = (declarer + 1) % 3, (declarer + 2) % 3
    defense = [None, None, None]
    defense[vister], defense[passer] = DefenseDecision.VIST, DefenseDecision.PASS
    game = replace(
        session.game,
        defense=tuple(defense),
        phase=Phase.PLAY,
        mode=DefenseMode.OPEN,
        exposed_hands=frozenset({passer}),
    )
    opened = replace(session, game=game)
    for seat, other in [(vister, passer), (passer, vister)]:
        hands = projection.project(opened, Viewer("player", SEATS[seat]))["open_hands"]
        assert [h["seat"] for h in hands] == [other]
        assert hands[0]["cards"] == [projection.card(c) for c in game.hands[other]]
    assert "open_hands" not in projection.project(
        opened, Viewer("spectator", spectator_mode="public_board")
    )
    assert [
        h["seat"]
        for h in projection.project(opened, Viewer("player", SEATS[declarer]))["open_hands"]
    ] == [passer]
    closed = replace(opened, game=replace(game, mode=DefenseMode.CLOSED, exposed_hands=frozenset()))
    assert projection.project(closed, Viewer("player", SEATS[passer]))["open_hands"] == []


def test_r07_offer_additional_tricks_is_bounded_by_contract_and_remaining_tricks():
    from dataclasses import replace
    from sameplace.games.preferans.domain.claims import by_own_options, claim_awards
    from sameplace.games.preferans.domain.game import DefenseDecision

    state, declarer = regular_with_two_visters()
    game = load(state)[2].game
    defender = (declarer + 1) % 3
    defense = list(game.defense)
    defense[(declarer + 2) % 3] = DefenseDecision.PASS
    game = replace(game, defense=tuple(defense), contract=replace(game.contract, level=6))
    assert by_own_options(game, declarer) == (1, 2, 3, 4)
    for target in range(1, 5):
        awards = claim_awards(game, declarer, target)
        assert awards[defender] == target
        assert awards[declarer] == 10 - target
        assert sum(awards) == 10
    with pytest.raises(ValueError):
        claim_awards(game, declarer, 5)


def test_r08_thinking_clock_waits_for_real_deal_and_ignores_old_gag():
    marker = {"redeal_gag": {"game_id": "round-2", "seat": 0, "at_ms": 6000}}
    assert clock.thinking_started_at_ms({}, 1000, 1, "auction", deal_started=True) == 4650
    assert clock.thinking_started_at_ms(marker, 6000, 2, "auction", deal_started=True) == 20000
    assert clock.thinking_started_at_ms(marker, 12000, 2, "auction") == 20000
    assert clock.thinking_started_at_ms(marker, 21000, 2, "auction") == 21000
    assert clock.thinking_started_at_ms(marker, 21000, 3, "auction") == 21000
    assert clock.thinking_started_at_ms(marker, 7000, 2, "declare") == 7000
