"""Pure turn progression, card conservation and mandatory-payment continuations.

Checkpoint 2: an auction request is a handoff, not an implemented auction. The
caller is trusted to supply actor/seed; this module has no transport or SDK I/O.
"""

from dataclasses import dataclass, replace

from . import economy as e
from .edition import ASSET_KINDS, Edition
from .money import integer, require, scale
from .randomness import dice, generator, shuffle

MAX_LANDINGS = 8
MAX_EVENTS = 32
PHASES = frozenset(
    {
        "initial_order",
        "await_roll",
        "await_jail_choice",
        "purchase_choice",
        "auction",
        "debt_resolution",
        "end_turn",
    }
)


@dataclass(frozen=True, slots=True)
class Player:
    seat: str
    position: int = 0
    jailed: bool = False
    attempts: int = 0
    held: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class Pile:
    id: str
    cards: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class Obligation:
    debtor: str
    creditor: str | None
    amount: int
    reason: str


@dataclass(frozen=True, slots=True)
class Event:
    kind: str
    seat: str
    # Immutable event arguments (only public, resolved facts, no seed or pile order).
    args: tuple = ()


@dataclass(frozen=True, slots=True)
class Game:
    economy: e.State
    players: tuple[Player, ...]
    piles: tuple[Pile, ...]
    order: tuple[str, ...]
    phase: str = "initial_order"
    current: str | None = None
    candidates: tuple[str, ...] = ()
    order_rolls: tuple[tuple[str, tuple[int, int]], ...] = ()
    turn: int = 0
    doubles: int = 0
    last_roll: tuple[int, int] | None = None
    extra_roll: bool = False
    random_index: int = 0
    obligations: tuple[Obligation, ...] = ()
    continuation: str | None = None

    def player(self, seat):
        for player in self.players:
            if player.seat == seat:
                return player
        require(False, "UNKNOWN_SEAT")


@dataclass(frozen=True, slots=True)
class Transition:
    state: Game
    pages: tuple[e.Page, ...] = ()
    events: tuple[Event, ...] = ()


def create(edition, seats, policy, seed):
    """Initial shuffle uses trusted entropy; no seed or future draws enter events."""
    economy = e.create(edition, seats, policy)
    piles = tuple(
        Pile(deck.id, shuffle(tuple(c.id for c in deck.cards), seed, "deck", index))
        for index, deck in enumerate(edition.decks)
    )
    state = Game(economy, tuple(Player(s) for s in seats), piles, seats, candidates=seats)
    return validate_state(edition, state)


def _roll(value):
    require(type(value) is tuple and len(value) == 2, "INVALID_DICE")
    for die in value:
        integer(die, 1, 6)


