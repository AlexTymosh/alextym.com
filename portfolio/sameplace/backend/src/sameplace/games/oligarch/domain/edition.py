"""Immutable economic edition data. Artwork and translations are separate resources."""

import json
import re
from collections import Counter
from dataclasses import asdict, dataclass
from hashlib import sha256

from .money import MAX_BASE, integer, require

ASSET_KINDS = frozenset({"property", "transport", "utility"})
CELL_KINDS = ASSET_KINDS | {"start", "jail_visit", "go_to_jail", "rest", "tax", "deck"}
MAX_CELLS = 80
_ID = re.compile(r"[a-z][a-z0-9_]{0,47}")


def identifier(value):
    require(isinstance(value, str) and _ID.fullmatch(value) is not None, "INVALID_ID")
    return value


@dataclass(frozen=True, slots=True)
class Cell:
    id: str
    kind: str
    group: str | None = None
    price: int = 0
    build_cost: int = 0
    rents: tuple[int, ...] = ()
    tax: int = 0
    deck: str | None = None


@dataclass(frozen=True, slots=True)
class Card:
    id: str
    effect: str
    amount: int = 0
    final_amount: int = 0
    target: str | None = None
    distance: int = 0
    collect_start: bool = False
    rent_multiplier: int = 1
    utility_roll: bool = False
    personalized: bool = False


@dataclass(frozen=True, slots=True)
class Deck:
    id: str
    cards: tuple[Card, ...]


@dataclass(frozen=True, slots=True)
class Edition:
    id: str
    version: int
    cells: tuple[Cell, ...]
    decks: tuple[Deck, ...]
    currency: str = "UAH"
    initial_cash: int = 1500
    salary: int = 200
    jail_fee: int = 50
    ordinary_stock: int = 32
    final_stock: int = 12
    schema_version: int = 1

    def cell(self, cell_id):
        for cell in self.cells:
            if cell.id == cell_id:
                return cell
        require(False, "UNKNOWN_CELL")

    def group(self, group_id):
        return tuple(cell for cell in self.cells if cell.group == group_id)

    @property
    def digest(self):
        # Economic content only. Final edition bundle adds asset/locale hashes in OLI02.
        encoded = json.dumps(asdict(self), sort_keys=True, separators=(",", ":"), allow_nan=False)
        return sha256(encoded.encode("utf-8")).hexdigest()


def validate(edition):
    require(isinstance(edition, Edition))
    identifier(edition.id)
    integer(edition.version, 1)
    integer(edition.schema_version, 1, 1)
    require(isinstance(edition.currency, str) and re.fullmatch(r"[A-Z]{3}", edition.currency))
    for value in (edition.initial_cash, edition.salary, edition.jail_fee):
        integer(value, 1, MAX_BASE)
    integer(edition.ordinary_stock, 4, 128)
    integer(edition.final_stock, 1, 64)
    require(type(edition.cells) is tuple and 8 <= len(edition.cells) <= MAX_CELLS)
    require(all(isinstance(cell, Cell) for cell in edition.cells))
    require(len({identifier(cell.id) for cell in edition.cells}) == len(edition.cells))
    require(edition.cells[0].kind == "start")
    require(all(isinstance(cell.kind, str) and cell.kind in CELL_KINDS for cell in edition.cells))
    kinds = Counter(cell.kind for cell in edition.cells)
    for kind in ("start", "jail_visit", "go_to_jail"):
        require(kinds[kind] == 1)
    require(kinds["property"] >= 2 and 1 <= kinds["transport"] <= 8)
    require(1 <= kinds["utility"] <= 8)
    require(type(edition.decks) is tuple and 1 <= len(edition.decks) <= 4)
    require(all(isinstance(deck, Deck) for deck in edition.decks))
    deck_ids = {identifier(deck.id) for deck in edition.decks}
    require(len(deck_ids) == len(edition.decks))
    used_decks = set()
    groups = Counter()
    for cell in edition.cells:
        require(isinstance(cell.kind, str) and cell.kind in CELL_KINDS)
        integer(cell.price, 0, MAX_BASE)
        integer(cell.build_cost, 0, MAX_BASE)
        integer(cell.tax, 0, MAX_BASE)
        require(type(cell.rents) is tuple)
        for rent in cell.rents:
            integer(rent, 1, MAX_BASE)
        if cell.kind in ASSET_KINDS:
            require(cell.price > 0 and cell.tax == 0 and cell.deck is None)
            require(len(cell.rents) == (6 if cell.kind == "property" else kinds[cell.kind]))
            require(tuple(sorted(cell.rents)) == cell.rents)
            if cell.kind == "property":
                groups[identifier(cell.group)] += 1
                require(cell.build_cost > 0)
            else:
                require(cell.group is None and cell.build_cost == 0)
        else:
            require(cell.group is None and cell.price == cell.build_cost == 0 and not cell.rents)
            require((cell.tax > 0) == (cell.kind == "tax"))
            if cell.kind == "deck":
                require(identifier(cell.deck) in deck_ids)
                used_decks.add(cell.deck)
            else:
                require(cell.deck is None)
    require(used_decks == deck_ids and 1 <= len(groups) <= 24)
    require(all(2 <= count <= 8 for count in groups.values()))
    card_ids = set()
    for deck in edition.decks:
        require(type(deck.cards) is tuple and 2 <= len(deck.cards) <= 64)
        for card in deck.cards:
            _validate_card(edition, card)
            require(card.id not in card_ids)
            card_ids.add(card.id)
    _validate_card_paths(edition)
    return edition


