"""Independent logical deadlines, counter debts and express finalization."""

from dataclasses import replace

import pytest
from oligarch_fixtures import country, zaporizhzhia
from test_oligarch_bankruptcy import debt_state
from test_oligarch_market import bundle, with_economy
from test_oligarch_turns import POLICY, SEATS, active, buy, cash, position_at, seed_for

from sameplace.games.oligarch.domain import clocks as c
from sameplace.games.oligarch.domain import economy as e
from sameplace.games.oligarch.domain import game as g
from sameplace.games.oligarch.domain import market as m
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch.domain.money import RuleError

WALL = 1_000_000


def attach(ed, state=None, express=None):
    return c.attach(ed, state if state is not None else active(ed), now_ms=WALL, express_ms=express)


def cmd(ed, state, seat, action, at=0, payload=None, roll=None, organizer=False):
    seed = "clock" if roll is None else seed_for(state.game, roll)
    return c.apply(
        ed,
        state,
        seat,
        action,
        {} if payload is None else payload,
        seed=seed,
        now_ms=WALL + at,
        organizer=organizer,
    )


def expire(ed, state, at=None):
    due = c.next_deadline(state)
    return c.expire(ed, state, due, now_ms=due.wall_ms if at is None else WALL + at)


def start(ed, state, at=0, seat="bob"):
    return cmd(ed, state, seat, "counter_start", at).state


def test_express_clock_begins_only_after_order_selection():
    ed = zaporizhzhia()
    state = c.create(ed, SEATS, POLICY, "setup", now_ms=WALL, express_ms=1800000)
    assert c.next_deadline(state) is None
    assert "counter_start" not in c.legal_actions(ed, state, "bob")
    for seat, at, values in (("alice", 100, (6, 6)), ("bob", 500, (1, 1)), ("cara", 1000, (2, 2))):
        state = cmd(ed, state, seat, "order_roll", at, roll=values).state
    assert state.express_deadline_ms == 1801000
    assert c.next_deadline(state).wall_ms == WALL + 1801000


@pytest.mark.parametrize("factory", [zaporizhzhia, country])
def test_counter_once_penalty_no_forced_roll(factory):
    ed = factory()
    state = start(ed, attach(ed))
    assert c.remaining_ms(state, WALL + 1000) == 179000
    due = c.next_deadline(state)
    with pytest.raises(RuleError, match="DEADLINE_NOT_DUE"):
        c.expire(ed, state, due, now_ms=due.wall_ms - 1)
    with pytest.raises(RuleError, match="DEADLINE_EXPIRED"):
        cmd(ed, state, "alice", "roll", 180000)
    out = expire(ed, state)
    result = out.state
    assert result.game.phase == "await_roll" and result.game.random_index == 0
    assert result.game.economy.account("alice").cash == 145000
    assert result.game.economy.journal[-1].kind == "counter_penalty"
    assert result.counter.status == "charged" and c.next_deadline(result) is None
    assert "counter_start" not in c.legal_actions(ed, result, "cara")
    with pytest.raises(RuleError, match="STALE_DEADLINE"):
        c.expire(ed, result, due, now_ms=due.wall_ms)
    assert reconcile(ed, result.game.economy, out.pages)
    result = cmd(ed, result, "alice", "roll", 180001, roll=(1, 2)).state
    assert result.counter is None and "counter_start" in c.legal_actions(ed, result, "bob")


def test_initiator_or_organizer_cancel_consumes_activation():
    ed = zaporizhzhia()
    state = attach(ed)
    assert "counter_start" not in c.legal_actions(ed, state, "alice")
    assert "counter_start" not in c.legal_actions(ed, state, "spectator")
    state = start(ed, state)
    with pytest.raises(RuleError, match="ILLEGAL_ACTION"):
        cmd(ed, state, "cara", "counter_cancel", 100)
    for seat, organizer in (("bob", False), ("cara", True)):
        out = cmd(ed, state, seat, "counter_cancel", 200, organizer=organizer).state
        assert out.counter.status == "cancelled" and c.next_deadline(out) is None
        assert "counter_start" not in c.legal_actions(ed, out, "cara")


def test_trade_and_property_changes_do_not_reset_wait_or_express():
    ed = zaporizhzhia()
    state = start(ed, attach(ed, buy(active(ed), ed, "cara", "c5"), express=1800000))
    initial = state.counter
    state = cmd(ed, state, "cara", "mortgage", 1000, {"cell_id": "c5"}).state
    state = cmd(
        ed,
        state,
        "bob",
        "trade_propose",
        2000,
        {
            "recipient": "alice",
            "give": bundle(money=100),
            "receive": bundle(),
            "counter_id": None,
        },
    ).state
    state = cmd(ed, state, "alice", "trade_accept", 3000, {"offer_id": state.game.offer_seq}).state
    assert state.counter == initial and state.express_deadline_ms == 1800000
    assert c.next_deadline(state).wall_ms == WALL + 180000


