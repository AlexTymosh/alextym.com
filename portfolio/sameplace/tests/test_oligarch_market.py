"""Property auctions and bilateral offers, independent of the ActivityHost."""

from dataclasses import asdict, replace
import json

import pytest
from oligarch_fixtures import country, zaporizhzhia
from test_oligarch_turns import SEATS, active, buy, cash, position_at, top, throw

from sameplace.games.oligarch.domain import economy as e
from sameplace.games.oligarch.domain import game as g
from sameplace.games.oligarch.domain import market as m
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch.domain.money import RuleError


def command(edition, state, seat, action, payload=None, *, now=1000):
    return g.apply(edition, state, seat, action, payload or {}, seed="market", now_ms=now)


def auction(edition, state=None, *, now=1000):
    if state is None:
        state = throw(edition, active(edition), (1, 2)).state
    return command(edition, state, state.current, "decline_purchase", now=now).state


def bid(edition, state, seat, amount, *, now=2000):
    return command(edition, state, seat, "auction_bid", {"amount": amount}, now=now).state


def expire(edition, state, *, now=None, deadline=None, auction_id=None):
    return g.expire_auction(
        edition,
        state,
        auction_id=state.auction.id if auction_id is None else auction_id,
        deadline_ms=state.auction.deadline_ms if deadline is None else deadline,
        now_ms=state.auction.deadline_ms if now is None else now,
    )


def item(cell, *, mortgaged=False, redeem=False):
    return {"cell": cell, "mortgaged": mortgaged, "redeem": redeem}


def bundle(*, money=0, assets=(), cards=()):
    return {"cash": money, "assets": list(assets), "cards": list(cards)}


def propose(
    edition, state, sender="alice", recipient="bob", *, give=None, receive=None, counter=None
):
    return command(
        edition,
        state,
        sender,
        "trade_propose",
        {
            "recipient": recipient,
            "give": give if give is not None else bundle(money=100),
            "receive": receive if receive is not None else bundle(),
            "counter_id": counter,
        },
    )


def accept(edition, state, recipient="bob", *, offer_id=None):
    return command(
        edition,
        state,
        recipient,
        "trade_accept",
        {
            "offer_id": state.offer_seq if offer_id is None else offer_id,
        },
    )


def with_economy(edition, state, fn, *args):
    change = fn(edition, state.economy, *args)
    assert not change.pages
    return replace(state, economy=change.state)


@pytest.mark.parametrize("factory", [zaporizhzhia, country])
def test_auction_winner_payment_and_released_reservation(factory):
    edition = factory()
    state = auction(edition)
    assert state.auction.deadline_ms == 16000
    original = state.economy
    first = bid(edition, state, "bob", 1000)
    assert first.economy == original
    assert m.available(first, "bob") == 149000
    assert first.auction.deadline_ms == 17000
    second = bid(edition, first, "alice", 1100, now=16000)
    assert m.available(second, "bob") == 150000
    assert m.available(second, "alice") == 148900
    assert second.auction.deadline_ms == 31000
    with pytest.raises(RuleError, match="STALE_DEADLINE"):
        expire(edition, second, now=17000, deadline=17000)
    result = expire(edition, second)
    assert result.state.phase == "end_turn" and result.state.auction is None
    assert result.state.economy.asset("c3").owner == "alice"
    assert result.state.economy.account("alice").cash == 148900
    assert result.state.economy.journal[-1].kind == "auction_purchase"
    assert result.state.economy.journal[-1].bank_delta == 1100
    assert result.events == (g.Event("auction_won", "alice", (1, "c3", 1100)),)
    assert reconcile(edition, result.state.economy, result.pages)
    with pytest.raises(RuleError, match="NO_AUCTION"):
        expire(edition, result.state, now=31000, deadline=31000, auction_id=1)


def test_auction_no_bids_is_unsold_even_with_all_passes():
    edition = zaporizhzhia()
    state = auction(edition)
    for seat in SEATS:
        state = command(edition, state, seat, "auction_pass", now=2000).state
    assert state.auction.deadline_ms == 16000
    assert all(not g.legal_actions(edition, state, seat) for seat in SEATS)
    with pytest.raises(RuleError, match="DEADLINE_NOT_DUE"):
        expire(edition, state, now=15999)
    result = expire(edition, state)
    assert result.state.economy == state.economy
    assert result.state.economy.asset("c3").owner is None
    assert result.events[0].kind == "auction_unsold"
    assert result.state.phase == "end_turn"