def validate_state(edition: Edition, state: Game):
    require(isinstance(state, Game), "INVALID_GAME")
    e.validate_state(edition, state.economy)
    seats = tuple(a.seat for a in state.economy.accounts)
    require(type(state.players) is tuple and all(isinstance(p, Player) for p in state.players))
    require(tuple(p.seat for p in state.players) == seats, "INVALID_ROSTER")
    require(type(state.order) is tuple and len(state.order) == len(seats))
    require(set(state.order) == set(seats), "INVALID_ORDER")
    require(isinstance(state.phase, str) and state.phase in PHASES, "INVALID_PHASE")
    integer(state.turn)
    integer(state.doubles, 0, 2)
    integer(state.random_index)
    require(type(state.extra_roll) is bool)
    if state.last_roll is not None:
        _roll(state.last_roll)
    if state.extra_roll:
        require(state.phase in {"purchase_choice", "auction", "debt_resolution"})
        require(state.doubles > 0 and state.last_roll is not None)
        require(state.last_roll[0] == state.last_roll[1])
    jail = next(i for i, cell in enumerate(edition.cells) if cell.kind == "jail_visit")
    card_map = {card.id: card for deck in edition.decks for card in deck.cards}
    held = []
    for player in state.players:
        integer(player.position, 0, len(edition.cells) - 1)
        require(type(player.jailed) is bool)
        integer(player.attempts, 0, 3)
        require(player.position == jail if player.jailed else player.attempts == 0)
        if player.attempts == 3:
            require(state.phase == "debt_resolution" and state.continuation == "jail_move")
            require(player.seat == state.current)
        require(type(player.held) is tuple)
        for card in player.held:
            require(card in card_map and card_map[card].effect == "release")
            held.append(card)
    require(type(state.piles) is tuple and all(isinstance(p, Pile) for p in state.piles))
    require(tuple(p.id for p in state.piles) == tuple(d.id for d in edition.decks))
    all_cards = held.copy()
    for pile, deck in zip(state.piles, edition.decks, strict=True):
        require(type(pile.cards) is tuple and set(pile.cards) <= {c.id for c in deck.cards})
        all_cards.extend(pile.cards)
    require(
        len(all_cards) == len(card_map) and set(all_cards) == set(card_map), "CARD_CONSERVATION"
    )
    require(type(state.candidates) is tuple and type(state.order_rolls) is tuple)
    if state.phase == "initial_order":
        require(state.turn == 0 and state.current is None and state.last_roll is None)
        require(not state.extra_roll and state.doubles == 0)
        require(2 <= len(state.candidates) <= len(seats))
        require(len(set(state.candidates)) == len(state.candidates))
        require(set(state.candidates) <= set(seats))
        rolled = []
        for seat, values in state.order_rolls:
            require(seat in state.candidates and seat not in rolled)
            _roll(values)
            rolled.append(seat)
        require(len(rolled) < len(state.candidates))
    else:
        require(state.current in seats and state.turn >= 1)
        require(not state.candidates and not state.order_rolls)
        player = state.player(state.current)
        if state.phase == "await_jail_choice":
            require(player.jailed and player.attempts < 3 and not state.extra_roll)
        if state.phase == "await_roll":
            require(not player.jailed)
        if state.phase == "end_turn":
            require(state.last_roll is not None)
        if state.phase in {"purchase_choice", "auction"}:
            cell = edition.cells[player.position]
            require(not player.jailed and cell.kind in ASSET_KINDS)
            require(state.economy.asset(cell.id).owner is None and state.last_roll is not None)
    require(type(state.obligations) is tuple)
    if state.phase == "debt_resolution":
        require(1 <= len(state.obligations) <= len(seats) - 1)
        require(state.continuation in {"finish", "jail_move", "jail_roll"})
        for debt in state.obligations:
            require(isinstance(debt, Obligation) and debt.debtor in seats)
            require(debt.creditor is None or debt.creditor in seats)
            require(debt.creditor != debt.debtor)
            integer(debt.amount, 1)
            require(debt.reason in {"rent", "tax", "card", "jail_fee"})
        if state.continuation != "finish":
            require(len(state.obligations) == 1 and state.player(state.current).jailed)
            require(state.obligations[0].debtor == state.current)
            require(state.obligations[0].reason == "jail_fee")
            if state.continuation == "jail_move":
                require(state.last_roll is not None and state.player(state.current).attempts == 3)
    else:
        require(not state.obligations and state.continuation is None)
    return state


def _legal(edition, state, seat):
    if seat not in state.order:
        return ()
    if state.phase == "initial_order":
        rolled = {s for s, _ in state.order_rolls}
        return ("order_roll",) if seat in state.candidates and seat not in rolled else ()
    if state.phase == "debt_resolution":
        debt = state.obligations[0]
        if seat != debt.debtor:
            return ()
        # Payload legality checked by the trusted economic primitives. This checkpoint
        # allows voluntary liquidation only; no bankruptcy or group liquidation yet.
        actions = []
        owned = tuple(a for a in state.economy.assets if a.owner == seat)
        for asset in owned:
            cell = edition.cell(asset.cell)
            group = (
                tuple(state.economy.asset(c.id) for c in edition.group(cell.group))
                if cell.group
                else (asset,)
            )
            if (
                not asset.mortgaged
                and not any(a.level for a in group)
                and cell.price * state.economy.policy.multiplier >= 2
            ):
                if "mortgage" not in actions:
                    actions.append("mortgage")
            if (
                asset.level > 0
                and asset.level == max(a.level for a in group)
                and (asset.level < 5 or state.economy.ordinary >= 4)
            ):
                if "sell_building" not in actions:
                    actions.append("sell_building")
        if state.economy.account(seat).cash >= debt.amount:
            actions.append("debt_pay")
        return tuple(actions)
    if seat != state.current:
        return ()
    if state.phase == "await_roll":
        return ("roll",)
    if state.phase == "await_jail_choice":
        return ("jail_roll", "jail_pay") + (("jail_card",) if state.player(seat).held else ())
    if state.phase == "end_turn":
        return ("end_turn",)
    if state.phase == "purchase_choice":
        cell = edition.cells[state.player(seat).position]
        if state.economy.account(seat).cash >= scale(cell.price, state.economy.policy.multiplier):
            return ("buy", "decline_purchase")
        return ("decline_purchase",)
    return ()  # Auction coordinator supplied in checkpoint 3.


