"""Deterministic scenario vectors for OLI01's pure turn state machine."""

from dataclasses import replace

import pytest
from oligarch_fixtures import country, zaporizhzhia

from sameplace.games.oligarch.domain import economy as e
from sameplace.games.oligarch.domain import game as g
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch.domain.money import RuleError
from sameplace.games.oligarch.domain.randomness import dice

SEATS = ("alice", "bob", "cara")
POLICY = e.Policy(100, True, True)


def seed_for(state, values):
    # Test searches deterministic seed; production never lets players choose entropy.
    return next(str(i) for i in range(10000) if dice(str(i), state.random_index) == values)


def active(edition, seats=SEATS, seat="alice", position=0, **fields):
    state = g.create(edition, seats, POLICY, "test")
    state = replace(state, phase="await_roll", current=seat, candidates=(), turn=1, **fields)
    return position_at(state, seat, position)


def position_at(state, seat, position, **fields):
    return replace(
        state,
        players=tuple(
            replace(p, position=position, **fields) if p.seat == seat else p for p in state.players
        ),
    )


def top(state, deck, card):
    return replace(
        state,
        piles=tuple(
            replace(p, cards=(card,) + tuple(c for c in p.cards if c != card))
            if p.id == deck
            else p
            for p in state.piles
        ),
    )


def cash(state, seat, amount, edition):
    old = state.economy.account(seat).cash
    if amount == old:
        return state
    change = e.bank_payment(edition, state.economy, seat, abs(old - amount), credit=amount > old)
    assert not change.pages
    return replace(state, economy=change.state)


def buy(state, edition, seat, cell):
    return replace(state, economy=e.buy(edition, state.economy, seat, cell).state)


def action(edition, state, seat, name, payload=None, values=None):
    return g.apply(
        edition,
        state,
        seat,
        name,
        {} if payload is None else payload,
        seed="test" if values is None else seed_for(state, values),
        now_ms=0,
    )


def throw(edition, state, values, seat="alice", name="roll"):
    return action(edition, state, seat, name, values=values)


@pytest.mark.parametrize("factory", [zaporizhzhia, country])
@pytest.mark.parametrize("count", range(2, 7))
def test_initial_order(factory, count):
    edition = factory()
    seats = tuple(f"p{i}" for i in range(count))
    state = g.create(edition, seats, POLICY, "setup")
    assert state == g.create(edition, seats, POLICY, "setup")
    for seat in reversed(seats):
        state = action(
            edition, state, seat, "order_roll", values=(6, 6) if seat == seats[-1] else (1, 1)
        ).state
    assert state.current == seats[-1] and state.phase == "await_roll"
    assert state.order == seats and state.turn == 1


def test_order_tie_only_top_players_reroll():
    edition = zaporizhzhia()
    state = g.create(edition, SEATS, POLICY, "test")
    for seat, roll in zip(SEATS, [(6, 5), (1, 2), (5, 6)], strict=True):
        state = throw(edition, state, roll, seat, "order_roll").state
    assert state.candidates == ("alice", "cara") and not state.order_rolls
    assert g.legal_actions(edition, state, "bob") == ()
    state = throw(edition, state, (2, 2), "alice", "order_roll").state
    assert g.legal_actions(edition, state, "alice") == ()
    state = throw(edition, state, (2, 3), "cara", "order_roll").state
    assert state.current == "cara" and state.turn == 1


@pytest.mark.parametrize("factory", [zaporizhzhia, country])
def test_cross_start_once(factory):
    edition = factory()
    state = active(edition, position=len(edition.cells) - 3)
    result = throw(edition, state, (1, 2))
    assert result.state.player("alice").position == 0
    assert result.state.economy.account("alice").cash == 170000
    assert result.state.phase == "end_turn"
    assert [event.args for event in result.events if event.kind == "salary"] == [(20000, 1)]
    assert reconcile(edition, result.state.economy, result.pages)


