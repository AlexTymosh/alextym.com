"""Pure market rules for property auctions and private two-party offers.

No transport, clocks, identities or database operations are obtained here. Time and
actor are trusted inputs from the enclosing game transition / future ActivityHost.
"""

from dataclasses import dataclass, replace

from . import economy as e
from .money import integer, ratio, require

OFFER_TURNS = 3
MAX_ASSETS = 16
MAX_CARDS = 8
TRADE_PHASES = frozenset(
    {"await_roll", "await_jail_choice", "purchase_choice", "end_turn", "debt_resolution"}
)


@dataclass(frozen=True, slots=True)
class Auction:
    id: int
    cell: str
    deadline_ms: int
    passed: tuple[str, ...] = ()
    leader: str | None = None
    bid: int = 0
    kind: str = "property"
    resume_phase: str | None = None


@dataclass(frozen=True, slots=True)
class Item:
    cell: str
    mortgaged: bool
    redeem: bool = False


@dataclass(frozen=True, slots=True)
class Bundle:
    cash: int = 0
    assets: tuple[Item, ...] = ()
    cards: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class Offer:
    id: int
    sender: str
    recipient: str
    give: Bundle
    receive: Bundle
    expires_turn: int


def available(state, seat):
    cash = state.economy.account(seat).cash
    if state.auction is not None and state.auction.leader == seat:
        cash -= state.auction.bid
    return integer(cash)


def minimum_bid(state):
    auction = state.auction
    require(auction is not None, "NO_AUCTION")
    return auction.bid + state.economy.policy.multiplier


def auction_actions(edition, state, seat):
    auction = state.auction
    if auction is None or seat not in state.active or seat in auction.passed:
        return ()
    # The leader may increase its own offer only by outbidding a different leader.
    if seat == auction.leader:
        return ()
    actions = ()
    if auction.kind == "property":
        can_bid = available(state, seat) >= minimum_bid(state)
    else:
        can_bid = bool(build_targets(edition, state, seat, auction.kind, minimum_bid(state)))
    if can_bid:
        actions += ("auction_bid",)
    return actions + ("auction_pass",)


def start_auction(state, cell, now_ms):
    require(state.auction is None, "AUCTION_ALREADY_OPEN")
    return Auction(
        integer(state.auction_seq + 1, 1),
        cell,
        integer(integer(now_ms) + state.auction_ms),
    )


def bid(edition, state, seat, amount, now_ms, *, cell_id=None):
    auction = state.auction
    require("auction_bid" in auction_actions(edition, state, seat), "ILLEGAL_ACTION")
    require(
        auction.deadline_ms - state.auction_ms <= integer(now_ms) < auction.deadline_ms,
        "AUCTION_EXPIRED",
    )
    integer(amount, minimum_bid(state))
    require(amount % state.economy.policy.multiplier == 0, "INVALID_BID_STEP")
    require(amount <= available(state, seat), "INSUFFICIENT_CASH")
    if auction.kind == "property":
        require(cell_id is None, "INVALID_PAYLOAD")
    else:
        require(
            cell_id in build_targets(edition, state, seat, auction.kind, amount),
            "INVALID_BUILD_TARGET",
        )
        require(
            amount >= e.scale(edition.cell(cell_id).build_cost, state.economy.policy.multiplier),
            "BID_BELOW_BUILD_PRICE",
        )
    return replace(
        auction,
        leader=seat,
        bid=amount,
        cell=cell_id or auction.cell,
        deadline_ms=integer(now_ms + state.auction_ms),
    )


def pass_bid(edition, state, seat, now_ms):
    require("auction_pass" in auction_actions(edition, state, seat), "ILLEGAL_ACTION")
    require(
        state.auction.deadline_ms - state.auction_ms <= integer(now_ms) < state.auction.deadline_ms,
        "AUCTION_EXPIRED",
    )
    return replace(state.auction, passed=state.auction.passed + (seat,))


def settle_auction(edition, state):
    auction = state.auction
    require(auction is not None and auction.leader is not None, "NO_WINNING_BID")
    if auction.kind != "property":
        return e.build(
            edition, state.economy, auction.leader, auction.cell, auction_price=auction.bid
        )
    asset = state.economy.asset(auction.cell)
    require(asset.owner is None, "ASSET_OWNED")
    require(state.economy.account(auction.leader).cash >= auction.bid, "INSUFFICIENT_CASH")
    return e._commit(
        edition,
        state.economy,
        "auction_purchase",
        auction.leader,
        deltas={auction.leader: -auction.bid},
        assets=(replace(asset, owner=auction.leader),),
    )


