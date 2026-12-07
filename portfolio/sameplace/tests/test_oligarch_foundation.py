"""OLI01 checkpoint: exact currency, edition validation and immutable asset transitions."""

from dataclasses import replace
from random import Random

import pytest
from oligarch_fixtures import country, zaporizhzhia

from sameplace.games.oligarch.domain import economy as e
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch.domain.edition import validate
from sameplace.games.oligarch.domain.money import MAX_SAFE, RuleError, ratio, scale
from sameplace.games.oligarch.domain.randomness import dice, shuffle


@pytest.fixture
def world():
    edition = zaporizhzhia()
    return edition, e.create(edition, ("alice", "bob"), e.Policy(100, True, True))


@pytest.mark.parametrize("factory,size,assets", [(zaporizhzhia, 40, 28), (country, 42, 30)])
@pytest.mark.parametrize("players", range(2, 7))
def test_edition_and_player_counts(factory, size, assets, players):
    edition = validate(factory())
    s = e.create(edition, tuple(f"p{i}" for i in range(players)), e.Policy(100, True, True))
    assert len(edition.cells) == size and len(s.assets) == assets
    assert all(a.cash == 150_000 for a in s.accounts)
    assert len(edition.digest) == 64 and edition.digest == factory().digest
    assert e.validate_state(edition, s) == s
    assert reconcile(edition, s, ())


@pytest.mark.parametrize("value", [True, 0, -1, 1001, 1.5, "100"])
def test_invalid_multiplier(value):
    with pytest.raises(RuleError):
        scale(1500, value)


def test_exact_monetary_arithmetic():
    assert scale(1500, 100) == 150_000
    assert scale(200, 100) == 20_000
    assert scale(50, 100) == 5000
    assert ratio(101, 1, 2, round_up=False) == 50
    assert ratio(101, 11, 10, round_up=True) == 112
    with pytest.raises(RuleError):
        ratio(MAX_SAFE, 2, 1, round_up=True)


@pytest.mark.parametrize(
    "case",
    [
        "duplicate",
        "bad_group",
        "bad_rent",
        "bad_price",
        "bad_deck",
        "bad_card",
        "bad_target",
        "bad_start",
        "mutable",
        "boolean",
    ],
)
def test_invalid_edition(case):
    edition = zaporizhzhia()
    cells = list(edition.cells)
    if case == "duplicate":
        cells[1] = cells[3]
    elif case == "bad_group":
        cells[1] = replace(cells[1], group="solo")
    elif case == "bad_rent":
        cells[1] = replace(cells[1], rents=(1, 2))
    elif case == "bad_price":
        cells[1] = replace(cells[1], price=-1)
    elif case == "bad_deck":
        cells[2] = replace(cells[2], deck="missing")
    elif case in {"bad_card", "bad_target"}:
        deck = edition.decks[0]
        card = (
            replace(deck.cards[1], effect="exec")
            if case == "bad_card"
            else replace(deck.cards[1], target="missing")
        )
        edition = replace(
            edition,
            decks=(replace(deck, cards=(deck.cards[0], card, *deck.cards[2:])), edition.decks[1]),
        )
    elif case == "bad_start":
        cells[0] = replace(cells[0], kind="rest")
    elif case == "mutable":
        with pytest.raises(RuleError):
            validate(replace(edition, cells=cells))
        return
    elif case == "boolean":
        cells[1] = replace(cells[1], price=True)
    with pytest.raises(RuleError):
        validate(replace(edition, cells=tuple(cells)))


def test_version_hash_fences(world):
    edition, s = world
    newer = replace(edition, version=2)
    assert newer.digest != edition.digest
    with pytest.raises(RuleError, match="EDITION_MISMATCH"):
        e.buy(newer, s, "alice", "c1")
    assert s.count == 0


def test_deterministic_rng():
    results = [dice("fixed", i) for i in range(100)]
    assert results == [dice("fixed", i) for i in range(100)]
    assert all(1 <= n <= 6 for pair in results for n in pair)
    assert len(set(results)) > 20
    values = tuple(range(32))
    a = shuffle(values, "fixed", "fortune")
    assert a == shuffle(values, "fixed", "fortune")
    assert sorted(a) == list(values)
    assert a != shuffle(values, "fixed", "city")


