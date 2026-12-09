"""Pure handoff invariants across both pause modes and timer budgets."""

from dataclasses import replace

import pytest
from oligarch_fixtures import country, zaporizhzhia
from sameplace.games.oligarch.domain import clocks, economy, game
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch.domain.money import RuleError
from sameplace.games.oligarch_activity import handoff

from test_oligarch_bankruptcy import debt_state, hold
from test_oligarch_clocks import WALL, attach, cmd
from test_oligarch_market import propose
from test_oligarch_turns import POLICY, SEATS, active, buy, cash, throw


@pytest.mark.parametrize("factory", [zaporizhzhia, country])
@pytest.mark.parametrize("technical", [False, True])
@pytest.mark.parametrize("express", [None, 1_800_000])
def test_checkpoint_handoff_preserves_everything_except_seat_offers(factory, technical, express):
    ed = factory()
    position = buy(active(ed), ed, "bob", "c5")
    # Include all three trade directions and a completed transaction in the ledger.
    position = propose(ed, position, "alice", "bob").state
    position = propose(ed, position, "bob", "cara").state
    position = propose(ed, position, "cara", "alice").state
    timed = clocks.attach(ed, position, now_ms=WALL, express_ms=express)
    if not technical:
        timed = clocks.pause(ed, timed, now_ms=WALL + 1234)
    remaining = None if express is None else express - timed.elapsed_ms
    output = handoff.prepare_checkpoint(
        ed, timed, "bob", now_ms=WALL + 86_400_000, remaining_ms=remaining
    )
    expected = replace(timed, game=replace(position, offers=(position.offers[2],)))
    assert output == expected
    assert reconcile(ed, output.game.economy, ())
    assert len(timed.game.offers) == 3
    if technical:
        output = clocks.pause(ed, output, now_ms=WALL + 86_400_000, continuity_proven=False)
    output = clocks.resume(ed, output, now_ms=WALL + 86_400_000)
    assert clocks.remaining_ms(output, WALL + 86_400_000) == remaining


@pytest.mark.parametrize("technical", [False, True])
def test_held_release_card_and_mortgage_stay_with_active_seat(technical):
    ed = zaporizhzhia()
    position = hold(buy(active(ed), ed, "bob", "c5"), "bob", "f16")
    position = replace(position, economy=economy.mortgage(ed, position.economy, "bob", "c5").state)
    timed = attach(ed, position)
    if not technical:
        timed = clocks.pause(ed, timed, now_ms=WALL + 1000)
    assert (
        handoff.prepare_checkpoint(ed, timed, "bob", now_ms=WALL + 2000, remaining_ms=None) == timed
    )


@pytest.mark.parametrize("budget", [None, 1_799_999, True, 0, -1])
def test_bad_host_budget_rejected(budget):
    ed = zaporizhzhia()
    timed = attach(ed, express=1_800_000)
    with pytest.raises(RuleError):
        handoff.prepare_checkpoint(ed, timed, "bob", now_ms=WALL + 1000, remaining_ms=budget)


@pytest.mark.parametrize(
    "reason",
    [
        "initial_order",
        "purchase",
        "auction",
        "debt",
        "counter",
        "retired",
        "unknown",
        "due",
        "backwards",
    ],
)
def test_unsafe_checkpoint_fails_closed(reason):
    ed = zaporizhzhia()
    seat = "bob"
    timed = attach(ed)
    now = WALL + 2000
    if reason == "initial_order":
        timed = clocks.create(ed, SEATS, POLICY, "setup", now_ms=WALL)
    elif reason == "purchase":
        timed = attach(ed, throw(ed, active(ed), (1, 2)).state)
    elif reason == "auction":
        timed = cmd(ed, timed, "alice", "roll", 1000, roll=(1, 2)).state
        timed = cmd(ed, timed, "alice", "decline_purchase", 1500).state
    elif reason == "debt":
        timed = attach(ed, debt_state(ed, cash(active(ed), "bob", 0, ed), debtor="bob"))
    elif reason == "counter":
        timed = cmd(ed, timed, "bob", "counter_start").state
    elif reason == "retired":
        debt = debt_state(ed, cash(active(ed), "bob", 0, ed), debtor="bob", creditor="cara")
        timed = attach(
            ed, game.apply(ed, debt, "bob", "declare_bankruptcy", {}, seed="test", now_ms=0).state
        )
    elif reason == "unknown":
        seat = "unknown"
    elif reason == "due":
        timed = clocks.pause(ed, attach(ed, express=1000), now_ms=WALL + 1000)
    elif reason == "backwards":
        now = WALL - 1
    budget = clocks.remaining_ms(replace(timed, paused=False), timed.anchor_ms)
    with pytest.raises(RuleError):
        handoff.prepare_checkpoint(ed, timed, seat, now_ms=now, remaining_ms=budget)