def decode_bundle(payload):
    require(type(payload) is dict and set(payload) == {"cash", "assets", "cards"}, "INVALID_BUNDLE")
    require(
        type(payload["assets"]) is list and len(payload["assets"]) <= MAX_ASSETS, "INVALID_BUNDLE"
    )
    require(type(payload["cards"]) is list and len(payload["cards"]) <= MAX_CARDS, "INVALID_BUNDLE")
    assets = []
    for item in payload["assets"]:
        require(
            type(item) is dict and set(item) == {"cell", "mortgaged", "redeem"}, "INVALID_BUNDLE"
        )
        assets.append(Item(item["cell"], item["mortgaged"], item["redeem"]))
    result = Bundle(integer(payload["cash"]), tuple(assets), tuple(payload["cards"]))
    return result


def validate_bundle(edition, bundle):
    require(isinstance(bundle, Bundle), "INVALID_BUNDLE")
    integer(bundle.cash)
    require(type(bundle.assets) is tuple and len(bundle.assets) <= MAX_ASSETS, "INVALID_BUNDLE")
    require(type(bundle.cards) is tuple and len(bundle.cards) <= MAX_CARDS, "INVALID_BUNDLE")
    cells = set()
    for item in bundle.assets:
        require(isinstance(item, Item) and isinstance(item.cell, str), "INVALID_BUNDLE")
        require(type(item.mortgaged) is bool and type(item.redeem) is bool, "INVALID_BUNDLE")
        require(not item.redeem or item.mortgaged, "INVALID_BUNDLE")
        require(item.cell not in cells and edition.cell(item.cell).price > 0, "INVALID_BUNDLE")
        cells.add(item.cell)
    release = {card.id for deck in edition.decks for card in deck.cards if card.effect == "release"}
    require(all(isinstance(c, str) and c in release for c in bundle.cards), "INVALID_BUNDLE")
    require(len(set(bundle.cards)) == len(bundle.cards), "INVALID_BUNDLE")


def validate_offer(edition, state, offer):
    require(isinstance(offer, Offer), "INVALID_OFFER")
    integer(offer.id, 1, state.offer_seq)
    require(offer.sender in state.active and offer.recipient in state.active, "INVALID_OFFER")
    require(offer.sender != offer.recipient, "INVALID_OFFER")
    integer(offer.expires_turn, state.turn + 1, state.turn + OFFER_TURNS)
    validate_bundle(edition, offer.give)
    validate_bundle(edition, offer.receive)
    require(len(offer.give.assets) + len(offer.receive.assets) <= 12, "OFFER_ASSET_LIMIT")
    require(len(offer.give.cards) + len(offer.receive.cards) <= MAX_CARDS, "OFFER_CARD_LIMIT")
    require(offer.give != Bundle() or offer.receive != Bundle(), "EMPTY_OFFER")
    require(
        not ({a.cell for a in offer.give.assets} & {a.cell for a in offer.receive.assets}),
        "INVALID_OFFER",
    )
    require(not (set(offer.give.cards) & set(offer.receive.cards)), "INVALID_OFFER")


