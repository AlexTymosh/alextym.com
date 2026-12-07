"""Estate liquidation, active-seat progression and last-unit auctions."""

from dataclasses import replace

import pytest
from oligarch_fixtures import zaporizhzhia
from test_oligarch_market import bid, command, expire, with_economy
from test_oligarch_turns import active, buy, cash, position_at, throw, top

from sameplace.games.oligarch.domain import economy as e
from sameplace.games.oligarch.domain import game as g
from sameplace.games.oligarch.domain import market as m
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch.domain.money import RuleError


def debt_state(edition, state, debtor="alice", creditor=None, amount=20000, pending=()):
    return g.validate_state(
        edition,
        replace(
            state,
            phase="debt_resolution",
            last_roll=state.last_roll or (1, 2),
            obligations=(g.Obligation(debtor, creditor, amount, "card"),) + pending,
            continuation="finish",
        ),
    )


def bankrupt(edition, state, seat="alice"):
    return command(edition, state, seat, "declare_bankruptcy")


def test_solvent_player_cannot_escape_debt():
    ed = zaporizhzhia()
    state = buy(active(ed), ed, "alice", "c5")
    state = debt_state(ed, cash(state, "alice", 0, ed), amount=10000)
    assert "declare_bankruptcy" not in g.legal_actions(ed, state, "alice")
    with pytest.raises(RuleError, match="ILLEGAL_ACTION"):
        bankrupt(ed, state)
    state = command(ed, state, "alice", "mortgage", {"cell_id": "c5"}).state
    assert command(ed, state, "alice", "debt_pay").state.phase == "end_turn"


def test_bank_estate_queue_and_no_bid():
    ed = zaporizhzhia()
    state = buy(buy(active(ed), ed, "alice", "c1"), ed, "alice", "c5")
    state = with_economy(ed, state, e.mortgage, "alice", "c5")
    state = debt_state(ed, cash(state, "alice", 100, ed), amount=100000)
    first = bankrupt(ed, state)
    state = first.state
    assert state.retired == ("alice",) and state.active == ("bob", "cara")
    assert state.estate_queue == ("c1", "c5") and state.auction.cell == "c1"
    assert state.economy.account("alice").cash == 0
    assert not state.economy.asset("c5").mortgaged
    assert not g.legal_actions(ed, state, "alice")
    state = bid(ed, state, "bob", 1000)
    second = expire(ed, state)
    state = second.state
    assert state.economy.asset("c1").owner == "bob"
    assert state.estate_queue == ("c5",)
    final = expire(ed, state)
    assert final.state.economy.asset("c5").owner is None
    assert final.state.current == "bob" and final.state.turn == 2
    assert final.state.phase == "await_roll" and not final.state.estate_queue
    assert reconcile(ed, final.state.economy, first.pages + second.pages + final.pages)


def hold(state, seat, card):
    return replace(
        state,
        players=tuple(
            replace(p, held=p.held + (card,)) if p.seat == seat else p for p in state.players
        ),
        piles=tuple(replace(p, cards=tuple(c for c in p.cards if c != card)) for p in state.piles),
    )


def test_creditor_receives_liquidated_buildings_cash_card_and_mortgage():
    ed = zaporizhzhia()
    state = active(ed)
    for cell in ("c1", "c3", "c5"):
        state = buy(state, ed, "alice", cell)
    for cell in ("c1", "c3"):
        state = with_economy(ed, state, e.build, "alice", cell)
    state = with_economy(ed, state, e.mortgage, "alice", "c5")
    state = hold(state, "alice", "f16")
    state = debt_state(ed, cash(state, "alice", 100, ed), creditor="bob", amount=50000)
    out = bankrupt(ed, state).state
    assert out.economy.asset("c1").owner == "bob" and out.economy.asset("c1").level == 0
    assert out.economy.asset("c5").mortgaged
    assert out.economy.ordinary == ed.ordinary_stock
    assert out.economy.account("bob").cash == 154100
    assert out.player("bob").held == ("f16",) and not out.player("alice").held
    assert out.current == "bob" and reconcile(ed, out.economy, ())


def test_bank_return_held_card_and_last_survivor():
    ed = zaporizhzhia()
    state = hold(active(ed, seats=("alice", "bob")), "alice", "f16")
    state = debt_state(ed, cash(state, "alice", 0, ed))
    out = bankrupt(ed, state).state
    assert out.phase == "completed" and out.active == ("bob",)
    assert out.result == (("bob", 1, 150000), ("alice", 2, 0))
    assert next(p for p in out.piles if p.id == "fortune").cards[-1] == "f16"
    assert not g.legal_actions(ed, out, "bob")


def test_off_turn_card_bankruptcy_continues_current_turn():
    ed = zaporizhzhia()
    state = cash(active(ed), "bob", 0, ed)
    state = top(state, "city", "b03")
    state = throw(ed, state, (1, 1)).state
    assert state.phase == "debt_resolution" and state.obligations[0].debtor == "bob"
    out = bankrupt(ed, state, "bob").state
    assert out.retired == ("bob",) and out.current == "alice"
    assert out.phase == "await_roll" and out.doubles == 1
    assert out.economy.account("alice").cash == 151000
    assert out.economy.account("cara").cash == 149000


