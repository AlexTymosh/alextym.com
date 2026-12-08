"""Pure turn progression, card conservation and mandatory-payment continuations.

The caller supplies trusted actor, entropy and time. This module has no
transport or SDK I/O. Market offers are recipient-scoped, not public events.
"""

from dataclasses import dataclass, replace

from . import economy as e
from . import market as m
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
        "completed",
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
    auction_ms: int = 15000
    auction_seq: int = 0
    auction: m.Auction | None = None
    offer_seq: int = 0
    offers: tuple[m.Offer, ...] = ()
    retired: tuple[str, ...] = ()
    estate_queue: tuple[str, ...] = ()
    estate_debts: tuple[Obligation, ...] = ()
    result: tuple[tuple[str, int, int], ...] = ()
    result_kind: str | None = None
    stop_after_turn: bool = False
    penalty_resume_phase: str | None = None

    @property
    def active(self):
        return tuple(seat for seat in self.order if seat not in self.retired)

    @property
    def winner(self):
        leaders = tuple(seat for seat, rank, _ in self.result if rank == 1 and seat in self.active)
        return leaders[0] if self.phase == "completed" and len(leaders) == 1 else None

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


def create(edition, seats, policy, seed, *, auction_ms=15000):
    """Initial shuffle uses trusted entropy; no seed or future draws enter events."""
    economy = e.create(edition, seats, policy)
    piles = tuple(
        Pile(deck.id, shuffle(tuple(c.id for c in deck.cards), seed, "deck", index))
        for index, deck in enumerate(edition.decks)
    )
    state = Game(
        economy,
        tuple(Player(s) for s in seats),
        piles,
        seats,
        candidates=seats,
        auction_ms=auction_ms,
    )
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
    require(type(state.retired) is tuple and len(set(state.retired)) == len(state.retired))
    require(set(state.retired) <= set(seats), "INVALID_RETIREMENT")
    require(all(state.economy.account(s).cash == 0 for s in state.retired))
    require(not any(a.owner in state.retired for a in state.economy.assets))
    require(state.phase != "auction" or isinstance(state.auction, m.Auction), "INVALID_AUCTION")
    require(type(state.result) is tuple)
    require((state.phase == "completed") == bool(state.result))
    require(type(state.stop_after_turn) is bool)
    require((state.result_kind is not None) == bool(state.result))
    if state.result:
        if state.result_kind == "express":
            require(state.stop_after_turn and state.active)
            require(state.result == _wealth_ranking(edition, state))
        else:
            require(state.result_kind == "classic")
            require(len(state.active) <= 1 and state.result == final_ranking(edition, state))
    elif len(state.active) <= 1:
        require(state.phase == "debt_resolution" and len(state.active) == 1)
    require(type(state.estate_queue) is tuple and type(state.estate_debts) is tuple)
    require(len(set(state.estate_queue)) == len(state.estate_queue))
    if state.estate_queue:
        require(state.phase == "auction" and state.auction is not None)
        require(state.auction.cell == state.estate_queue[0])
        require(all(state.economy.asset(c).owner is None for c in state.estate_queue))
    else:
        require(not state.estate_debts)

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
        if player.seat in state.retired:
            require(not player.jailed and not player.held and player.attempts == 0)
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
        require(not state.stop_after_turn)
        require(
            not state.retired
            and state.turn == 0
            and state.current is None
            and state.last_roll is None
        )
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
        if state.current in state.retired:
            require(state.phase in {"completed", "debt_resolution"} or bool(state.estate_queue))
        effective_phase = (
            state.auction.resume_phase
            if state.phase == "auction" and state.auction.kind != "property"
            else state.phase
        )
        if effective_phase == "await_jail_choice":
            require(player.jailed and player.attempts < 3 and not state.extra_roll)
        if effective_phase == "await_roll":
            require(not player.jailed)
        if effective_phase == "end_turn":
            require(state.last_roll is not None)
        if effective_phase == "purchase_choice" or (
            state.phase == "auction" and not state.estate_queue and state.auction.kind == "property"
        ):
            cell = edition.cells[player.position]
            require(not player.jailed and cell.kind in ASSET_KINDS)
            require(state.economy.asset(cell.id).owner is None and state.last_roll is not None)
    require(type(state.obligations) is tuple)
    require((state.penalty_resume_phase is not None) == (state.continuation == "counter_resume"))
    if state.penalty_resume_phase is not None:
        require(
            state.penalty_resume_phase
            in {"await_roll", "await_jail_choice", "purchase_choice", "end_turn"}
        )
        require(state.phase == "debt_resolution" and len(state.obligations) == 1)
        require(
            state.obligations[0].reason == "counter"
            and state.obligations[0].debtor == state.current
        )
        player = state.player(state.current)
        if state.penalty_resume_phase == "await_roll":
            require(not player.jailed)
        elif state.penalty_resume_phase == "await_jail_choice":
            require(player.jailed and player.attempts < 3 and not state.extra_roll)
        elif state.penalty_resume_phase == "purchase_choice":
            cell = edition.cells[player.position]
            require(not player.jailed and cell.kind in ASSET_KINDS and state.last_roll is not None)
            require(state.economy.asset(cell.id).owner is None)
        else:
            require(state.last_roll is not None)
    if state.phase == "debt_resolution":
        require(1 <= len(state.obligations) <= 2 * (len(seats) - 1))
        require(state.continuation in {"finish", "jail_move", "jail_roll", "counter_resume"})
        fines = [d.debtor for d in state.obligations if d.reason == "counter"]
        require(len(fines) == len(set(fines)))
        for debt in state.obligations:
            require(isinstance(debt, Obligation) and debt.debtor in state.active)
            require(debt.creditor is None or debt.creditor in state.active)
            require(debt.creditor != debt.debtor)
            integer(debt.amount, 1)
            require(debt.reason in {"rent", "tax", "card", "jail_fee", "mortgage_fee", "counter"})
            if debt.reason == "counter":
                require(
                    debt.creditor is None
                    and debt.amount == scale(50, state.economy.policy.multiplier)
                )
        if state.continuation in {"jail_move", "jail_roll"}:
            require(len(state.obligations) <= 2 and state.player(state.current).jailed)
            require(all(d.debtor == state.current for d in state.obligations))
            require(
                tuple(d.reason for d in state.obligations)
                in {("jail_fee",), ("jail_fee", "counter"), ("counter",)}
            )
            if state.continuation == "jail_move":
                require(state.last_roll is not None and state.player(state.current).attempts == 3)
    else:
        require(not state.obligations and state.continuation is None)
    for debt in state.estate_debts:
        require(isinstance(debt, Obligation) and debt.debtor in state.active)
        require(debt.creditor is None or debt.creditor in state.active)
        require(
            debt.debtor != debt.creditor
            and debt.reason in {"rent", "tax", "card", "mortgage_fee", "counter"}
        )
        integer(debt.amount, 1)
        if debt.reason == "counter":
            require(
                debt.creditor is None and debt.amount == scale(50, state.economy.policy.multiplier)
            )
    require(len(state.estate_debts) <= 2 * (len(seats) - 1))
    m.validate_state(edition, state)
    return state