def test_double_purchase_continues_same_turn():
    edition = zaporizhzhia()
    state = active(edition, position=1)
    state = throw(edition, state, (1, 1)).state
    assert state.phase == "purchase_choice" and state.doubles == 1
    assert g.legal_actions(edition, state, "bob") == ("trade_propose",)
    state = action(edition, state, "alice", "buy").state
    assert state.economy.asset("c3").owner == "alice"
    assert state.economy.account("alice").cash == 144000
    assert state.phase == "await_roll" and state.turn == 1


def test_third_double_jails_without_moving_or_salary():
    edition = zaporizhzhia()
    state = active(edition, position=38, doubles=2, last_roll=(2, 2))
    result = throw(edition, state, (2, 2))
    assert result.state.player("alice") == g.Player("alice", 10, True)
    assert result.state.economy == state.economy
    assert result.state.phase == "end_turn"
    assert not any(event.kind in {"moved", "salary"} for event in result.events)


@pytest.mark.parametrize("position,roll,jailed", [(7, (1, 2), False), (27, (1, 2), True)])
def test_jail_visit_vs_go_to_jail(position, roll, jailed):
    edition = zaporizhzhia()
    state = throw(edition, active(edition, position=position), roll).state
    assert state.player("alice").position == 10
    assert state.player("alice").jailed is jailed
    assert state.phase == "end_turn"


def test_unaffordable_purchase_must_request_auction():
    edition = zaporizhzhia()
    state = cash(active(edition, position=0), "alice", 0, edition)
    state = throw(edition, state, (1, 2)).state
    assert g.legal_actions(edition, state, "alice") == ("decline_purchase", "trade_propose")
    with pytest.raises(RuleError, match="ILLEGAL_ACTION"):
        action(edition, state, "alice", "buy")
    result = action(edition, state, "alice", "decline_purchase")
    assert result.state.phase == "auction" and result.state.economy == state.economy
    assert result.events == (g.Event("auction_requested", "alice", ("c3", 1, 15000)),)
    assert g.legal_actions(edition, result.state, "alice") == ("auction_pass",)
    assert g.legal_actions(edition, result.state, "bob") == ("auction_bid", "auction_pass")


@pytest.mark.parametrize(
    "mortgaged,owner,expected", [(False, "bob", 400), (True, "bob", 0), (False, "alice", 0)]
)
def test_automatic_rent(mortgaged, owner, expected):
    edition = zaporizhzhia()
    state = buy(active(edition), edition, owner, "c3")
    if mortgaged:
        state = replace(state, economy=e.mortgage(edition, state.economy, owner, "c3").state)
    result = throw(edition, state, (1, 2))
    assert result.state.phase == "end_turn"
    assert (
        result.state.economy.account("alice").cash == state.economy.account("alice").cash - expected
    )
    assert result.state.economy.account("bob").cash == state.economy.account("bob").cash + expected


def test_debt_blocks_turn_and_resumes_after_explicit_payment():
    edition = zaporizhzhia()
    state = buy(active(edition), edition, "bob", "c3")
    state = buy(state, edition, "alice", "c1")
    state = cash(state, "alice", 100, edition)
    result = throw(edition, state, (1, 2))
    debt = result.state
    assert debt.phase == "debt_resolution"
    assert debt.obligations == (g.Obligation("alice", "bob", 400, "rent"),)
    assert debt.economy.account("alice").cash == 100
    assert "debt_pay" not in g.legal_actions(edition, debt, "alice")
    assert g.legal_actions(edition, debt, "bob") == ("trade_propose",)
    debt = action(edition, debt, "alice", "mortgage", {"cell_id": "c1"}).state
    result = action(edition, debt, "alice", "debt_pay")
    assert result.state.economy.account("alice").cash == 2700
    assert result.state.economy.account("bob").cash == 144400
    assert not result.state.obligations and result.state.phase == "end_turn"
    with pytest.raises(RuleError, match="ILLEGAL_ACTION"):
        action(edition, result.state, "alice", "debt_pay")
    assert reconcile(edition, result.state.economy, result.pages)


def jailed(edition, attempts=0):
    return replace(
        position_at(active(edition), "alice", 10, jailed=True, attempts=attempts),
        phase="await_jail_choice",
    )