def test_pay_each_cancels_remaining_debts_of_retired_seat():
    ed = zaporizhzhia()
    state = debt_state(
        ed,
        cash(active(ed), "alice", 0, ed),
        creditor="bob",
        pending=(g.Obligation("alice", "cara", 1000, "card"),),
    )
    out = bankrupt(ed, state).state
    assert out.current == "bob" and not out.obligations
    assert out.economy.account("cara").cash == 150000


def test_mortgage_fee_creates_new_debt_then_cascades():
    ed = zaporizhzhia()
    state = buy(active(ed), ed, "alice", "c5")
    state = with_economy(ed, state, e.mortgage, "alice", "c5")
    state = cash(cash(state, "alice", 0, ed), "bob", 0, ed)
    state = debt_state(ed, state, creditor="bob")
    out = bankrupt(ed, state).state
    assert out.phase == "debt_resolution" and out.obligations == (
        g.Obligation("bob", None, 1000, "mortgage_fee"),
    )
    result = bankrupt(ed, out, "bob").state
    assert result.phase == "completed" and result.active == ("cara",)
    assert result.retired == ("alice", "bob")
    assert result.result == (("cara", 1, 150000), ("bob", 2, 0), ("alice", 3, 0))
    assert reconcile(ed, result.economy, ())


def test_third_failed_jail_roll_bankruptcy_skips_without_moving():
    ed = zaporizhzhia()
    state = position_at(active(ed), "alice", 10, jailed=True, attempts=2)
    state = replace(cash(state, "alice", 0, ed), phase="await_jail_choice")
    state = throw(ed, state, (1, 2), name="jail_roll").state
    assert state.continuation == "jail_move"
    out = bankrupt(ed, state).state
    assert out.current == "bob" and out.player("alice").position == 10
    assert not out.player("alice").jailed


def test_build_mortgage_redeem_outside_turn_and_net_worth():
    ed = zaporizhzhia()
    state = buy(buy(active(ed), ed, "bob", "c1"), ed, "bob", "c3")
    state = command(ed, state, "bob", "build", {"cell_id": "c1"}).state
    assert state.current == "alice" and e.net_worth(ed, state.economy, "bob") == 150000
    state = command(ed, state, "bob", "liquidate_group", {"cell_id": "c3"}).state
    state = command(ed, state, "bob", "mortgage", {"cell_id": "c1"}).state
    assert e.net_worth(ed, state.economy, "bob") == 147200
    state = command(ed, state, "bob", "redeem", {"cell_id": "c1"}).state
    assert state.economy.asset("c1").mortgaged is False
    assert reconcile(ed, state.economy, ())


def test_ordinary_last_unit_auction_changes_target_and_resumes():
    ed = replace(zaporizhzhia(), ordinary_stock=4)
    state = active(ed)
    for seat, cells in (("alice", ("c1", "c3")), ("bob", ("c6", "c8", "c9"))):
        for cell in cells:
            state = buy(state, ed, seat, cell)
    for cell in ("c1", "c3", "c1"):
        state = with_economy(ed, state, e.build, "alice", cell)
    state = command(ed, state, "alice", "build", {"cell_id": "c3"}).state
    assert state.auction.kind == "ordinary" and state.economy.ordinary == 1
    assert m.available(state, "alice") == state.economy.account("alice").cash - 5000
    with pytest.raises(RuleError, match="INVALID_BUILD_TARGET"):
        command(ed, state, "bob", "auction_bid", {"amount": 5100, "cell_id": "c3"}, now=2000)
    state = command(
        ed, state, "bob", "auction_bid", {"amount": 5100, "cell_id": "c6"}, now=2000
    ).state
    assert m.available(state, "alice") == state.economy.account("alice").cash
    out = expire(ed, state).state
    assert out.phase == "await_roll" and out.current == "alice"
    assert out.economy.asset("c6").level == 1 and out.economy.ordinary == 0
    assert out.economy.journal[-1].kind == "auction_build"
    assert out.economy.journal[-1].bank_delta == 5100
    assert reconcile(ed, out.economy, ())


def test_whole_group_liquidation_no_four_houses_needed():
    ed = replace(zaporizhzhia(), ordinary_stock=8, final_stock=2)
    state = active(ed)
    for cell in ("c1", "c3", "c6", "c8", "c9"):
        state = buy(state, ed, "alice" if cell in ("c1", "c3") else "bob", cell)
    for cell in ("c1", "c3") * 5:
        state = with_economy(ed, state, e.build, "alice", cell)
    for cell in ("c6", "c8", "c9", "c6", "c8", "c9", "c6", "c8"):
        state = with_economy(ed, state, e.build, "bob", cell)
    assert state.economy.ordinary == 0
    with pytest.raises(RuleError, match="ORDINARY_STOCK_REQUIRED"):
        e.sell_building(ed, state.economy, "alice", "c1")
    out = command(ed, state, "alice", "liquidate_group", {"cell_id": "c1"}).state
    assert out.economy.final == 2 and out.economy.ordinary == 0
    assert out.economy.account("alice").cash == state.economy.account("alice").cash + 25000
    assert reconcile(ed, out.economy, ())


