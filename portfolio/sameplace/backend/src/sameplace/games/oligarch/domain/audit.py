"""Offline verification of an entire append-only financial history.

Never called on ordinary game commands. Archive storage belongs to the host adapter.
"""

from .economy import (
    PAGE_SIZE,
    Account,
    Asset,
    AssetChange,
    Entry,
    Page,
    Posting,
    create,
    validate_state,
    validate_trade_entry,
)
from .money import MAX_SAFE, integer, require


def reconcile(edition, state, pages):
    """Verify contiguous archive, balances, postings, ownership and inventory continuity."""
    validate_state(edition, state)
    baseline = create(edition, tuple(a.seat for a in state.accounts), state.policy)
    balances = {a.seat: a.cash for a in baseline.accounts}
    assets = {a.cell: a for a in baseline.assets}
    stock = (baseline.ordinary, baseline.final)
    cursor = 0
    for page in pages:
        require(isinstance(page, Page) and page.offset == cursor, "INVALID_ARCHIVE")
        require(type(page.rows) is tuple and len(page.rows) == PAGE_SIZE, "INVALID_ARCHIVE")
        for row in page.rows:
            cursor, stock = _replay(row, cursor, balances, assets, stock)
    require(cursor == state.archived, "INVALID_ARCHIVE")
    for row in state.journal:
        cursor, stock = _replay(row, cursor, balances, assets, stock)
    require(cursor == state.count, "INVALID_ARCHIVE")
    require(tuple(Account(seat, cash) for seat, cash in balances.items()) == state.accounts)
    require(tuple(assets.values()) == state.assets and stock == (state.ordinary, state.final))
    return True


def _replay(row, cursor, balances, assets, stock):
    require(isinstance(row, Entry) and row.id == cursor + 1 and row.actor in balances)
    integer(row.id, 1)
    validate_trade_entry(row, balances)
    integer(row.bank_delta, -MAX_SAFE, MAX_SAFE)
    require(
        row.stock_before == stock and type(row.stock_after) is tuple and len(row.stock_after) == 2
    )
    require(type(row.postings) is tuple and type(row.assets) is tuple)
    for n in row.stock_after:
        integer(n)
    seen = set()
    total = 0
    for posting in row.postings:
        require(isinstance(posting, Posting) and posting.seat not in seen)
        integer(posting.before)
        require(posting.seat in balances and balances[posting.seat] == posting.before)
        seen.add(posting.seat)
        balances[posting.seat] = integer(posting.after)
        total += posting.after - posting.before
    require(total + row.bank_delta == 0, "UNBALANCED_ENTRY")
    changed = set()
    for change in row.assets:
        require(isinstance(change, AssetChange) and isinstance(change.after, Asset))
        cell = change.after.cell
        require(cell in assets and cell not in changed and assets[cell] == change.before)
        changed.add(cell)
        assets[cell] = change.after
    return cursor + 1, row.stock_after
