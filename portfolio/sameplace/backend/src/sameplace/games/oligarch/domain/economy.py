"""Immutable economic transitions; phase and actor authorization belong to the future game layer."""

from dataclasses import dataclass, replace

from .edition import ASSET_KINDS, identifier, validate
from .money import MAX_SAFE, integer, ratio, require, scale

PAGE_SIZE = 32
RETAIN = 16


@dataclass(frozen=True, slots=True)
class Policy:
    # Explicit candidate rules, pending approval of R01/R02.
    multiplier: int
    full_group_with_mortgage: bool
    count_mortgaged_network: bool


@dataclass(frozen=True, slots=True)
class Account:
    seat: str
    cash: int


@dataclass(frozen=True, slots=True)
class Asset:
    cell: str
    owner: str | None = None
    level: int = 0
    mortgaged: bool = False


@dataclass(frozen=True, slots=True)
class Posting:
    seat: str
    before: int
    after: int


@dataclass(frozen=True, slots=True)
class AssetChange:
    before: Asset
    after: Asset


@dataclass(frozen=True, slots=True)
class TradeDetails:
    """Final public terms only; never store unaccepted negotiations in the ledger."""

    offer_id: int
    turn: int
    recipient: str
    cash_given: int
    cash_received: int
    fee_sender: int
    fee_recipient: int
    cards_given: tuple[str, ...]
    cards_received: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class Entry:
    id: int
    kind: str
    actor: str
    postings: tuple[Posting, ...]
    # Bank cash is unbounded; its signed delta balances every entry.
    bank_delta: int
    assets: tuple[AssetChange, ...]
    stock_before: tuple[int, int]
    stock_after: tuple[int, int]
    trade: TradeDetails | None = None


@dataclass(frozen=True, slots=True)
class Page:
    offset: int
    rows: tuple[Entry, ...]


@dataclass(frozen=True, slots=True)
class State:
    edition_hash: str
    policy: Policy
    accounts: tuple[Account, ...]
    assets: tuple[Asset, ...]
    ordinary: int
    final: int
    archived: int = 0
    journal: tuple[Entry, ...] = ()

    def account(self, seat):
        for item in self.accounts:
            if item.seat == seat:
                return item
        require(False, "UNKNOWN_SEAT")

    def asset(self, cell_id):
        for item in self.assets:
            if item.cell == cell_id:
                return item
        require(False, "UNKNOWN_ASSET")

    @property
    def count(self):
        return self.archived + len(self.journal)


@dataclass(frozen=True, slots=True)
class Change:
    state: State
    pages: tuple[Page, ...] = ()


def create(edition, seats, policy):
    validate(edition)
    require(isinstance(policy, Policy))
    cash = scale(edition.initial_cash, policy.multiplier)
    require(type(seats) is tuple and 2 <= len(seats) <= 6)
    require(len({identifier(seat) for seat in seats}) == len(seats))
    state = State(
        edition.digest,
        policy,
        tuple(Account(seat, cash) for seat in seats),
        tuple(Asset(cell.id) for cell in edition.cells if cell.kind in ASSET_KINDS),
        edition.ordinary_stock,
        edition.final_stock,
    )
    return validate_state(edition, state)


def validate_state(edition, state):
    require(isinstance(state, State) and state.edition_hash == edition.digest, "EDITION_MISMATCH")
    require(isinstance(state.policy, Policy))
    scale(1, state.policy.multiplier)
    require(type(state.policy.full_group_with_mortgage) is bool)
    require(type(state.policy.count_mortgaged_network) is bool)
    require(type(state.accounts) is tuple and 2 <= len(state.accounts) <= 6)
    require(all(isinstance(a, Account) for a in state.accounts))
    seats = {identifier(a.seat) for a in state.accounts}
    require(len(seats) == len(state.accounts))
    for account in state.accounts:
        integer(account.cash)
    # Reserve room for signed ledger totals in the portable JSON safe-integer range.
    integer(sum(a.cash for a in state.accounts))
    require(type(state.assets) is tuple and all(isinstance(a, Asset) for a in state.assets))
    require(
        tuple(a.cell for a in state.assets)
        == tuple(c.id for c in edition.cells if c.kind in ASSET_KINDS)
    )
    for asset in state.assets:
        require(asset.owner is None or asset.owner in seats)
        integer(asset.level, 0, 5)
        require(type(asset.mortgaged) is bool)
        require(asset.owner is not None or (asset.level == 0 and not asset.mortgaged))
        require(
            not asset.level or (edition.cell(asset.cell).kind == "property" and not asset.mortgaged)
        )
    for group in {c.group for c in edition.cells if c.kind == "property"}:
        members = tuple(state.asset(c.id) for c in edition.group(group))
        levels = [a.level for a in members]
        if max(levels):
            require(len({a.owner for a in members}) == 1 and members[0].owner is not None)
            require(not any(a.mortgaged for a in members) and max(levels) - min(levels) <= 1)
    integer(state.ordinary, 0, edition.ordinary_stock)
    integer(state.final, 0, edition.final_stock)
    require(
        state.ordinary + sum(a.level for a in state.assets if a.level < 5) == edition.ordinary_stock
    )
    require(state.final + sum(a.level == 5 for a in state.assets) == edition.final_stock)
    integer(state.archived)
    require(state.archived % PAGE_SIZE == 0 and type(state.journal) is tuple)
    require(len(state.journal) < PAGE_SIZE + RETAIN)
    integer(state.count)
    require(
        all(
            isinstance(row, Entry) and row.id == state.archived + i + 1
            for i, row in enumerate(state.journal)
        )
    )
    for row in state.journal:
        validate_trade_entry(row, seats)
    return state