def test_final_last_unit_auction():
    ed = replace(zaporizhzhia(), final_stock=1)
    state = active(ed)
    for seat, cells in (("alice", ("c1", "c3")), ("bob", ("c6", "c8", "c9"))):
        for cell in cells:
            state = buy(state, ed, seat, cell)
        for cell in cells * 4:
            state = with_economy(ed, state, e.build, seat, cell)
    state = command(ed, state, "alice", "build", {"cell_id": "c1"}).state
    assert state.auction.kind == "final"
    state = command(
        ed, state, "bob", "auction_bid", {"amount": 6000, "cell_id": "c8"}, now=2000
    ).state
    out = expire(ed, state).state
    assert out.economy.final == 0 and out.economy.ordinary == state.economy.ordinary + 4
    assert out.economy.asset("c8").level == 5
    assert reconcile(ed, out.economy, ())


def test_two_seat_cascade_has_no_solvent_winner():
    ed = zaporizhzhia()
    state = buy(active(ed, seats=("alice", "bob")), ed, "alice", "c5")
    state = with_economy(ed, state, e.mortgage, "alice", "c5")
    state = cash(cash(state, "alice", 0, ed), "bob", 0, ed)
    state = debt_state(ed, state, creditor="bob")
    state = bankrupt(ed, state).state
    assert state.phase == "debt_resolution" and state.active == ("bob",)
    state = bankrupt(ed, state, "bob").state
    assert state.phase == "completed" and state.winner is None
    assert not state.active and not state.estate_queue
    assert reconcile(ed, state.economy, ())


def test_last_unit_without_competitor_is_direct_build():
    ed = replace(zaporizhzhia(), ordinary_stock=4)
    state = buy(buy(active(ed), ed, "alice", "c1"), ed, "alice", "c3")
    for cell in ("c1", "c3", "c1"):
        state = with_economy(ed, state, e.build, "alice", cell)
    out = command(ed, state, "alice", "build", {"cell_id": "c3"}).state
    assert out.auction is None and out.economy.ordinary == 0
    assert out.phase == "await_roll"


def test_bankruptcy_offturn_bank_queue_keeps_earned_double():
    ed = zaporizhzhia()
    state = buy(active(ed), ed, "bob", "c5")
    state = replace(cash(state, "bob", 0, ed), last_roll=(1, 1), doubles=1, extra_roll=True)
    state = debt_state(ed, state, debtor="bob", amount=100000)
    state = bankrupt(ed, state, "bob").state
    assert state.auction.cell == "c5"
    out = expire(ed, state).state
    assert out.current == "alice" and out.phase == "await_roll" and out.doubles == 1


def test_asset_ranking_ties_and_unsettled_boundary():
    ed = zaporizhzhia()
    state = replace(active(ed), phase="end_turn", last_roll=(1, 2))
    state = cash(state, "cara", 100000, ed)
    assert g.asset_ranking(ed, state) == (
        ("alice", 1, 150000),
        ("bob", 1, 150000),
        ("cara", 3, 100000),
    )
    with pytest.raises(RuleError, match="UNSETTLED_RESULT"):
        g.asset_ranking(ed, debt_state(ed, state, amount=200000))


def test_retired_offers_are_removed_and_others_preserved():
    from test_oligarch_market import propose

    ed = zaporizhzhia()
    state = active(ed)
    state = propose(ed, state, sender="alice", recipient="bob").state
    state = propose(ed, state, sender="bob", recipient="cara").state
    state = debt_state(ed, cash(state, "alice", 0, ed))
    out = bankrupt(ed, state).state
    assert tuple((offer.sender, offer.recipient) for offer in out.offers) == (("bob", "cara"),)
    assert not g.private_trade_offers(ed, out, "alice")
    assert not g.legal_actions(ed, out, "alice")


def test_building_auction_preserves_purchase_choice_and_double():
    ed = replace(zaporizhzhia(), ordinary_stock=4)
    state = active(ed)
    for seat, cells in (("alice", ("c1", "c3")), ("bob", ("c6", "c8", "c9"))):
        for cell in cells:
            state = buy(state, ed, seat, cell)
    for cell in ("c1", "c3", "c1"):
        state = with_economy(ed, state, e.build, "alice", cell)
    state = position_at(state, "alice", 5)
    state = replace(state, phase="purchase_choice", last_roll=(2, 2), doubles=1, extra_roll=True)
    state = command(ed, state, "alice", "build", {"cell_id": "c3"}).state
    assert state.auction.resume_phase == "purchase_choice"
    out = expire(ed, state).state
    assert out.phase == "purchase_choice" and out.extra_roll and out.doubles == 1
    out = command(ed, out, "alice", "buy").state
    assert out.phase == "await_roll" and out.doubles == 1