def test_jail_release_by_double_no_bonus():
    edition = zaporizhzhia()
    state = buy(jailed(edition), edition, "alice", "c14")
    result = throw(edition, state, (2, 2), name="jail_roll")
    assert result.state.phase == "end_turn" and result.state.doubles == 0
    assert result.state.player("alice") == g.Player("alice", 14)


@pytest.mark.parametrize("attempts", [0, 1])
def test_jail_failed_attempt(attempts):
    edition = zaporizhzhia()
    result = throw(edition, jailed(edition, attempts), (1, 2), name="jail_roll")
    assert result.state.player("alice") == g.Player("alice", 10, True, attempts + 1)
    assert result.state.phase == "end_turn"
    assert result.state.economy.account("alice").cash == 150000


def test_jail_third_failure_uses_already_rolled_dice_after_debt():
    edition = zaporizhzhia()
    state = buy(jailed(edition, 2), edition, "alice", "c13")
    state = cash(state, "alice", 100, edition)
    state = throw(edition, state, (1, 2), name="jail_roll").state
    assert state.phase == "debt_resolution" and state.continuation == "jail_move"
    assert state.player("alice").attempts == 3
    random_index = state.random_index
    state = action(edition, state, "alice", "mortgage", {"cell_id": "c13"}).state
    result = action(edition, state, "alice", "debt_pay")
    assert result.state.player("alice") == g.Player("alice", 13)
    assert result.state.economy.account("alice").cash == 2100
    assert result.state.random_index == random_index and result.state.phase == "end_turn"


def test_voluntary_jail_payment_before_roll():
    edition = zaporizhzhia()
    result = action(edition, jailed(edition), "alice", "jail_pay")
    assert result.state.phase == "await_roll" and not result.state.player("alice").jailed
    assert result.state.economy.account("alice").cash == 145000


def draw(edition, card, *, deck="fortune", position=4, roll=(1, 2), state=None):
    state = active(edition, position=position) if state is None else state
    return throw(edition, top(state, deck, card), roll)


@pytest.mark.parametrize(
    "card,delta", [("f01", 15000), ("f10", 5000), ("f11", 10000), ("f12", -1500)]
)
def test_card_credit_debit(card, delta):
    edition = zaporizhzhia()
    result = draw(edition, card)
    assert result.state.economy.account("alice").cash == 150000 + delta
    assert result.state.piles[0].cards[-1] == card
    assert result.state.phase == "end_turn"


def test_release_card_conserved_and_returned_to_its_pile():
    edition = zaporizhzhia()
    result = draw(edition, "f16")
    state = result.state
    assert state.player("alice").held == ("f16",)
    assert "f16" not in state.piles[0].cards
    state = replace(position_at(state, "alice", 10, jailed=True), phase="await_jail_choice")
    result = action(edition, state, "alice", "jail_card", {"card_id": "f16"})
    assert not result.state.player("alice").held and result.state.piles[0].cards[-1] == "f16"
    assert result.state.phase == "await_roll"
    assert result.state.economy == state.economy


def test_card_move_to_start_and_jail():
    edition = zaporizhzhia()
    start = draw(edition, "f07")
    assert start.state.player("alice").position == 0
    assert start.state.economy.account("alice").cash == 170000
    jail = draw(edition, "f15")
    assert jail.state.player("alice").jailed and jail.state.economy.account("alice").cash == 150000


def test_backward_card_chain_resolves_next_deck_without_salary():
    edition = zaporizhzhia()
    state = top(active(edition, position=33), "city", "b02")
    result = draw(edition, "f08", state=state)
    assert result.state.player("alice").position == 33
    assert result.state.economy.account("alice").cash == 152000
    assert [e.args[1] for e in result.events if e.kind == "card_drawn"] == ["f08", "b02"]
    assert not any(e.kind == "salary" for e in result.events)