def validate_trade_entry(row, seats):
    """Check the accounting evidence of a completed exchange (not card replay)."""
    details = row.trade
    require((row.kind == "trade") == (details is not None), "INVALID_TRADE_ENTRY")
    if details is None:
        return
    require(isinstance(details, TradeDetails), "INVALID_TRADE_ENTRY")
    integer(details.offer_id, 1)
    integer(details.turn, 1)
    a, b = row.actor, details.recipient
    require(a in seats and b in seats and a != b, "INVALID_TRADE_ENTRY")
    for value in (
        details.cash_given,
        details.cash_received,
        details.fee_sender,
        details.fee_recipient,
    ):
        integer(value)
    require(type(details.cards_given) is tuple and type(details.cards_received) is tuple)
    cards = details.cards_given + details.cards_received
    require(len(cards) <= 8 and all(isinstance(c, str) for c in cards))
    require(len(set(cards)) == len(cards), "INVALID_TRADE_ENTRY")
    deltas = {p.seat: p.after - p.before for p in row.postings}
    require(len(deltas) == len(row.postings) and set(deltas) <= {a, b}, "INVALID_TRADE_ENTRY")
    require(
        deltas.get(a, 0) == details.cash_received - details.cash_given - details.fee_sender,
        "INVALID_TRADE_ENTRY",
    )
    require(
        deltas.get(b, 0) == details.cash_given - details.cash_received - details.fee_recipient,
        "INVALID_TRADE_ENTRY",
    )
    require(row.bank_delta == details.fee_sender + details.fee_recipient, "INVALID_TRADE_ENTRY")
    require(row.stock_before == row.stock_after and len(row.assets) <= 12, "INVALID_TRADE_ENTRY")
    for change in row.assets:
        require(
            {change.before.owner, change.after.owner} == {a, b}
            and change.before.level == change.after.level == 0,
            "INVALID_TRADE_ENTRY",
        )
        require(not change.after.mortgaged or change.before.mortgaged, "INVALID_TRADE_ENTRY")


def _commit(
    edition, state, kind, actor, *, deltas=None, assets=(), ordinary=0, final=0, trade=None
):
    validate_state(edition, state)
    state.account(actor)
    deltas = {} if deltas is None else deltas
    require(set(deltas) <= {a.seat for a in state.accounts})
    updated = tuple(
        replace(a, cash=integer(a.cash + deltas.get(a.seat, 0))) for a in state.accounts
    )
    changes = {a.cell: a for a in assets}
    require(len(changes) == len(assets) and set(changes) <= {a.cell for a in state.assets})
    new_assets = tuple(changes.get(a.cell, a) for a in state.assets)
    postings = tuple(
        Posting(a.seat, a.cash, b.cash)
        for a, b in zip(state.accounts, updated, strict=True)
        if a.cash != b.cash
    )
    bank_delta = integer(-sum(p.after - p.before for p in postings), -MAX_SAFE, MAX_SAFE)
    row = Entry(
        integer(state.count + 1),
        kind,
        actor,
        postings,
        bank_delta,
        tuple(AssetChange(a, b) for a, b in zip(state.assets, new_assets, strict=True) if a != b),
        (state.ordinary, state.final),
        (state.ordinary + ordinary, state.final + final),
        trade,
    )
    tail = state.journal + (row,)
    pages = ()
    cursor = state.archived
    if len(tail) >= PAGE_SIZE + RETAIN:
        pages = (Page(cursor, tail[:PAGE_SIZE]),)
        cursor += PAGE_SIZE
        tail = tail[PAGE_SIZE:]
    out = replace(
        state,
        accounts=updated,
        assets=new_assets,
        ordinary=row.stock_after[0],
        final=row.stock_after[1],
        archived=cursor,
        journal=tail,
    )
    return Change(validate_state(edition, out), pages)


