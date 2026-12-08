"""Contract tests against real Activity SDK types and registry, not ActivityHost."""

from dataclasses import replace
import json

import pytest
from oligarch_fixtures import country, zaporizhzhia
from pydantic import JsonValue, TypeAdapter
from test_oligarch_market import bundle
from test_oligarch_turns import SEATS, active, seed_for, throw

from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.activities.registry import Access, Registry, module_ref
from sameplace.contracts.activity_runtime import AuthorizedView, bounded_json
from sameplace.games.oligarch.domain import clocks, economy
from sameplace.games.oligarch_activity import codec
from sameplace.games.oligarch_activity.registration import test_registration as registration

WALL = 1000000
SERVER = Viewer("spectator", spectator_mode="social_only")


def module_for(ed):
    return registration(codec.EditionCatalog([ed])).module


def config(ed, **overrides):
    return {
        "edition_id": ed.id,
        "edition_version": ed.version,
        "edition_digest": ed.digest,
        "multiplier": 100,
        "full_group_with_mortgage": True,
        "count_mortgaged_network": True,
        "auction_ms": 15000,
        "express_ms": None,
        **overrides,
    }


def context(seat, now=WALL, seed="test", remaining=None):
    return CommandContext(Viewer("player", seat, remaining_ms=remaining), now, seed, remaining)


def running(ed, game=None, *, express=None):
    return codec.pack(
        ed,
        clocks.attach(
            ed, game if game is not None else active(ed), now_ms=WALL, express_ms=express
        ),
        started=True,
    )


def test_registration_cannot_activate_or_enter_production_catalogue():
    ed = zaporizhzhia()
    entry = registration(codec.EditionCatalog([ed]))
    assert entry.test_only and not entry.available_for_new
    kwargs = {"trusted_loaders": frozenset({"oligarch_classic"})}
    with pytest.raises(ActivityError, match="TEST_MODULE_FORBIDDEN"):
        Registry((entry,), **kwargs)
    registry = Registry((entry,), test_mode=True, **kwargs)
    ref = module_ref(entry.module.manifest())
    access = Access(True, True, True, True)
    assert registry.resolve_saved(ref) is entry.module
    assert registry.catalogue(lambda _: access) == registry.saved_catalogue(lambda _: access) == ()
    with pytest.raises(ActivityError, match="ACTIVITY_NOT_FOUND"):
        registry.activate(ref, access)


@pytest.mark.parametrize("factory", [zaporizhzhia, country])
@pytest.mark.parametrize("count", range(2, 7))
def test_lifecycle_and_actual_sdk_envelope(factory, count):
    ed = factory()
    module = module_for(ed)
    seats = tuple(f"seat_{i}" for i in range(count))
    initial = module.create_state(config(ed), seats, "setup")
    assert module.legal_actions(initial, Viewer("player", seats[0])) == ()
    started = module.start(initial, CommandContext(SERVER, WALL, "setup"))
    assert started.remaining_ms is None
    assert module.decode(json.loads(codec.canonical(started.state)), 1) == started.state
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        module.start(started.state, CommandContext(SERVER, WALL, "setup"))
    assert module.legal_actions(started.state, Viewer("player", seats[0])) == ("order_roll",)
    result = module.apply_command(started.state, "order_roll", {}, context(seats[0]))
    assert result.events and all(event.audience == "public" for event in result.events)
    assert not result.notebook_pages
    viewer = Viewer("player", seats[0])
    view = module.project(result.state, viewer)
    envelope = AuthorizedView.model_validate(
        {
            "activity_id": "a" * 32,
            "module": module_ref(module.manifest()).model_dump(),
            "revision": 2,
            "lifecycle": "running",
            "role": "player",
            "viewer_seat_id": seats[0],
            "controller_generation": 1,
            "seats": [
                {
                    "seat_id": seat,
                    "order": i,
                    "participant_id": f"{i + 1:032x}",
                    "controller": "human",
                }
                for i, seat in enumerate(seats)
            ],
            "actions": [{"action": a} for a in module.legal_actions(result.state, viewer)],
            "view": view,
        }
    )
    assert envelope.view["edition"]["digest"] == ed.digest
    assert "data" not in envelope.view and "piles" not in envelope.view
    TypeAdapter(dict[str, JsonValue]).validate_python(result.state, strict=True)
    bounded_json(result.state, max_nodes=16384, max_text=262144)


@pytest.mark.parametrize(
    "override",
    [
        {"multiplier": True},
        {"edition_version": 2},
        {"edition_digest": "0" * 64},
        {"express_ms": 999},
        {"auction_ms": 999},
        {"full_group_with_mortgage": 1},
        {"script": "arbitrary"},
    ],
)
def test_invalid_configuration(override):
    ed = zaporizhzhia()
    with pytest.raises(ActivityError, match="INVALID_CONFIG"):
        module_for(ed).validate_config(config(ed, **override), SEATS)