def test_card_transport_rent_multiplier():
    edition = zaporizhzhia()
    state = buy(active(edition, position=4), edition, "bob", "c15")
    result = draw(edition, "f04", state=state)
    assert result.state.player("alice").position == 15
    assert result.state.economy.account("alice").cash == 145000
    assert result.state.economy.account("bob").cash == 135000


def test_card_utility_separate_roll_does_not_change_movement_dice():
    edition = zaporizhzhia()
    state = buy(active(edition, position=4), edition, "bob", "c12")
    result = draw(edition, "f06", state=state)
    utility = next(e for e in result.events if e.kind == "utility_roll")
    assert result.state.player("alice").position == 12
    assert result.state.last_roll == (1, 2)
    assert result.state.random_index == 2
    assert result.state.economy.account("alice").cash == 150000 - sum(utility.args) * 1000
    assert result.state.phase == "end_turn"


def test_card_personalization_is_deterministic_and_not_payee():
    edition = zaporizhzhia()
    state = top(active(edition, position=37), "city", "b01")
    result = throw(edition, state, (2, 3))
    assert result == throw(edition, state, (2, 3))
    assert next(e for e in result.events if e.kind == "card_drawn").args[2] in {"bob", "cara"}
    assert result.state.economy.account("alice").cash == 165000
    assert result.state.economy.account("bob").cash == 150000
    assert result.state.economy.account("cara").cash == 150000


def test_card_pay_each_and_collect_each_debt_queue():
    edition = zaporizhzhia()
    result = draw(edition, "f14")
    assert [a.cash for a in result.state.economy.accounts] == [140000, 155000, 155000]
    state = cash(active(edition, position=37), "cara", 0, edition)
    state = buy(state, edition, "bob", "c3")
    # Give Cara a property to mortgage before draining her cash.
    state = replace(
        state, economy=e.bank_payment(edition, state.economy, "cara", 6000, credit=True).state
    )
    state = buy(state, edition, "cara", "c1")
    result = draw(edition, "b03", deck="city", state=state, roll=(2, 3))
    state = result.state
    assert state.phase == "debt_resolution" and state.obligations == (
        g.Obligation("cara", "alice", 1000, "card"),
    )
    assert state.economy.account("alice").cash == 171000
    state = action(edition, state, "cara", "mortgage", {"cell_id": "c1"}).state
    state = action(edition, state, "cara", "debt_pay").state
    assert state.economy.account("alice").cash == 172000
    assert state.phase == "end_turn" and state.current == "alice"


def test_card_building_fee_level_five_and_houses():
    edition = zaporizhzhia()
    state = buy(buy(active(edition, position=4), edition, "alice", "c1"), edition, "alice", "c3")
    for _ in range(4):
        for cell in ("c1", "c3"):
            state = replace(state, economy=e.build(edition, state.economy, "alice", cell).state)
    state = replace(state, economy=e.build(edition, state.economy, "alice", "c1").state)
    before = state.economy.account("alice").cash
    result = draw(edition, "f13", state=state)
    assert result.state.economy.account("alice").cash == before - 20000


def test_payload_and_actor_cannot_supply_dice_or_skip_debt():
    edition = zaporizhzhia()
    state = active(edition)
    with pytest.raises(RuleError, match="INVALID_PAYLOAD"):
        action(edition, state, "alice", "roll", {"dice": [6, 6]})
    with pytest.raises(RuleError, match="ILLEGAL_ACTION"):
        action(edition, state, "bob", "roll")
    with pytest.raises(RuleError, match="ILLEGAL_ACTION"):
        action(edition, state, "alice", "end_turn")
    assert state == active(edition)


def test_duplicate_card_rejected():
    edition = zaporizhzhia()
    state = active(edition)
    pile = state.piles[0]
    forged = replace(
        state, piles=(replace(pile, cards=pile.cards + (pile.cards[0],)), state.piles[1])
    )
    with pytest.raises(RuleError, match="CARD_CONSERVATION"):
        g.validate_state(edition, forged)


@pytest.mark.parametrize("card,target", [("f02", 39), ("f03", 16), ("f09", 20)])
def test_forward_card_target(card, target):
    edition = zaporizhzhia()
    result = draw(edition, card)
    assert result.state.player("alice").position == target
    assert result.state.economy.account("alice").cash == 150000
    assert result.state.phase == ("end_turn" if target == 20 else "purchase_choice")