def bank_payment(edition, state, seat, amount, *, credit):
    """Trusted settlement primitive only; not a client action. Debt handled in later checkpoint."""
    integer(amount, 1)
    require(type(credit) is bool)
    if not credit:
        require(state.account(seat).cash >= amount, "INSUFFICIENT_CASH")
    return _commit(
        edition,
        state,
        "bank_credit" if credit else "bank_debit",
        seat,
        deltas={seat: amount if credit else -amount},
    )


def transfer(edition, state, payer, recipient, amount):
    """Trusted settlement of an already authorized payable amount."""
    integer(amount, 1)
    require(payer != recipient, "SELF_TRANSFER")
    state.account(recipient)
    require(state.account(payer).cash >= amount, "INSUFFICIENT_CASH")
    return _commit(edition, state, "transfer", payer, deltas={payer: -amount, recipient: amount})


def buy(edition, state, seat, cell_id):
    asset = state.asset(cell_id)
    require(asset.owner is None, "ASSET_OWNED")
    price = scale(edition.cell(cell_id).price, state.policy.multiplier)
    require(state.account(seat).cash >= price, "INSUFFICIENT_CASH")
    return _commit(
        edition,
        state,
        "purchase",
        seat,
        deltas={seat: -price},
        assets=(replace(asset, owner=seat),),
    )


def _owned(edition, state, seat, cell_id):
    validate_state(edition, state)
    state.account(seat)
    cell, asset = edition.cell(cell_id), state.asset(cell_id)
    require(asset.owner == seat, "NOT_OWNER")
    group = tuple(state.asset(c.id) for c in edition.group(cell.group)) if cell.group else (asset,)
    return cell, asset, group


def rent(edition, state, visitor, cell_id, *, dice_total=None):
    validate_state(edition, state)
    state.account(visitor)
    cell, asset = edition.cell(cell_id), state.asset(cell_id)
    if asset.owner in (None, visitor) or asset.mortgaged:
        return 0
    if cell.kind == "property":
        base = cell.rents[asset.level]
        members = tuple(state.asset(c.id) for c in edition.group(cell.group))
        complete = all(a.owner == asset.owner for a in members)
        if (
            asset.level == 0
            and complete
            and (state.policy.full_group_with_mortgage or not any(a.mortgaged for a in members))
        ):
            base *= 2
        # base multiplication may exceed the single tariff bound but remains safe.
        return integer(base * state.policy.multiplier)
    count = sum(
        a.owner == asset.owner
        and edition.cell(a.cell).kind == cell.kind
        and (state.policy.count_mortgaged_network or not a.mortgaged)
        for a in state.assets
    )
    base = cell.rents[count - 1]
    if cell.kind == "utility":
        base *= integer(dice_total, 2, 12)
    return integer(base * state.policy.multiplier)


def build(edition, state, seat, cell_id, *, auction_price=None):
    cell, asset, group = _owned(edition, state, seat, cell_id)
    require(
        cell.kind == "property" and all(a.owner == seat and not a.mortgaged for a in group),
        "INCOMPLETE_GROUP",
    )
    require(asset.level == min(a.level for a in group) and asset.level < 5, "UNEVEN_BUILD")
    price = scale(cell.build_cost, state.policy.multiplier)
    if auction_price is not None:
        price = integer(auction_price, price)
    require(state.account(seat).cash >= price, "INSUFFICIENT_CASH")
    if asset.level == 4:
        require(state.final > 0, "BUILDING_UNAVAILABLE")
        ordinary, final = 4, -1
    else:
        require(state.ordinary > 0, "BUILDING_UNAVAILABLE")
        ordinary, final = -1, 0
    # The future auction coordinator must authorize scarce stock allocation first.
    return _commit(
        edition,
        state,
        "build" if auction_price is None else "auction_build",
        seat,
        deltas={seat: -price},
        assets=(replace(asset, level=asset.level + 1),),
        ordinary=ordinary,
        final=final,
    )


def sell_building(edition, state, seat, cell_id):
    cell, asset, group = _owned(edition, state, seat, cell_id)
    require(
        cell.kind == "property" and asset.level > 0 and asset.level == max(a.level for a in group),
        "UNEVEN_SALE",
    )
    if asset.level == 5:
        # R03 whole-group liquidation is intentionally not implemented in this checkpoint.
        require(state.ordinary >= 4, "ORDINARY_STOCK_REQUIRED")
        ordinary, final = -4, 1
    else:
        ordinary, final = 1, 0
    proceeds = ratio(scale(cell.build_cost, state.policy.multiplier), 1, 2, round_up=False)
    return _commit(
        edition,
        state,
        "sell_building",
        seat,
        deltas={seat: proceeds},
        assets=(replace(asset, level=asset.level - 1),),
        ordinary=ordinary,
        final=final,
    )