@pytest.mark.parametrize(
    "amount,code",
    [
        (True, "INVALID_INTEGER"),
        (0, "INVALID_INTEGER"),
        (101, "INVALID_BID_STEP"),
        (150100, "INSUFFICIENT_CASH"),
        (-1, "INVALID_INTEGER"),
        (100.0, "INVALID_INTEGER"),
    ],
)
def test_invalid_bid_is_atomic(amount, code):
    edition = zaporizhzhia()
    state = auction(edition)
    with pytest.raises(RuleError, match=code):
        bid(edition, state, "bob", amount)
    assert state.auction.leader is None and state.economy.count == 0


def test_bid_deadline_boundary_and_old_timer():
    edition = zaporizhzhia()
    state = auction(edition)
    for invalid_time in (999, 16000, 17000):
        with pytest.raises(RuleError, match="AUCTION_EXPIRED"):
            bid(edition, state, "bob", 100, now=invalid_time)
    with pytest.raises(RuleError, match="STALE_DEADLINE"):
        expire(edition, state, auction_id=2)
    state = bid(edition, state, "bob", 100, now=15999)
    assert state.auction.deadline_ms == 30999
    with pytest.raises(RuleError, match="INVALID_INTEGER"):
        bid(edition, state, "alice", 100, now=16000)
    with pytest.raises(RuleError, match="ILLEGAL_ACTION"):
        command(edition, state, "bob", "auction_pass", now=16000)
    state = command(edition, state, "alice", "auction_pass", now=16000).state
    with pytest.raises(RuleError, match="ILLEGAL_ACTION"):
        bid(edition, state, "alice", 200, now=16001)


def test_auction_jailed_participant_and_double_continuation():
    edition = zaporizhzhia()
    state = position_at(active(edition, position=1), "bob", 10, jailed=True)
    state = throw(edition, state, (1, 1)).state
    state = auction(edition, state)
    assert state.extra_roll
    state = bid(edition, state, "bob", 6000)
    state = expire(edition, state).state
    assert state.phase == "await_roll" and state.current == "alice" and state.doubles == 1
    assert state.player("bob").jailed
    assert state.economy.asset("c3").owner == "bob"


def test_auction_fences_other_spending_and_private_trade():
    edition = zaporizhzhia()
    state = propose(edition, active(edition)).state
    state = auction(edition, throw(edition, state, (1, 2)).state)
    state = bid(edition, state, "bob", 150000)
    assert m.available(state, "bob") == 0
    for action, payload in [
        ("trade_accept", {"offer_id": 1}),
        ("roll", {}),
        ("mortgage", {"cell_id": "c1"}),
        ("buy", {}),
    ]:
        with pytest.raises(RuleError, match="ILLEGAL_ACTION"):
            command(edition, state, "bob", action, payload, now=2001)
    assert state.economy.account("bob").cash == 150000
    result = expire(edition, state)
    assert result.state.economy.account("bob").cash == 0


def test_configurable_auction_duration():
    edition = zaporizhzhia()
    state = replace(active(edition), auction_ms=45000)
    state = auction(edition, throw(edition, state, (1, 2)).state)
    assert state.auction.deadline_ms == 46000
    assert bid(edition, state, "bob", 100, now=2000).auction.deadline_ms == 47000


def test_offer_privacy_and_exact_public_acceptance():
    edition = zaporizhzhia()
    state = buy(active(edition), edition, "alice", "c1")
    state = buy(state, edition, "bob", "c5")
    before = state.economy
    result = propose(
        edition,
        state,
        give=bundle(money=1000, assets=[item("c1")]),
        receive=bundle(money=500, assets=[item("c5")]),
    )
    state = result.state
    assert not result.events and not result.pages and state.economy == before
    assert g.private_trade_offers(edition, state, "alice") == state.offers
    assert g.private_trade_offers(edition, state, "bob") == state.offers
    assert not g.private_trade_offers(edition, state, "cara")
    assert not g.private_trade_offers(edition, state, None)
    with pytest.raises(RuleError):
        accept(edition, state, "cara")
    result = accept(edition, state)
    out = result.state
    assert not out.offers and out.current == "alice" and out.phase == state.phase
    assert out.economy.asset("c1").owner == "bob" and out.economy.asset("c5").owner == "alice"
    assert out.economy.account("alice").cash == before.account("alice").cash - 500
    assert out.economy.account("bob").cash == before.account("bob").cash + 500
    assert out.economy.count == before.count + 1
    assert out.economy.journal[-1].trade.cash_given == 1000
    assert out.economy.journal[-1].trade.cash_received == 500
    assert result.events[0].kind == "trade_completed"
    assert reconcile(edition, out.economy, result.pages)
    with pytest.raises(RuleError):
        accept(edition, out)