def test_buy_and_rent(world):
    edition, s = world
    assert e.rent(edition, s, "bob", "c1") == 0
    first = e.buy(edition, s, "alice", "c1").state
    assert first.account("alice").cash == 144_000
    assert first.asset("c1").owner == "alice" and s.asset("c1").owner is None
    assert e.rent(edition, first, "bob", "c1") == 200
    assert e.rent(edition, first, "alice", "c1") == 0
    with pytest.raises(RuleError, match="ASSET_OWNED"):
        e.buy(edition, first, "bob", "c1")
    second = e.buy(edition, first, "alice", "c3").state
    assert e.rent(edition, second, "bob", "c1") == 400
    paid = e.transfer(edition, second, "bob", "alice", 400).state
    assert paid.account("bob").cash == 149_600
    assert paid.journal[-1].bank_delta == 0
    assert reconcile(edition, paid, ())


@pytest.mark.parametrize(
    "full,network", [(True, True), (True, False), (False, True), (False, False)]
)
def test_explicit_mortgage_rent_variants(full, network):
    edition = zaporizhzhia()
    s = e.create(edition, ("alice", "bob"), e.Policy(100, full, network))
    for cell in ("c1", "c3", "c5", "c15", "c12", "c28"):
        s = e.buy(edition, s, "alice", cell).state
    for cell in ("c3", "c15", "c28"):
        s = e.mortgage(edition, s, "alice", cell).state
    assert e.rent(edition, s, "bob", "c1") == (400 if full else 200)
    assert e.rent(edition, s, "bob", "c3") == 0
    assert e.rent(edition, s, "bob", "c5") == (5000 if network else 2500)
    assert e.rent(edition, s, "bob", "c12", dice_total=7) == (7000 if network else 2800)
    assert e.rent(edition, s, "bob", "c28", dice_total=7) == 0
    with pytest.raises(RuleError):
        e.rent(edition, s, "bob", "c12", dice_total=13)


def test_mortgage_and_redeem(world):
    edition, s = world
    s = e.buy(edition, s, "alice", "c39").state
    s = e.mortgage(edition, s, "alice", "c39").state
    assert s.account("alice").cash == 130_000
    assert s.asset("c39").mortgaged
    with pytest.raises(RuleError):
        e.mortgage(edition, s, "alice", "c39")
    s = e.redeem(edition, s, "alice", "c39").state
    assert s.account("alice").cash == 108_000 and not s.asset("c39").mortgaged
    assert reconcile(edition, s, ())


def test_building_stock_and_evenness(world):
    edition, s = world
    s = e.buy(edition, s, "alice", "c1").state
    with pytest.raises(RuleError, match="INCOMPLETE_GROUP"):
        e.build(edition, s, "alice", "c1")
    s = e.buy(edition, s, "alice", "c3").state
    s = e.build(edition, s, "alice", "c1").state
    with pytest.raises(RuleError, match="UNEVEN_BUILD"):
        e.build(edition, s, "alice", "c1")
    with pytest.raises(RuleError, match="MORTGAGE_FORBIDDEN"):
        e.mortgage(edition, s, "alice", "c3")
    assert e.rent(edition, s, "bob", "c1") == 1000
    for cell in ("c3", "c1", "c3", "c1", "c3", "c1", "c3", "c1"):
        s = e.build(edition, s, "alice", cell).state
    assert (s.asset("c1").level, s.asset("c3").level) == (5, 4)
    assert (s.ordinary, s.final) == (28, 11)
    assert e.rent(edition, s, "bob", "c1") == 25_000
    with pytest.raises(RuleError, match="UNEVEN_SALE"):
        e.sell_building(edition, s, "alice", "c3")
    cash = s.account("alice").cash
    s = e.sell_building(edition, s, "alice", "c1").state
    assert (s.ordinary, s.final) == (24, 12)
    assert s.account("alice").cash == cash + 2500
    assert reconcile(edition, s, ())


def test_depleted_building_stock(world):
    edition = replace(world[0], ordinary_stock=4)
    s = e.create(edition, ("alice", "bob"), e.Policy(100, True, True))
    for cell in ("c1", "c3"):
        s = e.buy(edition, s, "alice", cell).state
    for cell in ("c1", "c3", "c1", "c3"):
        s = e.build(edition, s, "alice", cell).state
    assert s.ordinary == 0
    with pytest.raises(RuleError, match="BUILDING_UNAVAILABLE"):
        e.build(edition, s, "alice", "c1")
    assert s.ordinary == 0 and s.asset("c1").level == 2