def _turn_actions(edition, state, seat):
    if seat not in state.active or state.phase == "completed":
        return ()
    if state.phase == "initial_order":
        rolled = {s for s, _ in state.order_rolls}
        return ("order_roll",) if seat in state.candidates and seat not in rolled else ()
    if state.phase == "debt_resolution":
        debt = state.obligations[0]
        if seat != debt.debtor:
            return ()
        # Liquidation commands are explicitly authorized for the actual debtor only.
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
        if any(a.level for a in owned):
            actions.append("liquidate_group")
        if state.economy.account(seat).cash >= debt.amount:
            actions.append("debt_pay")
        elif liquidation_capacity(edition, state, seat) < debt.amount:
            actions.append("declare_bankruptcy")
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
    return ()


def _legal(edition, state, seat):
    if state.phase == "auction":
        return m.auction_actions(edition, state, seat)
    actions = _turn_actions(edition, state, seat) + m.trade_actions(state, seat)
    if state.phase in m.TRADE_PHASES - {"debt_resolution"} and seat in state.active:
        actions += property_actions(edition, state, seat)
    return actions


def legal_actions(edition, state, seat):
    validate_state(edition, state)
    return _legal(edition, state, seat)


def apply(edition, state, seat, action, payload, *, seed, now_ms):
    """Return a detached transition; failure never mutates the input or archive.

    Only a later authorized SDK adapter may expose commands. Seed is pinned server
    entropy, not a payload field. Every forced effect belongs to this transition.
    """
    validate_state(edition, state)
    require(isinstance(action, str) and action in _legal(edition, state, seat), "ILLEGAL_ACTION")
    require(isinstance(seed, str) and 1 <= len(seed) <= 256, "INVALID_SEED")
    require(type(payload) is dict, "INVALID_PAYLOAD")
    integer(now_ms)
    if action == "trade_propose":
        require(set(payload) == {"recipient", "give", "receive", "counter_id"}, "INVALID_PAYLOAD")
    elif action == "auction_bid":
        require(
            set(payload)
            == ({"amount"} if state.auction.kind == "property" else {"amount", "cell_id"}),
            "INVALID_PAYLOAD",
        )
    elif action in {"trade_accept", "trade_cancel", "trade_decline"}:
        require(set(payload) == {"offer_id"}, "INVALID_PAYLOAD")
    else:
        field = {
            "jail_card": "card_id",
            "mortgage": "cell_id",
            "sell_building": "cell_id",
            "build": "cell_id",
            "redeem": "cell_id",
            "liquidate_group": "cell_id",
        }.get(action)
        require(set(payload) == ({field} if field else set()), "INVALID_PAYLOAD")
        if field:
            require(isinstance(payload[field], str), "INVALID_PAYLOAD")
    runner = _Resolution(edition, state, seed, now_ms)
    runner.command(seat, action, payload)
    return Transition(
        validate_state(edition, runner.state), tuple(runner.pages), tuple(runner.events)
    )