@pytest.mark.parametrize("redeem,fee", [(False, 300), (True, 3300)])
def test_mortgaged_asset_fee_and_redeem(redeem, fee):
    edition = zaporizhzhia()
    state = buy(active(edition), edition, "alice", "c1")
    state = with_economy(edition, state, e.mortgage, "alice", "c1")
    state = propose(
        edition,
        state,
        give=bundle(assets=[item("c1", mortgaged=True, redeem=redeem)]),
        receive=bundle(money=2000),
    ).state
    before = state.economy
    out = accept(edition, state).state
    assert out.economy.asset("c1") == e.Asset("c1", "bob", 0, not redeem)
    assert out.economy.account("bob").cash == before.account("bob").cash - 2000 - fee
    assert out.economy.account("alice").cash == before.account("alice").cash + 2000
    row = out.economy.journal[-1]
    assert row.bank_delta == fee and row.trade.fee_recipient == fee and row.trade.fee_sender == 0
    assert reconcile(edition, out.economy, ())


def test_fees_for_both_parties_are_atomic():
    edition = zaporizhzhia()
    state = buy(buy(active(edition), edition, "alice", "c1"), edition, "bob", "c5")
    state = with_economy(edition, state, e.mortgage, "alice", "c1")
    state = with_economy(edition, state, e.mortgage, "bob", "c5")
    state = propose(
        edition,
        state,
        give=bundle(assets=[item("c1", mortgaged=True)]),
        receive=bundle(assets=[item("c5", mortgaged=True)]),
    ).state
    out = accept(edition, state).state
    assert out.economy.journal[-1].bank_delta == 1300
    assert out.economy.journal[-1].trade.fee_sender == 1000
    assert out.economy.journal[-1].trade.fee_recipient == 300
    assert reconcile(edition, out.economy, ())


@pytest.mark.parametrize("failure", ["ownership", "mortgage", "cash", "building", "fee"])
def test_stale_offer_revalidated(failure):
    edition = zaporizhzhia()
    state = buy(active(edition), edition, "alice", "c1")
    if failure == "fee":
        state = with_economy(edition, state, e.mortgage, "alice", "c1")
    state = propose(
        edition,
        state,
        give=bundle(assets=[item("c1", mortgaged=failure == "fee")]),
        receive=bundle(money=1000),
    ).state
    if failure == "ownership":
        state = propose(
            edition,
            state,
            recipient="cara",
            give=bundle(assets=[item("c1")]),
            receive=bundle(money=1),
        ).state
        state = accept(edition, state, "cara").state
    elif failure == "mortgage":
        state = with_economy(edition, state, e.mortgage, "alice", "c1")
    elif failure in {"cash", "fee"}:
        state = cash(state, "bob", 0 if failure == "cash" else 1000, edition)
    else:
        state = buy(state, edition, "alice", "c3")
        state = with_economy(edition, state, e.build, "alice", "c3")
    before = state
    with pytest.raises(RuleError):
        accept(edition, state, offer_id=1)
    assert state == before and state.offers[0].id == 1


def test_card_exchange_conservation():
    edition = zaporizhzhia()
    state = top(active(edition, position=4), "fortune", "f16")
    state = throw(edition, state, (1, 2)).state
    assert state.player("alice").held == ("f16",)
    state = propose(edition, state, give=bundle(cards=["f16"]), receive=bundle(money=123)).state
    out = accept(edition, state).state
    assert not out.player("alice").held and out.player("bob").held == ("f16",)
    assert out.piles == state.piles
    assert out.economy.journal[-1].trade.cards_given == ("f16",)
    assert reconcile(edition, out.economy, ())