def validate_state(edition, state):
    integer(state.auction_ms, 1000, 120000)
    integer(state.auction_seq)
    integer(state.offer_seq)
    require((state.phase == "auction") == (state.auction is not None), "INVALID_AUCTION")
    if state.auction is not None:
        auction = state.auction
        require(isinstance(auction, Auction), "INVALID_AUCTION")
        integer(auction.id, 1, state.auction_seq)
        require(auction.id == state.auction_seq, "INVALID_AUCTION")
        integer(auction.deadline_ms, state.auction_ms)
        require(auction.kind in {"property", "ordinary", "final"}, "INVALID_AUCTION")
        if auction.kind == "property":
            require(auction.resume_phase is None, "INVALID_AUCTION")
            require(
                auction.cell
                == (
                    state.estate_queue[0]
                    if state.estate_queue
                    else edition.cells[state.player(state.current).position].id
                ),
                "INVALID_AUCTION",
            )
            require(state.economy.asset(auction.cell).owner is None, "INVALID_AUCTION")
        else:
            require(
                not state.estate_queue
                and auction.resume_phase in TRADE_PHASES - {"debt_resolution"},
                "INVALID_AUCTION",
            )
            require(auction.leader is not None, "INVALID_AUCTION")
            require(
                auction.cell
                in build_targets(
                    edition, state, auction.leader, auction.kind, auction.bid, reserved=True
                ),
                "INVALID_AUCTION",
            )
            require(
                auction.bid
                >= e.scale(edition.cell(auction.cell).build_cost, state.economy.policy.multiplier),
                "INVALID_AUCTION",
            )
            require(
                (state.economy.ordinary if auction.kind == "ordinary" else state.economy.final)
                == 1,
                "INVALID_AUCTION",
            )
        require(
            type(auction.passed) is tuple and len(set(auction.passed)) == len(auction.passed),
            "INVALID_AUCTION",
        )
        require(set(auction.passed) <= set(state.active), "INVALID_AUCTION")
        integer(auction.bid)
        require((auction.leader is None) == (auction.bid == 0), "INVALID_AUCTION")
        if auction.leader is not None:
            require(
                auction.leader in state.active and auction.leader not in auction.passed,
                "INVALID_AUCTION",
            )
            require(auction.bid % state.economy.policy.multiplier == 0, "INVALID_AUCTION")
            available(state, auction.leader)
    require(
        type(state.offers) is tuple
        and len(state.offers) <= len(state.active) * (len(state.active) - 1),
        "INVALID_OFFER",
    )
    require(not state.offers or state.phase != "initial_order", "INVALID_OFFER")
    for offer in state.offers:
        validate_offer(edition, state, offer)
    require(len({offer.id for offer in state.offers}) == len(state.offers), "INVALID_OFFER")
    require(
        len({(o.sender, o.recipient) for o in state.offers}) == len(state.offers), "INVALID_OFFER"
    )


def pair_allowed(state, sender, recipient):
    if sender == recipient or sender not in state.active or recipient not in state.active:
        return False
    if state.phase == "debt_resolution":
        return state.obligations[0].debtor in (sender, recipient)
    return state.phase in TRADE_PHASES


def trade_actions(state, seat):
    if seat not in state.active or state.phase not in TRADE_PHASES:
        return ()
    actions = []
    if any(pair_allowed(state, seat, other) for other in state.active):
        actions.append("trade_propose")
    if any(o.sender == seat for o in state.offers):
        actions.append("trade_cancel")
    incoming = tuple(o for o in state.offers if o.recipient == seat)
    if incoming:
        actions.append("trade_decline")
    if any(pair_allowed(state, o.sender, seat) for o in incoming):
        actions.append("trade_accept")
    return tuple(actions)


def private_offers(state, seat):
    """Only participants of an offer can receive its details, never a public event."""
    if seat not in state.active:
        return ()
    return tuple(o for o in state.offers if seat in (o.sender, o.recipient))


def get_offer(state, offer_id, seat, *, sender):
    integer(offer_id, 1)
    offer = next((o for o in state.offers if o.id == offer_id), None)
    require(
        offer is not None and (offer.sender if sender else offer.recipient) == seat,
        "OFFER_UNAVAILABLE",
    )
    return offer


def _side(edition, state, giver, receiver, bundle):
    """Recheck actual ownership, exact pledge terms and card possession."""
    require(bundle.cash <= available(state, giver), "INSUFFICIENT_CASH")
    changes = []
    fee = 0
    for item in bundle.assets:
        cell, asset, group = e._owned(edition, state.economy, giver, item.cell)
        require(not any(a.level for a in group), "BUILT_GROUP_TRADE")
        require(asset.mortgaged == item.mortgaged, "MORTGAGE_CHANGED")
        require(cell.price > 0, "UNKNOWN_ASSET")
        if item.mortgaged:
            principal = e.mortgage_value(edition, state.economy, item.cell)
            fee += ratio(principal, 11 if item.redeem else 1, 10, round_up=True)
        changes.append(replace(asset, owner=receiver, mortgaged=item.mortgaged and not item.redeem))
    require(set(bundle.cards) <= set(state.player(giver).held), "CARD_NOT_HELD")
    return tuple(changes), integer(fee)