def expire_auction(edition, state, *, auction_id, deadline_ms, now_ms):
    """Trusted scheduler only. Never expose as a player action."""
    validate_state(edition, state)
    require(state.phase == "auction", "NO_AUCTION")
    auction = state.auction
    require(
        integer(auction_id, 1) == auction.id and integer(deadline_ms) == auction.deadline_ms,
        "STALE_DEADLINE",
    )
    require(integer(now_ms) >= deadline_ms, "DEADLINE_NOT_DUE")
    runner = _Resolution(edition, state, "auction_expiry", now_ms)
    if auction.leader is not None:
        runner.change(m.settle_auction(edition, state))
        runner.emit("auction_won", auction.leader, auction.id, auction.cell, auction.bid)
    else:
        runner.emit("auction_unsold", state.current, auction.id, auction.cell)
    runner.set(auction=None)
    if auction.kind != "property":
        runner.set(phase=auction.resume_phase)
    elif state.estate_queue:
        remaining = state.estate_queue[1:]
        runner.set(estate_queue=remaining)
        if remaining:
            runner.open_estate_auction()
        else:
            debts = state.estate_debts
            runner.set(estate_debts=())
            runner.pay(debts, "finish")
    else:
        runner.finish()
    return Transition(
        validate_state(edition, runner.state), tuple(runner.pages), tuple(runner.events)
    )


def private_trade_offers(edition, state, seat):
    """Trusted projection helper; the adapter must derive seat from authorized viewer."""
    validate_state(edition, state)
    return m.private_offers(state, seat)