def test_counter_cancel_and_decline():
    edition = zaporizhzhia()
    state = propose(edition, active(edition)).state
    state = propose(
        edition, state, "bob", "alice", counter=1, give=bundle(money=10), receive=bundle(money=5)
    ).state
    assert len(state.offers) == 1 and state.offers[0].id == 2
    with pytest.raises(RuleError):
        accept(edition, state, "bob", offer_id=1)
    state = command(edition, state, "alice", "trade_decline", {"offer_id": 2}).state
    assert not state.offers and state.economy.count == 0
    state = propose(edition, state).state
    state = propose(edition, state, give=bundle(money=2)).state
    assert len(state.offers) == 1 and state.offers[0].id == 4
    state = command(edition, state, "alice", "trade_cancel", {"offer_id": 4}).state
    assert not state.offers


def test_offer_expiration_by_turn_not_wall_clock():
    edition = zaporizhzhia()
    state = propose(edition, active(edition)).state
    assert state.offers[0].expires_turn == 4
    for turn in range(1, 4):
        state = replace(state, phase="end_turn", last_roll=(1, 2))
        state = command(edition, state, state.current, "end_turn", now=999999).state
        assert bool(state.offers) == (turn < 3)
    assert state.turn == 4


def test_debt_trade_only_raises_cash_and_resumes_payment():
    edition = zaporizhzhia()
    state = buy(buy(active(edition), edition, "alice", "c1"), edition, "bob", "c3")
    state = cash(state, "alice", 0, edition)
    state = throw(edition, state, (1, 2)).state
    assert state.phase == "debt_resolution"
    with pytest.raises(RuleError):
        propose(edition, state, "bob", "cara")
    with pytest.raises(RuleError, match="DEBT_TRADE_MUST_RAISE_CASH"):
        propose(edition, state, give=bundle(assets=[item("c1")]), receive=bundle())
    state = propose(
        edition, state, "bob", "alice", give=bundle(money=500), receive=bundle(assets=[item("c1")])
    ).state
    out = accept(edition, state, "alice").state
    assert out.phase == "debt_resolution" and out.obligations == state.obligations
    assert out.economy.account("alice").cash == 500
    out = command(edition, out, "alice", "debt_pay").state
    assert out.phase == "end_turn" and out.economy.account("alice").cash == 100
    assert reconcile(edition, out.economy, ())


@pytest.mark.parametrize(
    "bad",
    [
        bundle(money=True),
        bundle(money=-1),
        bundle(cards=["f01"]),
        bundle(cards=["f16", "f16"]),
        bundle(assets=[item("c0")]),
        bundle(assets=[item("c1"), item("c1")]),
        bundle(assets=[item("c1", redeem=True)]),
        {"cash": 1, "assets": [], "cards": [], "actor": "bob"},
    ],
)
def test_malformed_or_invalid_trade(bad):
    edition = zaporizhzhia()
    state = buy(active(edition), edition, "alice", "c1")
    with pytest.raises(RuleError):
        propose(edition, state, give=bad, receive=bundle())
    assert not state.offers and state.offer_seq == 0


def test_bounded_pairs_and_repeated_exchange_archive():
    edition = zaporizhzhia()
    seats = tuple(f"p{i}" for i in range(6))
    state = active(edition, seats=seats, seat=seats[0])
    for sender in seats:
        for receiver in seats:
            if sender != receiver:
                state = propose(edition, state, sender, receiver).state
    assert len(state.offers) == 30
    assert len(g.private_trade_offers(edition, state, seats[0])) == 10
    # Repeat 1,050 settled offers without losing journal entries. This is not a complete match.
    pages = []
    for index in range(1050):
        a, b = (seats[0], seats[1]) if index % 2 == 0 else (seats[1], seats[0])
        state = propose(edition, state, a, b).state
        result = accept(edition, state, b)
        state = result.state
        pages.extend(result.pages)
    assert state.economy.count == 1050
    assert state.economy.archived == 1024 and len(state.economy.journal) == 26
    assert reconcile(edition, state.economy, pages)
    assert all(a.cash == 150000 for a in state.economy.accounts)
    assert len(json.dumps(asdict(state), separators=(",", ":")).encode()) < 256 * 1024
    first = pages[0]
    row = first.rows[0]
    tampered = replace(
        first, rows=(replace(row, trade=replace(row.trade, fee_sender=1)),) + first.rows[1:]
    )
    with pytest.raises(RuleError, match="INVALID_TRADE_ENTRY"):
        reconcile(edition, state.economy, [tampered] + pages[1:])
