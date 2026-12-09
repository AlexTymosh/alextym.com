"""Adversarial valid edition and projection sizes; synthetic, not city balance."""

import json
from dataclasses import asdict, replace
from itertools import permutations

from oligarch_fixtures import zaporizhzhia
from sameplace.activities.ports import Viewer
from sameplace.activities.registry import module_ref
from sameplace.contracts.activity_runtime import AuthorizedView, bounded_json
from sameplace.games.oligarch.domain import economy, edition, market
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch_activity import codec

from test_oligarch_activity import context, module_for, running
from test_oligarch_bankruptcy import debt_state
from test_oligarch_market import bundle, item
from test_oligarch_turns import active, buy


def long_id(value):
    return value.ljust(48, "x")


def large_edition():
    decks = tuple(
        edition.Deck(
            long_id(f"deck_{i}"),
            tuple(edition.Card(long_id(f"card_{i}_{j}"), "release") for j in range(64)),
        )
        for i in range(4)
    )
    cells = (
        edition.Cell(long_id("start"), "start"),
        edition.Cell(long_id("jail"), "jail_visit"),
        edition.Cell(long_id("go_jail"), "go_to_jail"),
        edition.Cell(long_id("rest"), "rest"),
        edition.Cell(long_id("transport"), "transport", price=100, rents=(25,)),
        edition.Cell(long_id("utility"), "utility", price=100, rents=(4,)),
        *(edition.Cell(long_id(f"draw_{i}"), "deck", deck=d.id) for i, d in enumerate(decks)),
        *(
            edition.Cell(
                long_id(f"property_{i}"),
                "property",
                long_id(f"group_{i // 5}"),
                100,
                50,
                (2, 10, 30, 90, 160, 250),
            )
            for i in range(70)
        ),
    )
    return edition.validate(
        edition.Edition(long_id("extreme_fixture"), 1, cells, decks, initial_cash=100_000)
    )