class _Resolution:
    """Private working accumulator: mutations replace immutable values only."""

    def __init__(self, edition, state, seed, now_ms):
        self.edition = edition
        self.state = state
        self.seed = seed
        self.now_ms = now_ms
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
            offers=tuple(o for o in self.state.offers if o.expires_turn > turn),
            phase="await_jail_choice" if self.state.player(seat).jailed else "await_roll",
        )
        self.emit("turn_started", seat, turn)

    def finish(self):
        if len(self.state.active) <= 1:
            self.complete()
        elif self.state.current in self.state.retired:
            self.next_turn(self.state.current)
        else:
            self.set(phase="await_roll" if self.state.extra_roll else "end_turn", extra_roll=False)

    def next_turn(self, seat):
        if self.state.stop_after_turn:
            self.complete(express=True)
            return
        order = self.state.order
        next_seat = next(
            order[(order.index(seat) + i) % len(order)]
            for i in range(1, len(order) + 1)
            if order[(order.index(seat) + i) % len(order)] in self.state.active
        )
        self.start_turn(next_seat, integer(self.state.turn + 1))

    def complete(self, *, express=False):
        self.set(
            phase="completed",
            extra_roll=False,
            doubles=0,
            obligations=(),
            continuation=None,
            auction=None,
            estate_queue=(),
            estate_debts=(),
            offers=(),
            penalty_resume_phase=None,
        )
        self.set(
            result_kind="express" if express else "classic",
            result=_wealth_ranking(self.edition, self.state)
            if express
            else final_ranking(self.edition, self.state),
        )
        self.emit("game_completed", self.state.winner or self.state.current, self.state.winner)

    def open_estate_auction(self):
        cell = self.state.estate_queue[0]
        auction = m.start_auction(self.state, cell, self.now_ms)
        self.set(phase="auction", auction=auction, auction_seq=auction.id)
        self.emit("auction_requested", self.state.current, cell, auction.id, auction.deadline_ms)

    def bankrupt(self, seat):
        debt = self.state.obligations[0]
        require(debt.debtor == seat, "ILLEGAL_ACTION")
        change, fees, cells = e.bankrupt_estate(
            self.edition, self.state.economy, seat, debt.creditor, debt.amount
        )
        self.change(change)
        held = self.state.player(seat).held
        if debt.creditor is not None:
            self.player_set(debt.creditor, held=self.state.player(debt.creditor).held + held)
        else:
            for card in held:
                deck, _ = self.card(card)
                pile = next(p for p in self.state.piles if p.id == deck.id)
                self.pile_set(deck.id, pile.cards + (card,))
        self.player_set(seat, held=(), jailed=False, attempts=0)
        pending = tuple(d for d in self.state.obligations[1:] if seat not in (d.debtor, d.creditor))
        if fees:
            pending = (Obligation(debt.creditor, None, fees, "mortgage_fee"),) + pending
        self.set(
            retired=self.state.retired + (seat,),
            obligations=(),
            continuation=None,
            penalty_resume_phase=None,
            offers=tuple(o for o in self.state.offers if seat not in (o.sender, o.recipient)),
        )
        if seat == self.state.current:
            self.set(extra_roll=False, doubles=0)
        self.emit("bankrupt", seat, debt.creditor, debt.amount, fees)
        # No point auctioning a bank estate once a sole survivor is established.
        # If incoming fees remain, settle them first; cascading insolvency may yield no winner.
        if debt.creditor is None and cells and len(self.state.active) > 1:
            self.set(estate_queue=cells, estate_debts=pending)
            self.open_estate_auction()
        else:
            self.pay(pending, "finish")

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
        order = self.state.active
        others = order[order.index(seat) + 1 :] + order[: order.index(seat)]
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
            if debt.reason == "counter":
                change = e._commit(
                    self.edition,
                    self.state.economy,
                    "counter_penalty",
                    debt.debtor,
                    deltas={debt.debtor: -debt.amount},
                )
            elif debt.creditor is None:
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
        elif continuation == "counter_resume":
            self.set(phase=self.state.penalty_resume_phase, penalty_resume_phase=None)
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
            self.next_turn(seat)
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
            cell = self.edition.cells[self.state.player(seat).position].id
            auction = m.start_auction(self.state, cell, self.now_ms)
            self.set(phase="auction", auction=auction, auction_seq=auction.id)
            self.emit("auction_requested", seat, cell, auction.id, auction.deadline_ms)
        elif action == "auction_bid":
            auction = m.bid(
                self.edition,
                self.state,
                seat,
                payload["amount"],
                self.now_ms,
                cell_id=payload.get("cell_id"),
            )
            self.set(auction=auction)
            self.emit("auction_bid", seat, auction.id, auction.bid, auction.deadline_ms)
        elif action == "auction_pass":
            auction = m.pass_bid(self.edition, self.state, seat, self.now_ms)
            self.set(auction=auction)
            self.emit("auction_passed", seat, auction.id)
        elif action == "trade_propose":
            self.state = m.propose(self.edition, self.state, seat, payload)
        elif action in {"trade_cancel", "trade_decline"}:
            offer = m.get_offer(
                self.state, payload["offer_id"], seat, sender=action == "trade_cancel"
            )
            self.set(offers=tuple(o for o in self.state.offers if o.id != offer.id))
        elif action == "trade_accept":
            offer, change, players = m.accept(self.edition, self.state, seat, payload["offer_id"])
            self.change(change)
            self.set(
                players=players, offers=tuple(o for o in self.state.offers if o.id != offer.id)
            )
            self.emit(
                "trade_completed",
                seat,
                offer.id,
                offer.sender,
                offer.give.cash,
                offer.receive.cash,
                len(offer.give.assets),
                len(offer.receive.assets),
                len(offer.give.cards),
                len(offer.receive.cards),
            )
        elif action == "declare_bankruptcy":
            self.bankrupt(seat)
        elif action == "liquidate_group":
            self.change(
                e.liquidate_group(self.edition, self.state.economy, seat, payload["cell_id"])
            )
        elif action == "build":
            auction = m.request_build(
                self.edition, self.state, seat, payload["cell_id"], self.now_ms
            )
            if auction is None:
                self.change(e.build(self.edition, self.state.economy, seat, payload["cell_id"]))
            else:
                self.set(phase="auction", auction=auction, auction_seq=auction.id)
                self.emit(
                    "building_auction_requested",
                    seat,
                    auction.cell,
                    auction.kind,
                    auction.id,
                    auction.bid,
                    auction.deadline_ms,
                )
        elif action == "redeem":
            self.change(e.redeem(self.edition, self.state.economy, seat, payload["cell_id"]))
        elif action == "debt_pay":
            self.pay(self.state.obligations, self.state.continuation)
        elif action == "mortgage":
            self.change(e.mortgage(self.edition, self.state.economy, seat, payload["cell_id"]))
        elif action == "sell_building":
            self.change(e.sell_building(self.edition, self.state.economy, seat, payload["cell_id"]))