def test_insufficient_cash_is_atomic(world):
    edition, s = world
    with pytest.raises(RuleError, match="INSUFFICIENT_CASH"):
        e.transfer(edition, s, "alice", "bob", 150_001)
    with pytest.raises(RuleError, match="INSUFFICIENT_CASH"):
        e.bank_payment(edition, s, "alice", 150_001, credit=False)
    with pytest.raises(RuleError):
        e.bank_payment(edition, s, "alice", True, credit=True)
    assert s.count == 0 and s.account("alice").cash == 150_000


def test_long_ledger_and_reconciliation(world):
    edition, s = world
    pages = []
    for i in range(1050):
        result = e.transfer(
            edition, s, "alice" if i % 2 == 0 else "bob", "bob" if i % 2 == 0 else "alice", 100
        )
        s = result.state
        pages.extend(result.pages)
    assert s.count == 1050 and s.archived > 1000 and len(s.journal) < 48
    assert s.account("alice").cash == s.account("bob").cash == 150_000
    assert reconcile(edition, s, pages)
    with pytest.raises(RuleError):
        reconcile(edition, s, pages[1:])
    first = pages[0]
    bad = replace(first, rows=(replace(first.rows[0], bank_delta=1), *first.rows[1:]))
    with pytest.raises(RuleError, match="UNBALANCED_ENTRY"):
        reconcile(edition, s, [bad, *pages[1:]])


def test_random_valid_economic_operations(world):
    edition, s = world
    rng = Random(3245)
    pages = []
    for _ in range(350):
        seat = rng.choice(("alice", "bob"))
        cell = rng.choice(s.assets).cell
        op = rng.choice((e.buy, e.build, e.sell_building, e.mortgage, e.redeem))
        before = s
        try:
            result = op(edition, s, seat, cell)
        except RuleError:
            assert s == before
        else:
            s = result.state
            pages.extend(result.pages)
            assert s.count == before.count + 1
            e.validate_state(edition, s)
    assert s.count > 20 and reconcile(edition, s, pages)


def test_country_uses_same_economic_transitions():
    edition = country()
    s = e.create(edition, ("a", "b"), e.Policy(100, True, True))
    s = e.buy(edition, s, "a", "region_one").state
    s = e.buy(edition, s, "a", "region_two").state
    assert e.rent(edition, s, "b", "region_one") == 12_000
    s = e.build(edition, s, "a", "region_one").state
    assert s.account("a").cash == 20_000
    assert e.rent(edition, s, "b", "region_one") == 30_000
    assert reconcile(edition, s, ())


def test_hotel_downgrade_without_houses_rejected_without_mutation():
    edition = replace(zaporizhzhia(), ordinary_stock=8, final_stock=1)
    s = e.create(edition, ("a", "b"), e.Policy(100, True, True))
    for cell in ("c1", "c3"):
        s = e.buy(edition, s, "a", cell).state
    for cell in ("c1", "c3") * 4 + ("c1",):
        s = e.build(edition, s, "a", cell).state
    assert (s.ordinary, s.final) == (4, 0)
    with pytest.raises(RuleError, match="BUILDING_UNAVAILABLE"):
        e.build(edition, s, "a", "c3")
    for cell in ("c6", "c8", "c9"):
        s = e.buy(edition, s, "b", cell).state
    s = e.build(edition, s, "b", "c6").state
    assert s.ordinary == 3
    with pytest.raises(RuleError, match="ORDINARY_STOCK_REQUIRED"):
        e.sell_building(edition, s, "a", "c1")
    assert s.asset("c1").level == 5 and s.ordinary == 3
    assert reconcile(edition, s, ())


def test_archive_serialization_budget(world):
    import json
    from dataclasses import asdict

    edition, s = world
    pages = []
    for cell in ("c1", "c3", "c5", "c6", "c8", "c9", "c12"):
        s = e.buy(edition, s, "alice", cell).state
    for _ in range(30):
        for op in (e.mortgage, e.redeem):
            change = op(edition, s, "alice", "c5")
            s = change.state
            pages.extend(change.pages)
    assert pages and reconcile(edition, s, pages)
    # This verifies the pure representation, not the future SDK wire codec.
    assert len(json.dumps(asdict(s)).encode()) < 256 * 1024
    for page in pages:
        assert len(json.dumps(asdict(page)).encode()) < 192 * 1024