def test_private_proposal_and_spectator_permissions():
    ed = zaporizhzhia()
    module = module_for(ed)
    state = running(ed)
    result = module.apply_command(
        state,
        "trade_propose",
        {"recipient": "bob", "give": bundle(money=100), "receive": bundle(), "counter_id": None},
        context("alice"),
    )
    assert not result.events and not result.notebook_pages
    assert len(module.project(result.state, Viewer("player", "alice"))["offers"]) == 1
    assert len(module.project(result.state, Viewer("player", "bob"))["offers"]) == 1
    assert module.project(result.state, Viewer("player", "cara"))["offers"] == []
    public = module.project(result.state, Viewer("spectator", spectator_mode="public_board"))
    assert "offers" not in public and "held" not in public and "actions" not in public
    assert module.project(result.state, SERVER) == {}
    assert module.project(result.state, Viewer("game_master", organizer=True)) == {}
    assert module.legal_actions(result.state, SERVER) == ()
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        module.apply_command(result.state, "trade_accept", {"offer_id": 1}, context("cara"))
    accepted = module.apply_command(result.state, "trade_accept", {"offer_id": 1}, context("bob"))
    assert accepted.events[0].kind == "trade_completed"
    assert module.project(accepted.state, Viewer("player", "bob"))["offers"] == []
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        module.apply_command(accepted.state, "trade_accept", {"offer_id": 1}, context("bob"))
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        module.apply_command(state, "roll", {"seed": "client"}, context("alice"))


def test_clock_bridge_and_voluntary_pause_direct_contract():
    ed = zaporizhzhia()
    module = module_for(ed)
    state = running(ed)
    result = module.apply_command(state, "counter_start", {}, context("bob"))
    assert result.remaining_ms == 180000
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        module.apply_command(result.state, "roll", {}, context("alice", WALL + 1, remaining=180000))
    paused = module.pause(result.state, CommandContext(SERVER, WALL + 1000, "pause"))
    assert paused.remaining_ms == 179000
    assert module.legal_actions(paused.state, Viewer("player", "alice")) == ()
    resumed = module.resume(paused.state, CommandContext(SERVER, WALL + 1000000, "resume"))
    assert resumed.remaining_ms == 179000
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        module.on_deadline(resumed.state, CommandContext(SERVER, WALL + 1178999, "early"))
    due = module.on_deadline(resumed.state, CommandContext(SERVER, WALL + 1179000, "due"))
    assert due.remaining_ms is None
    players = module.project(due.state, Viewer("player", "alice"))["players"]
    assert players[0]["cash"] == 145000
    assert "counter_start" not in module.legal_actions(due.state, Viewer("player", "bob"))


def test_auction_and_express_result_direct_contract():
    ed = zaporizhzhia()
    module = module_for(ed)
    game = active(ed)
    state = running(ed, game)
    rolled = module.apply_command(state, "roll", {}, context("alice", seed=seed_for(game, (1, 2))))
    auction = module.apply_command(rolled.state, "decline_purchase", {}, context("alice"))
    assert auction.remaining_ms == 15000
    bid = module.apply_command(
        auction.state, "auction_bid", {"amount": 100}, context("bob", WALL + 1000, remaining=14000)
    )
    assert bid.remaining_ms == 15000
    settled = module.on_deadline(bid.state, CommandContext(SERVER, WALL + 16000, "expiry"))
    assert settled.remaining_ms is None
    assert (
        next(
            a
            for a in module.project(settled.state, Viewer("player", "alice"))["assets"]
            if a["cell"] == "c3"
        )["owner"]
        == "bob"
    )
    game = throw(ed, active(ed, position=17), (1, 2)).state
    assert game.phase == "end_turn"
    express = running(ed, game, express=1000)
    end = module.on_deadline(express, CommandContext(SERVER, WALL + 1000, "expiry"))
    assert end.result is not None and end.result["kind"] == "express"
    assert len(end.result["places"]) == 3
    assert end.remaining_ms is None


def test_archived_page_via_adapter_and_reader():
    ed = zaporizhzhia()
    module = module_for(ed)
    game = active(ed)
    ledger = game.economy
    for _ in range(47):
        change = economy.bank_payment(ed, ledger, "alice", 1, credit=True)
        ledger = change.state
        assert not change.pages
    state = running(ed, replace(game, economy=ledger))
    offer = module.apply_command(
        state,
        "trade_propose",
        {"recipient": "bob", "give": bundle(money=100), "receive": bundle(), "counter_id": None},
        context("alice"),
    )
    final = module.apply_command(offer.state, "trade_accept", {"offer_id": 1}, context("bob"))
    assert len(final.notebook_pages) == 1
    page = final.notebook_pages[0]
    assert page["offset"] == 0 and len(page["rows"]) == 32
    bounded_json({"rows": page["rows"]}, max_nodes=8192, max_text=192 * 1024)
    TypeAdapter(dict[str, JsonValue]).validate_python(page, strict=True)
    reader_calls = []

    def read_archived(offset, count):
        reader_calls.append((offset, count))
        return page["rows"][offset : offset + count]

    view = module.project_notebook_page(
        final.state, Viewer("player", "alice"), 31, read_archived=read_archived
    )
    assert [row["id"] for row in view["rows"]] == list(range(32, 40))
    assert view["total"] == 48 and view["next_offset"] == 39
    assert reader_calls == [(31, 1)]
    view = module.project_notebook_page(final.state, Viewer("player", "bob"), 47)
    assert view["rows"][0]["kind"] == "trade" and view["next_offset"] is None
    with pytest.raises(ActivityError, match="ACTIVITY_NOT_FOUND"):
        module.project_notebook_page(
            final.state,
            Viewer("spectator", spectator_mode="public_board"),
            0,
            read_archived=read_archived,
        )
    assert reader_calls == [(31, 1)]


def test_decode_version_and_error_redaction():
    ed = zaporizhzhia()
    module = module_for(ed)
    state = running(ed)
    with pytest.raises(ActivityError, match="ACTIVITY_VERSION_UNAVAILABLE"):
        module.decode(state, 2)
    with pytest.raises(ActivityError, match="INVALID_OLIGARCH_STATE"):
        module.decode({**state, "data": "private malicious payload"}, 1)