def test_pause_freezes_all_active_time_and_stale_deadline():
    ed = zaporizhzhia()
    state = start(ed, attach(ed, express=1800000))
    old = c.next_deadline(state)
    paused = c.pause(ed, state, now_ms=WALL + 60000)
    assert paused.elapsed_ms == 60000 and c.next_deadline(paused) is None
    assert not c.legal_actions(ed, paused, "alice")
    resumed = c.resume(ed, paused, now_ms=WALL + 600000)
    assert c.next_deadline(resumed).wall_ms == WALL + 720000
    assert c.remaining_ms(resumed, WALL + 600000) == 120000
    with pytest.raises(RuleError, match="STALE_DEADLINE"):
        c.expire(ed, resumed, old, now_ms=WALL + 720000)
    result = expire(ed, resumed).state
    assert result.game.economy.account("alice").cash == 145000
    assert c.next_deadline(result).wall_ms == WALL + 2340000


def test_uncertain_restart_freezes_last_committed_elapsed():
    ed = zaporizhzhia()
    state = start(ed, attach(ed, express=1800000), at=1000)
    paused = c.pause(ed, state, now_ms=WALL + 1000000, continuity_proven=False)
    assert paused.elapsed_ms == 1000
    resumed = c.resume(ed, paused, now_ms=WALL + 1100000)
    assert c.remaining_ms(resumed, WALL + 1100000) == 180000
    assert resumed.game.economy.account("alice").cash == 150000
    with pytest.raises(RuleError, match="INVALID_INTEGER"):
        c.resume(ed, paused, now_ms=WALL + 999999)


def test_auction_bid_extends_only_auction_and_preserves_reserve_on_pause():
    ed = zaporizhzhia()
    state = attach(ed, express=30000)
    state = cmd(ed, state, "alice", "roll", 1000, roll=(1, 2)).state
    state = cmd(ed, state, "alice", "decline_purchase", 2000).state
    old = c.next_deadline(state)
    assert old.kind == "auction" and old.wall_ms == WALL + 17000
    state = cmd(ed, state, "bob", "auction_bid", 16000, {"amount": 1000}).state
    assert c.next_deadline(state).kind == "express"  # auction now due at 31000
    assert m.available(state.game, "bob") == 149000
    paused = c.pause(ed, state, now_ms=WALL + 17000)
    resumed = c.resume(ed, paused, now_ms=WALL + 117000)
    assert m.available(resumed.game, "bob") == 149000
    assert c.next_deadline(resumed).wall_ms == WALL + 130000
    state = expire(ed, resumed).state
    assert state.game.stop_after_turn and state.game.phase == "auction"
    state = expire(ed, state).state
    assert state.game.phase == "completed" and state.game.result_kind == "express"
    assert state.game.economy.asset("c3").owner == "bob"
    assert state.game.turn == 1 and c.next_deadline(state) is None


def test_counter_suspended_for_building_auction_then_resumes_remaining():
    ed = replace(zaporizhzhia(), ordinary_stock=4)
    game = active(ed)
    for seat, cells in (("alice", ("c1", "c3")), ("bob", ("c6", "c8", "c9"))):
        for cell in cells:
            game = buy(game, ed, seat, cell)
    for cell in ("c1", "c3", "c1"):
        game = with_economy(ed, game, e.build, "alice", cell)
    state = start(ed, attach(ed, game, express=1800000))
    state = cmd(ed, state, "alice", "build", 100000, {"cell_id": "c3"}).state
    assert state.counter.status == "suspended" and state.counter.remaining_ms == 80000
    assert c.next_deadline(state).kind == "auction"
    state = expire(ed, state).state
    assert state.game.phase == "await_roll" and state.counter.status == "running"
    assert c.next_deadline(state).wall_ms == WALL + 195000
    assert state.express_deadline_ms == 1800000
    state = expire(ed, state).state
    assert state.counter.status == "charged"


def test_purchase_decline_resolves_wait_and_no_counter_during_auction():
    ed = zaporizhzhia()
    state = attach(ed)
    state = cmd(ed, state, "alice", "roll", 0, roll=(1, 2)).state
    state = start(ed, state)
    state = cmd(ed, state, "alice", "decline_purchase", 1000).state
    assert state.counter is None
    assert all("counter_start" not in c.legal_actions(ed, state, seat) for seat in SEATS)