def _validate_card_paths(edition):
    """Reject possible deck-to-deck cycles before creating a playable game.

    Conservative graph: every possible draw at each deck cell is an edge.
    Even a cycle that happens to terminate with one shuffle is disallowed.
    With at most four decks, an acyclic deck graph stays below the runtime cap.
    """
    positions = {cell.id: i for i, cell in enumerate(edition.cells)}
    decks = {deck.id: deck for deck in edition.decks}
    edges = {deck.id: set() for deck in edition.decks}
    size = len(edition.cells)
    for index, cell in enumerate(edition.cells):
        if cell.kind != "deck":
            continue
        for card in decks[cell.deck].cards:
            if card.effect == "move":
                destination = edition.cells[positions[card.target]]
            elif card.effect == "relative":
                destination = edition.cells[(index + card.distance) % size]
            else:
                continue
            if destination.kind == "deck":
                edges[cell.deck].add(destination.deck)
    visiting = set()
    visited = set()

    def visit(deck_id):
        require(deck_id not in visiting, "CARD_CHAIN_CYCLE")
        if deck_id in visited:
            return
        visiting.add(deck_id)
        for destination in sorted(edges[deck_id]):
            visit(destination)
        visiting.remove(deck_id)
        visited.add(deck_id)

    for deck_id in sorted(edges):
        visit(deck_id)


def _validate_card(edition, card):
    require(isinstance(card, Card))
    identifier(card.id)
    require(
        isinstance(card.effect, str)
        and card.effect
        in {
            "credit",
            "debit",
            "move",
            "relative",
            "nearest",
            "jail",
            "release",
            "buildings",
            "pay_each",
            "collect_each",
        }
    )
    integer(card.amount, 0, MAX_BASE)
    integer(card.final_amount, 0, MAX_BASE)
    integer(card.distance, -MAX_CELLS, MAX_CELLS)
    integer(card.rent_multiplier, 1, 10)
    for flag in (card.collect_start, card.utility_roll, card.personalized):
        require(type(flag) is bool)
    if card.effect in {"credit", "debit", "buildings", "pay_each", "collect_each"}:
        require(card.amount > 0)
    else:
        require(card.amount == 0)
    require((card.final_amount > 0) == (card.effect == "buildings"))
    if card.effect == "move":
        require(edition.cell(identifier(card.target)).kind != "go_to_jail")
    elif card.effect == "nearest":
        require(isinstance(card.target, str) and card.target in {"transport", "utility"})
    else:
        require(card.target is None)
    require((card.distance != 0) == (card.effect == "relative"))
    if card.effect == "relative":
        require(abs(card.distance) < len(edition.cells))
    if card.effect not in {"move", "relative", "nearest"}:
        require(not card.collect_start and card.rent_multiplier == 1 and not card.utility_roll)
    if card.utility_roll:
        require(card.effect == "nearest" and card.target == "utility" and card.rent_multiplier == 1)
    if card.rent_multiplier != 1:
        require(card.effect == "nearest" and card.target == "transport")
