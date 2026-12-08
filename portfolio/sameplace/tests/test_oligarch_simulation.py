"""Small CI smoke sample; large simulations run through the explicit CLI."""

from dataclasses import replace

import pytest
from oligarch_fixtures import zaporizhzhia
from oligarch_simulation import simulate

from sameplace.games.oligarch.domain.edition import Card, validate
from sameplace.games.oligarch.domain.money import RuleError


def test_cross_deck_cycle_is_rejected():
    edition = zaporizhzhia()
    fortune, city = edition.decks
    # Fortune c36 can move back to city c33. Add the opposite edge.
    city = replace(city, cards=(Card("b01", "move", target="c7"), *city.cards[1:]))
    with pytest.raises(RuleError, match="CARD_CHAIN_CYCLE"):
        validate(replace(edition, decks=(fortune, city)))


def test_relative_self_cycle_is_rejected():
    edition = zaporizhzhia()
    fortune, city = edition.decks
    # c7 + 15 = c22, also a fortune cell.
    fortune = replace(fortune, cards=(Card("f01", "relative", distance=15), *fortune.cards[1:]))
    with pytest.raises(RuleError, match="CARD_CHAIN_CYCLE"):
        validate(replace(edition, decks=(fortune, city)))


@pytest.mark.parametrize("seed", [10, 13, 16, 19])
def test_short_express_simulation(seed):
    row = simulate(seed, max_commands=200, express_ms=120_000)
    assert row["outcome"] == "completed", row
    assert row["error"] is None
    assert row["result_kind"] in {"express", "classic"}
    assert row["journal"] > 0


def test_capped_classic_is_not_a_completed_match():
    row = simulate(0, max_commands=1)
    assert row["outcome"] == "capped"
    assert row["result_kind"] is None
    assert row["error"] is None