def mortgage_value(edition, state, cell_id):
    validate_state(edition, state)
    state.asset(cell_id)
    return ratio(scale(edition.cell(cell_id).price, state.policy.multiplier), 1, 2, round_up=False)


def mortgage(edition, state, seat, cell_id):
    _, asset, group = _owned(edition, state, seat, cell_id)
    require(not asset.mortgaged and not any(a.level for a in group), "MORTGAGE_FORBIDDEN")
    return _commit(
        edition,
        state,
        "mortgage",
        seat,
        deltas={seat: mortgage_value(edition, state, cell_id)},
        assets=(replace(asset, mortgaged=True),),
    )


def redeem(edition, state, seat, cell_id):
    _, asset, _ = _owned(edition, state, seat, cell_id)
    require(asset.mortgaged, "NOT_MORTGAGED")
    principal = mortgage_value(edition, state, cell_id)
    price = ratio(principal, 11, 10, round_up=True)
    require(state.account(seat).cash >= price, "INSUFFICIENT_CASH")
    return _commit(
        edition,
        state,
        "redeem",
        seat,
        deltas={seat: -price},
        assets=(replace(asset, mortgaged=False),),
    )


def liquidation_proceeds(edition, state, asset):
    """Candidate R03: each nominal building unit sells at its rounded half price."""
    price = scale(edition.cell(asset.cell).build_cost, state.policy.multiplier)
    return integer(asset.level * ratio(price, 1, 2, round_up=False))


def liquidate_group(edition, state, seat, cell_id):
    """Explicit whole-group sale, including final buildings without needing four houses."""
    cell, _, group = _owned(edition, state, seat, cell_id)
    require(cell.kind == "property" and all(a.owner == seat for a in group), "INCOMPLETE_GROUP")
    require(any(a.level for a in group), "NO_BUILDINGS")
    return _commit(
        edition,
        state,
        "liquidate_group",
        seat,
        deltas={seat: sum(liquidation_proceeds(edition, state, a) for a in group)},
        assets=tuple(replace(a, level=0) for a in group),
        ordinary=sum(a.level for a in group if a.level < 5),
        final=sum(a.level == 5 for a in group),
    )


def net_worth(edition, state, seat):
    """Candidate ranking: nominal property/build cost less mortgage redemption cost."""
    state.account(seat)
    value = state.account(seat).cash
    for asset in state.assets:
        if asset.owner != seat:
            continue
        cell = edition.cell(asset.cell)
        value += scale(cell.price, state.policy.multiplier)
        value += asset.level * scale(cell.build_cost, state.policy.multiplier)
        if asset.mortgaged:
            value -= ratio(mortgage_value(edition, state, asset.cell), 11, 10, round_up=True)
    return integer(value, -MAX_SAFE, MAX_SAFE)


def bankrupt_estate(edition, state, debtor, creditor, debt_amount):
    """Settle an explicitly confirmed insolvency. Returns state/pages and incoming fees.

    A bank estate becomes free and unmortgaged. A player estate retains mortgages;
    the game layer resolves the new owner's mandatory interest as a separate debt.
    """
    validate_state(edition, state)
    integer(debt_amount, 1)
    require(creditor != debtor, "SELF_TRANSFER")
    if creditor is not None:
        state.account(creditor)
    assets = tuple(a for a in state.assets if a.owner == debtor)
    cash = state.account(debtor).cash
    proceeds = sum(liquidation_proceeds(edition, state, a) for a in assets)
    total = integer(cash + proceeds)
    # Bankruptcy is not an escape from a payable obligation. Maximum legal bank
    # liquidation includes mortgage proceeds on every still unpledged asset.
    capacity = total + sum(
        mortgage_value(edition, state, a.cell) for a in assets if not a.mortgaged
    )
    require(capacity < debt_amount, "SOLVENT_ESTATE")
    changes = tuple(
        replace(a, owner=creditor, level=0, mortgaged=a.mortgaged if creditor else False)
        for a in assets
    )
    deltas = {debtor: -cash}
    if creditor is not None:
        deltas[creditor] = total
    result = _commit(
        edition,
        state,
        "bankruptcy",
        debtor,
        deltas=deltas,
        assets=changes,
        ordinary=sum(a.level for a in assets if a.level < 5),
        final=sum(a.level == 5 for a in assets),
    )
    fees = sum(
        ratio(mortgage_value(edition, state, a.cell), 1, 10, round_up=True)
        for a in assets
        if a.mortgaged and creditor is not None
    )
    return result, integer(fees), tuple(a.cell for a in assets)