def liquidation_capacity(edition, state, seat):
    """Maximum guaranteed bank cash, excluding speculative offers or auctions."""
    assets = tuple(a for a in state.economy.assets if a.owner == seat)
    return state.economy.account(seat).cash + sum(
        e.liquidation_proceeds(edition, state.economy, a)
        + (0 if a.mortgaged else e.mortgage_value(edition, state.economy, a.cell))
        for a in assets
    )


def property_actions(edition, state, seat):
    actions = set()
    cash = m.available(state, seat)
    for asset in state.economy.assets:
        if asset.owner != seat:
            continue
        cell = edition.cell(asset.cell)
        group = (
            tuple(state.economy.asset(c.id) for c in edition.group(cell.group))
            if cell.group
            else (asset,)
        )
        if asset.mortgaged:
            if cash >= e.ratio(
                e.mortgage_value(edition, state.economy, asset.cell), 11, 10, round_up=True
            ):
                actions.add("redeem")
        elif not any(a.level for a in group) and cell.price * state.economy.policy.multiplier >= 2:
            actions.add("mortgage")
        if asset.level:
            actions.add("liquidate_group")
            if asset.level == max(a.level for a in group) and (
                asset.level < 5 or state.economy.ordinary >= 4
            ):
                actions.add("sell_building")
        if cell.kind == "property" and all(a.owner == seat and not a.mortgaged for a in group):
            if asset.level == min(a.level for a in group) and asset.level < 5:
                stock = state.economy.final if asset.level == 4 else state.economy.ordinary
                if stock and cash >= scale(cell.build_cost, state.economy.policy.multiplier):
                    actions.add("build")
    return tuple(sorted(actions))


