"""Exercise the actual adapter wire format and bounded SDK projections."""

import json
from dataclasses import replace

import pytest
from pydantic import JsonValue, TypeAdapter
from sameplace.activities.ports import ActivityError, Viewer
from sameplace.contracts.activity_runtime import bounded_json
from sameplace.games.oligarch.domain import economy, edition
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch_activity import codec

from oligarch_fixtures import zaporizhzhia
from test_oligarch_activity import context, module_for, running
from test_oligarch_market import bundle, item
from test_oligarch_turns import active, buy


def long_id(value):
    return value.ljust(48, "x")


@pytest.fixture(scope="module")
def history():
    base = zaporizhzhia()
    cells = tuple(replace(c, id=long_id(c.id)) for c in base.cells)
    decks = tuple(
        replace(
            d,
            cards=tuple(
                replace(c, target=long_id(c.target)) if c.effect == "move" else c for c in d.cards
            ),
        )
        for d in base.decks
    )
    ed = edition.validate(replace(base, cells=cells, decks=decks, initial_cash=100_000))
    seats = tuple(long_id(f"player_{i}") for i in range(6))
    game = active(ed, seats=seats, seat=seats[0])
    owned = tuple(c.id for c in cells if c.kind == "property")[:12]
    for n, cell in enumerate(owned):
        game = buy(game, ed, seats[n // 6], cell)
    module = module_for(ed)
    state = running(ed, game)
    pages = []
    largest_state = largest_page = 0
    validator = TypeAdapter(dict[str, JsonValue])
    for n in range(120):
        a, b = seats[:2]
        first, second = (owned[:6], owned[6:]) if n % 2 == 0 else (owned[6:], owned[:6])
        proposal = module.apply_command(
            state,
            "trade_propose",
            {
                "recipient": b,
                "give": bundle(assets=[item(c) for c in first]),
                "receive": bundle(assets=[item(c) for c in second]),
                "counter_id": None,
            },
            context(a),
        )
        result = module.apply_command(
            proposal.state, "trade_accept", {"offer_id": n + 1}, context(b)
        )
        state = result.state
        for snapshot in (proposal.state, state):
            validator.validate_python(snapshot, strict=True)
            bounded_json(snapshot, max_nodes=16384, max_text=codec.MAX_STATE_BYTES)
            largest_state = max(largest_state, codec.size(snapshot))
            assert codec.size(snapshot) <= codec.MAX_STATE_BYTES
        for page in result.notebook_pages:
            body = {"rows": page["rows"]}
            validator.validate_python(body, strict=True)
            bounded_json(body, max_nodes=8192, max_text=codec.MAX_PAGE_BYTES)
            largest_page = max(largest_page, codec.size(body))
            assert codec.size(body) <= codec.MAX_PAGE_BYTES
            pages.append(json.loads(codec.canonical(page)))
    restored = codec.unpack(codec.EditionCatalog([ed]), json.loads(codec.canonical(state)))[1]
    print(
        f"archive stress: state={largest_state} bytes; page={largest_page} bytes; rows={restored.game.economy.count}; pages={len(pages)}"
    )
    return ed, seats, module, state, restored, pages


def test_large_trades_reconcile_every_archived_row(history):
    ed, _, _, _, restored, pages = history
    archived = [
        economy.Page(p["offset"], tuple(codec.decode_entry(r) for r in p["rows"])) for p in pages
    ]
    assert restored.game.economy.count == 132
    assert restored.game.economy.archived == 96
    assert reconcile(ed, restored.game.economy, archived)
    assert len(restored.game.economy.journal) == 36


def test_large_rows_paginate_without_gaps_or_unbounded_reads(history):
    _, seats, module, state, restored, pages = history
    rows = [r for p in pages for r in p["rows"]]
    calls = []

    def read(offset, count):
        calls.append((offset, count))
        assert 0 < count <= 8
        assert (offset + count - 1) // 32 - offset // 32 <= 1
        return rows[offset : offset + count]

    offset = 0
    seen = []
    while offset is not None:
        before = len(calls)
        page = module.project_notebook_page(
            state, Viewer("player", seats[0]), offset, read_archived=read
        )
        bounded_json(page, max_nodes=4096, max_text=32768)
        assert len(calls) - before <= 1
        assert page["exact"] and page["total"] == restored.game.economy.count
        seen.extend(r["id"] for r in page["rows"])
        offset = page["next_offset"]
    assert seen == list(range(1, 133))
    before = len(calls)
    module.project_notebook_page(state, Viewer("player", seats[0]), 128, read_archived=read)
    assert len(calls) == before


@pytest.mark.parametrize("corruption", ["missing", "wrong_id", "invalid_json"])
def test_archive_read_fails_closed(history, corruption):
    _, seats, module, state, _, pages = history
    rows = [dict(r) for r in pages[0]["rows"][:8]]
    if corruption == "missing":
        rows.pop()
    elif corruption == "wrong_id":
        rows[0]["id"] += 1
    else:
        rows[0]["entry_json"] = "not json"
    with pytest.raises(ActivityError, match="ACTIVITY_STATE_UNAVAILABLE"):
        module.project_notebook_page(
            state, Viewer("player", seats[0]), 0, read_archived=lambda offset, count: rows
        )