def legal_actions(edition, state, seat):
    validate_state(edition, state)
    return _legal(edition, state, seat)


def apply(edition, state, seat, action, payload, *, seed):
    """Return a detached transition; failure never mutates the input or archive.

    Only a later authorized SDK adapter may expose commands. Seed is pinned server
    entropy, not a payload field. Every forced effect belongs to this transition.
    """
    validate_state(edition, state)
    require(isinstance(action, str) and action in _legal(edition, state, seat), "ILLEGAL_ACTION")
    require(isinstance(seed, str) and 1 <= len(seed) <= 256, "INVALID_SEED")
    require(type(payload) is dict, "INVALID_PAYLOAD")
    field = {"jail_card": "card_id", "mortgage": "cell_id", "sell_building": "cell_id"}.get(action)
    require(set(payload) == ({field} if field else set()), "INVALID_PAYLOAD")
    if field:
        require(isinstance(payload[field], str), "INVALID_PAYLOAD")
    runner = _Resolution(edition, state, seed)
    runner.command(seat, action, payload)
    return Transition(
        validate_state(edition, runner.state), tuple(runner.pages), tuple(runner.events)
    )


class _Resolution:
    """Private working accumulator: mutations replace immutable values only."""

    def __init__(self, edition, state, seed):
        self.edition = edition
        self.state = state
        self.seed = seed
        self.pages = []
        self.events = []
        self.landings = 0

    def set(self, **fields):
        self.state = replace(self.state, **fields)

    def player_set(self, seat, **fields):
        self.set(
            players=tuple(replace(p, **fields) if p.seat == seat else p for p in self.state.players)
        )

    def pile_set(self, pile_id, cards):
        self.set(
            piles=tuple(replace(p, cards=cards) if p.id == pile_id else p for p in self.state.piles)
        )

    def emit(self, kind, seat, *args):
        require(len(self.events) < MAX_EVENTS, "EVENT_LIMIT")
        self.events.append(Event(kind, seat, args))

    def change(self, change):
        self.set(economy=change.state)
        self.pages.extend(change.pages)

    def amount(self, base):
        return scale(base, self.state.economy.policy.multiplier)

    def throw(self, seat, purpose):
        index = self.state.random_index
        if purpose == "utility_roll":
            rng = generator(self.seed, "utility", index)
            values = rng.randint(1, 6), rng.randint(1, 6)
        else:
            values = dice(self.seed, index)
        self.set(random_index=integer(index + 1))
        self.emit(purpose, seat, *values)
        return values

    def start_turn(self, seat, turn):
        self.set(
            current=seat,
            turn=turn,
            doubles=0,
            last_roll=None,
            extra_roll=False,
            phase="await_jail_choice" if self.state.player(seat).jailed else "await_roll",
        )
        self.emit("turn_started", seat, turn)

    def finish(self):
        self.set(phase="await_roll" if self.state.extra_roll else "end_turn", extra_roll=False)

    def jail(self, seat):
        position = next(i for i, c in enumerate(self.edition.cells) if c.kind == "jail_visit")
        self.player_set(seat, position=position, jailed=True, attempts=0)
        self.set(extra_roll=False, doubles=0, phase="end_turn")
        self.emit("jailed", seat, self.edition.cells[position].id)

    def release(self, seat):
        self.player_set(seat, jailed=False, attempts=0)
        self.emit("released", seat)

    def card(self, card_id):
        for deck in self.edition.decks:
            for card in deck.cards:
                if card.id == card_id:
                    return deck, card
        require(False, "UNKNOWN_CARD")

    def move(self, seat, distance, *, collect_start, rent_multiplier=1, utility_roll=False):
        start = self.state.player(seat).position
        length = len(self.edition.cells)
        destination = (start + distance) % length
        laps = (start + distance) // length if distance > 0 and collect_start else 0
        self.player_set(seat, position=destination)
        self.emit(
            "moved",
            seat,
            self.edition.cells[start].id,
            self.edition.cells[destination].id,
            distance,
        )
        if laps:
            salary = self.amount(self.edition.salary) * laps
            self.change(e.bank_payment(self.edition, self.state.economy, seat, salary, credit=True))
            self.emit("salary", seat, salary, laps)
        self.land(seat, rent_multiplier=rent_multiplier, utility_roll=utility_roll)

    def land(self, seat, *, rent_multiplier=1, utility_roll=False):
        self.landings += 1
        require(self.landings <= MAX_LANDINGS, "CARD_CHAIN_LIMIT")
        cell = self.edition.cells[self.state.player(seat).position]
        if cell.kind in ASSET_KINDS:
            asset = self.state.economy.asset(cell.id)
            if asset.owner is None:
                self.set(phase="purchase_choice")
                return
            if asset.owner == seat or asset.mortgaged:
                self.finish()
                return
            if utility_roll and cell.kind == "utility":
                # Explicit draft F06: fresh two dice, ten times their sum, no move.
                amount = integer(
                    sum(self.throw(seat, "utility_roll"))
                    * 10
                    * self.state.economy.policy.multiplier
                )
            else:
                amount = integer(
                    e.rent(
                        self.edition,
                        self.state.economy,
                        seat,
                        cell.id,
                        dice_total=sum(self.state.last_roll) if self.state.last_roll else None,
                    )
                    * rent_multiplier
                )
            self.pay((Obligation(seat, asset.owner, amount, "rent"),), "finish")
        elif cell.kind == "tax":
            self.pay((Obligation(seat, None, self.amount(cell.tax), "tax"),), "finish")
        elif cell.kind == "go_to_jail":
            self.jail(seat)
        elif cell.kind == "deck":
            self.draw(seat, cell.deck)
        else:
            self.finish()

    def draw(self, seat, deck_id):
        pile = next(p for p in self.state.piles if p.id == deck_id)
        # A custom deck may consist exclusively of retained release cards.
        if not pile.cards:
            self.emit("deck_empty", seat, deck_id)
            self.finish()
            return
        card_id = pile.cards[0]
        _, card = self.card(card_id)
        if card.effect == "release":
            self.pile_set(deck_id, pile.cards[1:])
            self.player_set(seat, held=self.state.player(seat).held + (card_id,))
        else:
            self.pile_set(deck_id, pile.cards[1:] + (card_id,))
        others = (
            self.state.order[self.state.order.index(seat) + 1 :]
            + self.state.order[: self.state.order.index(seat)]
        )
        guest = None
        if card.personalized and others:
            index = self.state.random_index
            guest = generator(self.seed, "guest", index).choice(others)
            self.set(random_index=integer(index + 1))
        self.emit("card_drawn", seat, deck_id, card_id, guest)
        effect = card.effect
        if effect == "release":
            self.finish()
        elif effect == "credit":
            self.change(
                e.bank_payment(
                    self.edition, self.state.economy, seat, self.amount(card.amount), credit=True
                )
            )
            self.finish()
        elif effect == "debit":
            self.pay((Obligation(seat, None, self.amount(card.amount), "card"),), "finish")
        elif effect == "buildings":
            assets = [a for a in self.state.economy.assets if a.owner == seat]
            total = sum(
                card.final_amount if a.level == 5 else card.amount * a.level for a in assets
            )
            amount = integer(total * self.state.economy.policy.multiplier)
            self.pay((Obligation(seat, None, amount, "card"),) if amount else (), "finish")
        elif effect in {"pay_each", "collect_each"}:
            obligations = tuple(
                Obligation(seat, other, self.amount(card.amount), "card")
                if effect == "pay_each"
                else Obligation(other, seat, self.amount(card.amount), "card")
                for other in others
            )
            self.pay(obligations, "finish")
        elif effect == "jail":
            self.jail(seat)
        else:
            position = self.state.player(seat).position
            length = len(self.edition.cells)
            if effect == "relative":
                distance = card.distance
            elif effect == "move":
                target = next(i for i, c in enumerate(self.edition.cells) if c.id == card.target)
                distance = (target - position) % length
            else:
                distance = next(
                    i
                    for i in range(1, length + 1)
                    if self.edition.cells[(position + i) % length].kind == card.target
                )
            self.move(
                seat,
                distance,
                collect_start=card.collect_start,
                rent_multiplier=card.rent_multiplier,
                utility_roll=card.utility_roll,
            )

    def pay(self, obligations, continuation):
        for i, debt in enumerate(obligations):
            if self.state.economy.account(debt.debtor).cash < debt.amount:
                self.set(
                    phase="debt_resolution", obligations=obligations[i:], continuation=continuation
                )
                self.emit("debt_opened", debt.debtor, debt.creditor, debt.amount, debt.reason)
                return
            if debt.creditor is None:
                change = e.bank_payment(
                    self.edition, self.state.economy, debt.debtor, debt.amount, credit=False
                )
            else:
                change = e.transfer(
                    self.edition, self.state.economy, debt.debtor, debt.creditor, debt.amount
                )
            self.change(change)
            self.emit("paid", debt.debtor, debt.creditor, debt.amount, debt.reason)
        self.set(obligations=(), continuation=None)
        if continuation == "finish":
            self.finish()
        else:
            seat = self.state.current
            self.release(seat)
            if continuation == "jail_roll":
                self.set(phase="await_roll")
            else:
                self.move(seat, sum(self.state.last_roll), collect_start=True)

    def command(self, seat, action, payload):
        if action == "order_roll":
            values = self.throw(seat, "order_roll")
            rolls = self.state.order_rolls + ((seat, values),)
            if len(rolls) < len(self.state.candidates):
                self.set(order_rolls=rolls)
            else:
                maximum = max(sum(r) for _, r in rolls)
                winners = tuple(
                    s
                    for s in self.state.order
                    if any(s == p and sum(r) == maximum for p, r in rolls)
                )
                if len(winners) > 1:
                    self.set(candidates=winners, order_rolls=())
                    self.emit("order_tie", winners[0], *winners)
                else:
                    self.set(candidates=(), order_rolls=())
                    self.start_turn(winners[0], 1)
        elif action == "end_turn":
            order = self.state.order
            self.start_turn(
                order[(order.index(seat) + 1) % len(order)], integer(self.state.turn + 1)
            )
        elif action == "roll":
            values = self.throw(seat, "rolled")
            double = values[0] == values[1]
            streak = self.state.doubles + 1 if double else 0
            self.set(last_roll=values, extra_roll=double)
            if streak == 3:
                self.jail(seat)
            else:
                self.set(doubles=streak)
                self.move(seat, sum(values), collect_start=True)
        elif action == "jail_roll":
            values = self.throw(seat, "jail_roll")
            self.set(last_roll=values, extra_roll=False, doubles=0)
            if values[0] == values[1]:
                self.release(seat)
                self.move(seat, sum(values), collect_start=True)
            else:
                attempts = self.state.player(seat).attempts + 1
                self.player_set(seat, attempts=attempts)
                if attempts < 3:
                    self.finish()
                else:
                    self.pay(
                        (Obligation(seat, None, self.amount(self.edition.jail_fee), "jail_fee"),),
                        "jail_move",
                    )
        elif action == "jail_pay":
            self.pay(
                (Obligation(seat, None, self.amount(self.edition.jail_fee), "jail_fee"),),
                "jail_roll",
            )
        elif action == "jail_card":
            card_id = payload["card_id"]
            player = self.state.player(seat)
            require(card_id in player.held, "CARD_NOT_HELD")
            deck, _ = self.card(card_id)
            pile = next(p for p in self.state.piles if p.id == deck.id)
            self.pile_set(deck.id, pile.cards + (card_id,))
            self.player_set(seat, held=tuple(c for c in player.held if c != card_id))
            self.emit("release_card_used", seat, card_id)
            self.release(seat)
            self.set(phase="await_roll")
        elif action == "buy":
            cell = self.edition.cells[self.state.player(seat).position]
            self.change(e.buy(self.edition, self.state.economy, seat, cell.id))
            self.emit("purchased", seat, cell.id)
            self.finish()
        elif action == "decline_purchase":
            self.set(phase="auction")
            self.emit(
                "auction_requested", seat, self.edition.cells[self.state.player(seat).position].id
            )
        elif action == "debt_pay":
            self.pay(self.state.obligations, self.state.continuation)
        elif action == "mortgage":
            self.change(e.mortgage(self.edition, self.state.economy, seat, payload["cell_id"]))
        elif action == "sell_building":
            self.change(e.sell_building(self.edition, self.state.economy, seat, payload["cell_id"]))