def final_ranking(edition, state):
    """Classic final result, historical seats preserved; latest retirement ranks higher."""
    active = tuple((s, 1, e.net_worth(edition, state.economy, s)) for s in state.active)
    return active + tuple(
        (s, len(active) + i + 1, 0) for i, s in enumerate(reversed(state.retired))
    )


def asset_ranking(edition, state):
    """Candidate express ranking at a settled boundary; ties share competition rank.

    The clock/termination checkpoint decides when this may become a final result.
    """
    validate_state(edition, state)
    require(
        state.phase == "end_turn" and not state.obligations and not state.auction,
        "UNSETTLED_RESULT",
    )
    return _wealth_ranking(edition, state)


def _wealth_ranking(edition, state):
    values = sorted(
        ((seat, e.net_worth(edition, state.economy, seat)) for seat in state.active),
        key=lambda entry: -entry[1],
    )
    rows = []
    previous = None
    rank = 0
    for index, (seat, value) in enumerate(values, 1):
        if value != previous:
            rank = index
        rows.append((seat, rank, value))
        previous = value
    rows.extend(
        (seat, len(values) + index, 0) for index, seat in enumerate(reversed(state.retired), 1)
    )
    return tuple(rows)


def request_express_finish(edition, state):
    """Trusted clock signal. Never a client action; no unresolved settlement is skipped."""
    validate_state(edition, state)
    require(
        state.phase not in {"initial_order", "completed"} and not state.stop_after_turn,
        "INVALID_EXPRESS_FINISH",
    )
    return finish_express_boundary(edition, replace(state, stop_after_turn=True))


def finish_express_boundary(edition, state):
    validate_state(edition, state)
    if state.phase != "end_turn" or not state.stop_after_turn:
        return Transition(state)
    runner = _Resolution(edition, state, "express_finish", 0)
    runner.complete(express=True)
    return Transition(validate_state(edition, runner.state), events=tuple(runner.events))


def assess_counter(edition, state, seat):
    """Trusted clock effect, never a legal player action or a forced turn."""
    validate_state(edition, state)
    phase = state.phase
    require(
        phase
        in {"await_roll", "await_jail_choice", "purchase_choice", "end_turn", "debt_resolution"},
        "INVALID_COUNTER_TARGET",
    )
    target = state.obligations[0].debtor if phase == "debt_resolution" else state.current
    require(seat == target and seat in state.active, "INVALID_COUNTER_TARGET")
    amount = scale(50, state.economy.policy.multiplier)
    runner = _Resolution(edition, state, "counter_expiry", 0)
    runner.emit("counter_penalty", seat, amount)
    debt = Obligation(seat, None, amount, "counter")
    if phase == "debt_resolution":
        # Original creditor has priority; the fine is immediately behind that debt.
        require(
            not any(d.reason == "counter" and d.debtor == seat for d in state.obligations),
            "COUNTER_ALREADY_PENDING",
        )
        runner.set(obligations=state.obligations[:1] + (debt,) + state.obligations[1:])
        runner.emit("debt_opened", seat, None, amount, "counter")
    elif state.economy.account(seat).cash >= amount:
        runner.change(
            e._commit(edition, state.economy, "counter_penalty", seat, deltas={seat: -amount})
        )
        runner.emit("paid", seat, None, amount, "counter")
    else:
        runner.set(
            phase="debt_resolution",
            obligations=(debt,),
            continuation="counter_resume",
            penalty_resume_phase=phase,
        )
        runner.emit("debt_opened", seat, None, amount, "counter")
    return Transition(
        validate_state(edition, runner.state), tuple(runner.pages), tuple(runner.events)
    )
