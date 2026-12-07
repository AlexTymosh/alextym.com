"""Real composition and catalogue gate; run with the complete SamePlace host."""

import json
from pathlib import Path

import pytest
from sameplace.activities.availability import decide
from sameplace.activities.catalogue import project
from sameplace.activities.catalogue_models import EntryPolicy, RoomActivities
from sameplace.activities.module_catalog import MODULES, installed_games
from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.activities.registry import Access, module_ref
from sameplace.games.oligarch.editions.zaporizhzhia import edition
from sameplace.games.oligarch_activity.registration import default_config, oligarch_registration
from sameplace.games.registration import production_configuration
from sameplace.rooms.game_storage_metrics import GAMES, GameStorageMetrics
from sameplace.rooms.store import MemoryStore

ROOT = Path(__file__).resolve().parent


def test_production_defaults_match_frontend_fixture():
    expected = json.loads((ROOT / "oligarch-rules.fixture.json").read_text("utf-8"))["default"]
    assert default_config() == expected
    ed = edition()
    assert (ed.initial_cash, ed.salary, ed.jail_fee) == (1500, 200, 50)
    assert expected["edition_digest"] == ed.digest


@pytest.mark.parametrize("count", range(2, 7))
def test_real_production_registration_starts_builtin_edition(count):
    entry = oligarch_registration()
    assert not entry.test_only and entry.available_for_new
    module = entry.module
    seats = tuple(f"seat_{i}" for i in range(count))
    cfg = default_config()
    assert module.validate_config(cfg, seats) == cfg
    initial = module.create_state(cfg, seats, "registration")
    started = module.start(initial, CommandContext(Viewer("spectator"), 1_000_000, "registration"))
    view = module.project(started.state, Viewer("player", seats[0]))
    assert len(view["board_layout"]["cells"]) == 40
    assert all(p["cash"] == 150_000 for p in view["players"])
    for invalid in ({**cfg, "edition_digest": "0" * 64}, {**cfg, "multiplier": True}):
        with pytest.raises(ActivityError, match="INVALID_CONFIG"):
            module.validate_config(invalid, seats)


def test_catalogue_default_blocks_launch_even_when_room_opts_in():
    spec = MODULES["oligarch"]
    store = MemoryStore()
    row = next(r for r in store.run(project)["items"] if r["id"] == "oligarch")
    assert row["implemented"] is True
    assert (row["publication"], row["availability"], row["licensing"]) == (
        "coming_soon",
        "room_opt_in",
        "free",
    )
    assert not row["can_launch"]
    decision = decide(
        spec, EntryPolicy(), RoomActivities(included=["oligarch"]), active_member=True
    )
    assert decision.reason == "not_published" and not decision.access.allows_new()
    registry, _ = production_configuration()
    ref = module_ref(oligarch_registration().module.manifest())
    assert registry.resolve_saved(ref).manifest().module_id == "oligarch"
    with pytest.raises(ActivityError, match="ACTIVITY_NOT_FOUND"):
        registry.activate(ref, decision.access)
    assert (
        registry.activate(ref, Access(True, True, True, False)).manifest().module_id == "oligarch"
    )
    published = EntryPolicy(publication="published")
    assert not decide(spec, published, RoomActivities(), active_member=True).access.allows_new()
    assert not decide(spec, published, RoomActivities(included=["oligarch"])).access.allows_new()


def test_metric_labels_derive_from_static_registration():
    assert "oligarch" in GAMES and set(GAMES) == set(installed_games())
    metrics = GameStorageMetrics()
    raw = metrics.payload().decode("ascii")
    lines = [line for line in raw.splitlines() if 'game="oligarch"' in line]
    assert len(lines) == 40
    assert all(line.endswith(" 0") for line in lines)