def trade_terms(edition, state, offer):
    validate_offer(edition, state, offer)
    require(pair_allowed(state, offer.sender, offer.recipient), "TRADE_PHASE")
    a, b = offer.sender, offer.recipient
    outgoing, fee_b = _side(edition, state, a, b, offer.give)
    incoming, fee_a = _side(edition, state, b, a, offer.receive)
    delta_a = offer.receive.cash - offer.give.cash - fee_a
    delta_b = offer.give.cash - offer.receive.cash - fee_b
    integer(state.economy.account(a).cash + delta_a)
    integer(state.economy.account(b).cash + delta_b)
    if state.phase == "debt_resolution":
        debtor = state.obligations[0].debtor
        require((delta_a if debtor == a else delta_b) > 0, "DEBT_TRADE_MUST_RAISE_CASH")
    details = e.TradeDetails(
        offer.id,
        state.turn,
        b,
        offer.give.cash,
        offer.receive.cash,
        fee_a,
        fee_b,
        offer.give.cards,
        offer.receive.cards,
    )
    return outgoing + incoming, {a: delta_a, b: delta_b}, details


def propose(edition, state, sender, payload):
    require(
        type(payload) is dict and set(payload) == {"recipient", "give", "receive", "counter_id"},
        "INVALID_PAYLOAD",
    )
    recipient = payload["recipient"]
    require(isinstance(recipient, str) and pair_allowed(state, sender, recipient), "TRADE_PHASE")
    counter = payload["counter_id"]
    previous = None
    if counter is not None:
        previous = get_offer(state, counter, sender, sender=False)
        require(previous.sender == recipient, "OFFER_UNAVAILABLE")
    offer = Offer(
        integer(state.offer_seq + 1, 1),
        sender,
        recipient,
        decode_bundle(payload["give"]),
        decode_bundle(payload["receive"]),
        integer(state.turn + OFFER_TURNS, 1),
    )
    # A proposal is not an escrow or a transfer. It must be valid now, and acceptance
    # repeats every check against current state; stale offers fail without mutation.
    trial = replace(state, offer_seq=offer.id)
    trade_terms(edition, trial, offer)
    kept = tuple(
        o for o in state.offers if (o.sender, o.recipient) != (sender, recipient) and o != previous
    )
    return replace(trial, offers=kept + (offer,))


def accept(edition, state, seat, offer_id):
    offer = get_offer(state, offer_id, seat, sender=False)
    changes, deltas, details = trade_terms(edition, state, offer)
    result = e._commit(
        edition, state.economy, "trade", offer.sender, deltas=deltas, assets=changes, trade=details
    )
    held_a = state.player(offer.sender).held
    held_b = state.player(offer.recipient).held
    players = tuple(
        replace(p, held=tuple(c for c in held_a if c not in offer.give.cards) + offer.receive.cards)
        if p.seat == offer.sender
        else replace(
            p, held=tuple(c for c in held_b if c not in offer.receive.cards) + offer.give.cards
        )
        if p.seat == offer.recipient
        else p
        for p in state.players
    )
    return offer, result, players


def build_targets(edition, state, seat, kind, amount=0, *, reserved=False):
    """All eligible target properties for the last unit, including jailed players."""
    if seat not in state.active:
        return ()
    cash = state.economy.account(seat).cash if reserved else available(state, seat)
    result = []
    stock = state.economy.ordinary if kind == "ordinary" else state.economy.final
    if not stock:
        return ()
    for asset in state.economy.assets:
        cell = edition.cell(asset.cell)
        if cell.kind != "property" or asset.owner != seat or asset.mortgaged:
            continue
        if (kind == "ordinary" and asset.level >= 4) or (kind == "final" and asset.level != 4):
            continue
        group = tuple(state.economy.asset(c.id) for c in edition.group(cell.group))
        if not all(a.owner == seat and not a.mortgaged for a in group):
            continue
        if asset.level != min(a.level for a in group):
            continue
        if cash >= max(amount, e.scale(cell.build_cost, state.economy.policy.multiplier)):
            result.append(asset.cell)
    return tuple(result)


def request_build(edition, state, seat, cell_id, now_ms):
    """Start a last-unit auction only when a different seat can legally compete."""
    asset = state.economy.asset(cell_id)
    kind = "final" if asset.level == 4 else "ordinary"
    require(cell_id in build_targets(edition, state, seat, kind), "INVALID_BUILD_TARGET")
    stock = state.economy.final if kind == "final" else state.economy.ordinary
    price = e.scale(edition.cell(cell_id).build_cost, state.economy.policy.multiplier)
    if stock != 1 or not any(
        build_targets(edition, state, other, kind, price + state.economy.policy.multiplier)
        for other in state.active
        if other != seat
    ):
        return None
    return Auction(
        integer(state.auction_seq + 1, 1),
        cell_id,
        integer(now_ms + state.auction_ms),
        leader=seat,
        bid=price,
        kind=kind,
        resume_phase=state.phase,
    )