def assigned():
    ed = large_edition()
    seats = tuple(long_id(f"player_{i}") for i in range(6))
    game = active(ed, seats=seats, seat=seats[0])
    cards = tuple(c.id for d in ed.decks for c in d.cards)
    held = (cards[20:], *(cards[4 * i : 4 * i + 4] for i in range(5)))
    game = replace(
        game,
        players=tuple(replace(p, held=h) for p, h in zip(game.players, held, strict=True)),
        piles=tuple(replace(p, cards=()) for p in game.piles),
    )
    owned = tuple(a.cell for a in game.economy.assets)
    pages = []
    ledger = game.economy
    for i, cell in enumerate(owned):
        owner = seats[1 + i // 6] if i < 30 else seats[0]
        change = economy.buy(ed, ledger, owner, cell)
        ledger = change.state
        pages.extend(change.pages)
    return ed, seats, replace(game, economy=ledger), pages


def reconstruct_offers(projection):
    """Example lossless client decode; command input continues to use cell IDs."""
    assert projection["offer_assets_format"] == "asset_index_v1"
    result = []
    for offer in projection["offers"]:
        restored = dict(offer)
        for side in ("give", "receive"):
            restored[side] = dict(offer[side])
            restored[side]["assets"] = [
                {
                    "cell": projection["assets"][index]["cell"],
                    "mortgaged": pledged,
                    "redeem": redeem,
                }
                for index, pledged, redeem in offer[side]["assets"]
            ]
        result.append(restored)
    return result


def assert_offers(projection, game, seat):
    expected = json.loads(codec.canonical([asdict(o) for o in market.private_offers(game, seat)]))
    assert reconstruct_offers(projection) == expected


def text_bytes(value):
    # The SDK budget is text bytes (keys + string values), not encoded JSON bytes.
    if isinstance(value, dict):
        return sum(len(k.encode("utf-8")) + text_bytes(v) for k, v in value.items())
    if isinstance(value, list):
        return sum(text_bytes(item) for item in value)
    return len(value.encode("utf-8")) if isinstance(value, str) else 0


def append_pages(pages, transition):
    for page in transition.notebook_pages:
        pages.append(
            economy.Page(page["offset"], tuple(codec.decode_entry(r) for r in page["rows"]))
        )


def propose(module, state, game, sender, recipient):
    def side(seat):
        cells = [item(a.cell) for a in game.economy.assets if a.owner == seat][:6]
        return bundle(assets=cells, cards=game.player(seat).held[:4])

    change = module.apply_command(
        state,
        "trade_propose",
        {
            "recipient": recipient,
            "give": side(sender),
            "receive": side(recipient),
            "counter_id": None,
        },
        context(sender),
    )
    assert not change.notebook_pages and not change.events
    return change.state


def test_max_board_cards_history_and_private_offers_fit_authorized_views():
    ed, seats, game, pages = assigned()
    assert len(ed.cells) == 80 and sum(len(d.cards) for d in ed.decks) == 256
    module = module_for(ed)
    catalog = codec.EditionCatalog([ed])
    state = running(ed, game)
    # Fill live tail with large accepted trades before opening the full offer graph.
    for _ in range(39):
        state = propose(module, state, game, seats[0], seats[1])
        game = codec.unpack(catalog, state)[1].game
        change = module.apply_command(
            state, "trade_accept", {"offer_id": game.offer_seq}, context(seats[1])
        )
        append_pages(pages, change)
        state = change.state
        game = codec.unpack(catalog, state)[1].game
    assert len(game.economy.journal) == 47
    # All 30 directed pairs; full 12 assets and eight cards per offer.
    for sender, recipient in permutations(seats, 2):
        state = propose(module, state, game, sender, recipient)
    restored = codec.unpack(catalog, state)[1].game
    assert len(restored.offers) == 30
    assert reconcile(ed, restored.economy, pages)
    max_view = max_text = 0
    for i, seat in enumerate(seats):
        projection = module.project(state, Viewer("player", seat))
        bounded_json(projection, max_nodes=4096, max_text=32768)
        assert len(projection["offers"]) == 10
        assert_offers(projection, restored, seat)
        max_view = max(max_view, codec.size(projection))
        max_text = max(max_text, text_bytes(projection))
        AuthorizedView.model_validate(
            {
                "activity_id": "a" * 32,
                "module": module_ref(module.manifest()).model_dump(),
                "revision": 1,
                "lifecycle": "running",
                "role": "player",
                "viewer_seat_id": seat,
                "controller_generation": 1,
                "seats": [
                    {
                        "seat_id": s,
                        "order": j,
                        "participant_id": f"{j + 1:032x}",
                        "controller": "human",
                    }
                    for j, s in enumerate(seats)
                ],
                "actions": [
                    {"action": a} for a in module.legal_actions(state, Viewer("player", seat))
                ],
                "view": projection,
            }
        )
        assert projection["held"] == list(restored.player(seats[i]).held)
    public = module.project(state, Viewer("spectator", spectator_mode="public_board"))
    assert not {"held", "offers", "offer_assets_format"} & public.keys()
    assert codec.size(state) <= codec.MAX_STATE_BYTES
    print(f"extreme offers: state={codec.size(state)}, view={max_view}, text={max_text}, offers=30")


def test_compact_offer_preserves_original_mortgage_terms_after_state_changes():
    ed = zaporizhzhia()
    game = buy(active(ed), ed, "alice", "c1")
    ledger = economy.mortgage(ed, game.economy, "alice", "c1").state
    game = replace(game, economy=ledger)
    module = module_for(ed)
    result = module.apply_command(
        running(ed, game),
        "trade_propose",
        {
            "recipient": "bob",
            "give": bundle(assets=[item("c1", mortgaged=True, redeem=True)]),
            "receive": bundle(money=100),
            "counter_id": None,
        },
        context("alice"),
    )
    # An existing offer may become stale; do not derive terms from current ownership/pledge.
    redeemed = module.apply_command(result.state, "redeem", {"cell_id": "c1"}, context("alice"))
    restored = codec.unpack(codec.EditionCatalog([ed]), redeemed.state)[1].game
    projection = module.project(redeemed.state, Viewer("player", "bob"))
    assert_offers(projection, restored, "bob")
    terms = reconstruct_offers(projection)[0]["give"]["assets"][0]
    assert terms == {"cell": "c1", "mortgaged": True, "redeem": True}
    assert not restored.economy.asset("c1").mortgaged


def test_large_estate_archive_and_roundtrip():
    ed, seats, game, pages = assigned()
    debtor, creditor = seats[:2]
    game = debt_state(ed, game, debtor=debtor, creditor=creditor, amount=100_000_000)
    module = module_for(ed)
    change = module.apply_command(running(ed, game), "declare_bankruptcy", {}, context(debtor))
    restored = codec.unpack(codec.EditionCatalog([ed]), change.state)[1].game
    assert restored.retired == (debtor,)
    assert len(restored.player(creditor).held) == 240
    assert all(a.owner != debtor for a in restored.economy.assets)
    assert len(restored.economy.journal[-1].assets) == 42
    append_pages(pages, change)
    assert reconcile(ed, restored.economy, pages)
    assert codec.size(change.state) <= codec.MAX_STATE_BYTES
    view = module.project_notebook_page(
        change.state, Viewer("player", creditor), restored.economy.count - 1
    )
    assert len(view["rows"][0]["assets"]) == 42
    print(f"extreme estate: state={codec.size(change.state)}, estate_view={codec.size(view)}")