def test_unaffordable_fine_restores_same_decision_without_second_counter():
    ed = zaporizhzhia()
    game = cash(buy(active(ed), ed, "alice", "c5"), "alice", 100, ed)
    state = start(ed, attach(ed, game))
    before = state.counter.key
    state = expire(ed, state).state
    assert state.game.phase == "debt_resolution" and state.game.penalty_resume_phase == "await_roll"
    assert state.game.economy.account("alice").cash == 100
    assert "roll" not in c.legal_actions(ed, state, "alice")
    state = cmd(ed, state, "alice", "mortgage", 180001, {"cell_id": "c5"}).state
    state = cmd(ed, state, "alice", "debt_pay", 180002).state
    assert state.game.phase == "await_roll" and state.counter.key == before
    assert state.counter.status == "charged" and "counter_start" not in c.legal_actions(
        ed, state, "cara"
    )
    assert state.game.economy.account("alice").cash == 5100
    assert reconcile(ed, state.game.economy, ())


def test_counter_penalty_debt_does_not_remove_original_creditor():
    ed = zaporizhzhia()
    game = debt_state(ed, cash(active(ed), "alice", 6000, ed), creditor="bob", amount=4000)
    state = start(ed, attach(ed, game))
    state = expire(ed, state).state
    assert tuple(d.reason for d in state.game.obligations) == ("card", "counter")
    state = cmd(ed, state, "alice", "debt_pay", 180001).state
    assert state.game.economy.account("bob").cash == 154000
    assert state.game.economy.account("alice").cash == 2000
    assert state.game.obligations == (g.Obligation("alice", None, 5000, "counter"),)
    assert "counter_start" not in c.legal_actions(ed, state, "cara")
    assert "declare_bankruptcy" in c.legal_actions(ed, state, "alice")
    assert reconcile(ed, state.game.economy, ())


def test_fine_during_third_failed_jail_attempt_preserves_dice_and_continuation():
    ed = zaporizhzhia()
    game = position_at(active(ed), "alice", 10, jailed=True, attempts=2)
    game = replace(cash(buy(game, ed, "alice", "c5"), "alice", 0, ed), phase="await_jail_choice")
    state = attach(ed, game)
    state = cmd(ed, state, "alice", "jail_roll", roll=(1, 2)).state
    assert state.game.continuation == "jail_move"
    state = start(ed, state)
    state = expire(ed, state).state
    state = cmd(ed, state, "alice", "mortgage", 180001, {"cell_id": "c5"}).state
    state = cmd(ed, state, "alice", "debt_pay", 180002).state
    assert state.game.player("alice").position == 13
    assert not state.game.player("alice").jailed and state.game.last_roll == (1, 2)
    assert state.game.phase == "purchase_choice" and state.game.economy.account("alice").cash == 0
    assert reconcile(ed, state.game.economy, ())


def test_fine_bankruptcy_and_express_completion_do_not_start_next_turn():
    ed = zaporizhzhia()
    state = start(ed, attach(ed, cash(active(ed), "alice", 0, ed), express=190000))
    state = expire(ed, state).state  # counter debt first
    state = expire(ed, state).state  # express now pending
    assert state.game.stop_after_turn and state.game.phase == "debt_resolution"
    out = cmd(ed, state, "alice", "declare_bankruptcy", 190001)
    assert out.state.game.phase == "completed" and out.state.game.result_kind == "express"
    assert out.state.game.result == (("bob", 1, 150000), ("cara", 1, 150000), ("alice", 3, 0))
    assert out.state.game.turn == 1 and out.state.game.winner is None
    assert all(event.kind != "turn_started" for event in out.events)


def test_express_expiry_waits_for_double_and_all_landing_settlement():
    ed = zaporizhzhia()
    state = attach(ed, active(ed, position=8), express=1000)
    # Double to visiting jail then still an earned additional roll.
    state = cmd(ed, state, "alice", "roll", 500, roll=(1, 1)).state
    assert state.game.phase == "await_roll" and state.game.doubles == 1
    state = expire(ed, state).state
    assert state.game.stop_after_turn and state.game.phase == "await_roll"
    state = cmd(ed, state, "alice", "roll", 1001, roll=(1, 2)).state
    assert state.game.phase == "purchase_choice"
    state = cmd(ed, state, "alice", "buy", 1002).state
    assert state.game.phase == "completed" and state.game.turn == 1
    assert state.game.economy.asset("c13").owner == "alice"
    assert not c.legal_actions(ed, state, "alice")


def test_express_settled_boundary_ties_and_same_instant_priority():
    ed = zaporizhzhia()
    game = replace(active(ed), phase="end_turn", last_roll=(1, 2))
    state = start(ed, attach(ed, game, express=180000))
    assert c.next_deadline(state).kind == "express"
    state = expire(ed, state).state
    assert state.game.result == tuple((s, 1, 150000) for s in SEATS)
    assert state.game.phase == "completed" and state.game.economy.count == 0
    assert state.counter is None