@pytest.mark.parametrize("owner,mortgaged", [(None, False), ("alice", False), ("bob", True)])
def test_utility_card_no_roll_without_payable_rent(owner, mortgaged):
    edition = zaporizhzhia()
    state = active(edition, position=4)
    if owner:
        state = buy(state, edition, owner, "c12")
    if mortgaged:
        state = replace(state, economy=e.mortgage(edition, state.economy, owner, "c12").state)
    result = draw(edition, "f06", state=state)
    assert result.state.random_index == 1
    assert not any(event.kind == "utility_roll" for event in result.events)
    assert result.state.economy == state.economy


def test_double_rent_debt_resumes_extra_roll_once():
    edition = zaporizhzhia()
    state = buy(active(edition, position=1), edition, "bob", "c3")
    state = buy(state, edition, "alice", "c1")
    state = cash(state, "alice", 0, edition)
    state = throw(edition, state, (1, 1)).state
    assert state.extra_roll and state.doubles == 1
    state = action(edition, state, "alice", "mortgage", {"cell_id": "c1"}).state
    state = action(edition, state, "alice", "debt_pay").state
    assert state.phase == "await_roll" and state.doubles == 1 and not state.extra_roll
    assert state.economy.account("alice").cash == 2600


def test_backward_crossing_never_collects_salary():
    from sameplace.games.oligarch.domain.edition import Card

    edition = zaporizhzhia()
    city = edition.decks[1]
    city = replace(city, cards=(Card("b01", "relative", distance=-3),) + city.cards[1:])
    edition = replace(edition, decks=(edition.decks[0], city))
    state = top(active(edition, position=39), "city", "b01")
    result = throw(edition, state, (1, 2))
    assert result.state.player("alice").position == 39
    assert result.state.economy.account("alice").cash == 170000
    assert sum(ev.kind == "salary" for ev in result.events) == 1


def test_cyclic_custom_deck_fails_atomically():
    from sameplace.games.oligarch.domain.edition import Card

    edition = zaporizhzhia()
    deck = replace(
        edition.decks[0],
        cards=(Card("loop_one", "move", target="c7"), Card("loop_two", "move", target="c7")),
    )
    edition = replace(edition, decks=(deck, edition.decks[1]))
    state = active(edition, position=4)
    with pytest.raises(RuleError, match="CARD_CHAIN_LIMIT"):
        throw(edition, state, (1, 2))
    assert state.player("alice").position == 4 and state.economy.count == 0


@pytest.mark.parametrize("factory", [zaporizhzhia, country])
@pytest.mark.parametrize("count", [2, 4, 6])
def test_long_sequence_with_owned_board(factory, count):
    """Exercise turns, decks, jail and archive; deliberately NOT a balance simulation."""
    edition = factory()
    seats = tuple(f"p{i}" for i in range(count))
    state = g.create(edition, seats, POLICY, "long")
    pages = []
    for seat in seats:
        change = e.bank_payment(edition, state.economy, seat, 2_000_000, credit=True)
        pages.extend(change.pages)
        state = replace(state, economy=change.state)
    for i, asset in enumerate(state.economy.assets):
        change = e.buy(edition, state.economy, seats[i % count], asset.cell)
        pages.extend(change.pages)
        state = replace(state, economy=change.state)
    for index in range(300):
        if state.phase == "initial_order":
            seat = next(s for s in state.candidates if s not in dict(state.order_rolls))
            name = "order_roll"
        else:
            seat = state.current
            name = {"await_roll": "roll", "await_jail_choice": "jail_roll", "end_turn": "end_turn"}[
                state.phase
            ]
        transition = g.apply(edition, state, seat, name, {}, seed=f"long-{index}", now_ms=index)
        pages.extend(transition.pages)
        state = transition.state
    assert state.turn > 80
    assert state.economy.archived > 0
    assert reconcile(edition, state.economy, pages)