def test_no_client_clock_payload_and_no_clock_rewind():
    ed = zaporizhzhia()
    state = attach(ed)
    with pytest.raises(RuleError, match="INVALID_PAYLOAD"):
        cmd(ed, state, "bob", "counter_start", payload={"duration": 1})
    with pytest.raises(RuleError, match="ILLEGAL_ACTION"):
        cmd(ed, state, "bob", "expire")
    state = start(ed, state, at=100)
    with pytest.raises(RuleError, match="INVALID_INTEGER"):
        cmd(ed, state, "alice", "roll", 99)


def test_non_default_money_coefficient_scales_fine():
    ed = zaporizhzhia()
    game = g.create(ed, SEATS, e.Policy(10, True, True), "clock")
    game = replace(game, phase="await_roll", current="alice", turn=1, candidates=())
    state = start(ed, attach(ed, game))
    state = expire(ed, state).state
    assert state.game.economy.account("alice").cash == 14500


def test_late_auction_expiry_fences_old_deadline_and_starts_next_estate_lot_at_actual_time():
    ed = zaporizhzhia()
    game = buy(buy(active(ed), ed, "alice", "c1"), ed, "alice", "c5")
    game = debt_state(ed, cash(game, "alice", 0, ed), amount=100000)
    state = attach(ed, game, express=1000)
    state = cmd(ed, state, "alice", "declare_bankruptcy", 100).state
    assert state.game.estate_queue == ("c1", "c5")
    state = expire(ed, state, at=20000).state  # express overdue first
    assert state.game.stop_after_turn
    first = c.next_deadline(state)
    assert first.kind == "auction" and first.logical_ms == 15100
    state = expire(ed, state, at=20000).state
    assert state.game.auction.cell == "c5"
    assert c.next_deadline(state).logical_ms == 35000
    with pytest.raises(RuleError, match="STALE_DEADLINE"):
        c.expire(ed, state, first, now_ms=WALL + 35000)
    state = expire(ed, state).state
    assert state.game.phase == "completed" and state.game.turn == 1
    assert state.game.result_kind == "express"


def test_counter_fine_on_purchase_choice_preserves_earned_double():
    ed = zaporizhzhia()
    game = buy(active(ed, position=1), ed, "alice", "c5")
    game = cash(game, "alice", 0, ed)
    state = attach(ed, game)
    state = cmd(ed, state, "alice", "roll", 0, roll=(1, 1)).state
    assert state.game.phase == "purchase_choice" and state.game.extra_roll
    state = start(ed, state)
    state = expire(ed, state).state
    assert state.game.penalty_resume_phase == "purchase_choice"
    state = cmd(ed, state, "alice", "mortgage", 180001, {"cell_id": "c5"}).state
    state = cmd(ed, state, "alice", "debt_pay", 180002).state
    assert state.game.phase == "purchase_choice" and state.game.extra_roll
    assert state.counter.status == "charged"
    state = cmd(ed, state, "alice", "decline_purchase", 180003).state
    state = expire(ed, state).state
    assert state.game.phase == "await_roll" and state.game.doubles == 1
    assert state.counter is None


def test_pause_does_not_charge_fine_and_repeated_pause_preserves_elapsed():
    ed = zaporizhzhia()
    state = start(ed, attach(ed, express=180000))
    for pause_at, resume_at in ((10000, 40000), (50000, 100000), (120000, 300000)):
        state = c.pause(ed, state, now_ms=WALL + pause_at)
        assert c.next_deadline(state) is None
        state = c.resume(ed, state, now_ms=WALL + resume_at)
    assert state.elapsed_ms == 40000
    assert c.next_deadline(state).wall_ms == WALL + 440000
    assert state.game.economy.account("alice").cash == 150000
    state = expire(ed, state).state
    assert state.game.stop_after_turn and c.next_deadline(state).kind == "counter"
    state = expire(ed, state, at=440000).state
    assert state.game.economy.account("alice").cash == 145000


def test_counter_payment_archives_and_reconciles():
    ed = zaporizhzhia()
    game = active(ed)
    # The 48th financial row produces the first immutable archive page.
    for _ in range(47):
        change = e.bank_payment(ed, game.economy, "alice", 1, credit=True)
        assert not change.pages
        game = replace(game, economy=change.state)
    state = start(ed, attach(ed, game))
    result = expire(ed, state)
    assert len(result.pages) == 1 and len(result.pages[0].rows) == 32
    assert result.state.game.economy.journal[-1].kind == "counter_penalty"
    assert reconcile(ed, result.state.game.economy, result.pages)


def test_invalid_suspended_counter_rejected():
    ed = zaporizhzhia()
    state = start(ed, attach(ed))
    invalid = replace(
        state,
        counter=replace(state.counter, status="suspended", remaining_ms=100, deadline_ms=None),
    )
    with pytest.raises(RuleError):
        c.validate(ed, invalid)
    invalid = replace(state, counter=replace(state.counter, key=None))
    with pytest.raises(RuleError):
        c.validate(ed, invalid)
