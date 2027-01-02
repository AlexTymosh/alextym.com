"""Cross-layer catalogue gates and rollback-compatible policy validation."""

import json
import re
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sameplace.activities.availability import decide
from sameplace.activities.catalogue import CatalogueService, access_for, project
from sameplace.activities.catalogue_models import CatalogueChange, EntryPolicy, RoomActivities
from sameplace.activities.module_catalog import MAX_ACTIVITIES, MODULES, SPECS, installed_games
from sameplace.activities.registry import Access
from sameplace.games.registration import production_configuration
from sameplace.rooms.game_storage_metrics import GAMES
from sameplace.rooms.models import Actor
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import MemoryStore

ROOT = Path(__file__).resolve().parents[1]
ALLOWED = Access(True, True, True, False)


def test_installed_catalogue_registry_frontend_translations_and_metric_labels_match():
    registry, _ = production_configuration()
    manifests = registry.catalogue(lambda _: ALLOWED)
    expected = {spec.module_id for spec in SPECS if spec.implemented}
    assert {manifest.module_id for manifest in manifests} == expected
    source = (ROOT / "frontend/src/activities/client-adapters.tsx").read_text("utf-8")
    adapters = dict(
        (module_id, (version, loader))
        for module_id, version, loader in re.findall(
            r'^  (\w+):\{moduleVersion:"([^"]+)",loaderKey:"([^"]+)"', source, re.M
        )
    )
    assert set(adapters) == expected
    messages = json.loads((ROOT / "frontend/src/i18n/messages.ru.json").read_text("utf-8"))
    for spec in SPECS:
        assert messages.get(spec.label) and messages.get(spec.description_key)
        if spec.module_id != "preferans":
            assert spec.default_publication == "coming_soon"
    for manifest in manifests:
        assert adapters[manifest.module_id] == (manifest.module_version, manifest.ui_entrypoint_key)
        assert messages.get(manifest.display_name_key)
    assert set(GAMES) == set(installed_games())
    assert len(GAMES) <= MAX_ACTIVITIES


def test_platform_publication_updates_existing_room_and_launch_menu_without_grants():
    store = MemoryStore()
    catalogue = CatalogueService(store)
    owner = Actor(uid="owner", platform_owner=True)
    registry, access = production_configuration()
    room = {"status": "active", "owner_uid": owner.uid, "members": {"guest": {"status": "active"}}}
    games = set(installed_games())

    def menus(unit):
        items = project(unit, room)["items"]
        manifests = registry.catalogue(lambda ref: access(unit, room, "guest", ref))
        available = {item["id"] for item in items if item["can_launch"]}
        assert available == {m.module_id for m in manifests}
        return available

    def publish(game, **policy):
        catalogue.change(
            owner,
            CatalogueChange(
                request_id=uuid4().hex,
                revision=catalogue.read(owner)["revision"],
                activity=game,
                policy=EntryPolicy(publication="published", availability="global", **policy),
            ),
        )

    for game in games:
        publish(game)
    assert store.run(menus) == games
    room["activities"] = {"inherit_global": False}
    assert store.run(menus) == set()
    room["activities"] = {"excluded": ["oligarch"]}
    assert store.run(menus) == games - {"oligarch"}
    publish("battle_of_captains", licensing="paid")
    assert store.run(menus) == games - {"oligarch", "battle_of_captains"}
    publish("battle_of_captains", licensing="free")
    assert store.run(menus) == games - {"oligarch"}


@pytest.mark.parametrize("publication", ["published", "coming_soon", "disabled"])
@pytest.mark.parametrize("availability", ["global", "room_opt_in"])
@pytest.mark.parametrize("licensing", ["free", "paid"])
@pytest.mark.parametrize("selection", [{}, {"included": ["domino"]}, {"excluded": ["domino"]}])
@pytest.mark.parametrize("owner_grant", [False, True])
def test_shared_policy_matrix(publication, availability, licensing, selection, owner_grant):
    policy = EntryPolicy(publication=publication, availability=availability, licensing=licensing)
    settings = RoomActivities.model_validate(selection)
    verdict = decide(
        MODULES["domino"], policy, settings, active_member=True, owner_grant=owner_grant
    )
    entitled = licensing == "free" or owner_grant
    enabled = "domino" not in settings.excluded and (
        "domino" in settings.included or settings.inherit_global and availability == "global"
    )
    assert verdict.enabled == enabled
    assert verdict.access.permits() == entitled
    assert verdict.access.allows_new() == (publication == "published" and enabled and entitled)
    assert (verdict.reason == "available") == verdict.access.allows_new()
    denied = decide(MODULES["domino"], policy, settings, owner_grant=owner_grant)
    assert not denied.access.permits()


def test_retained_only_decoder_keeps_history_but_not_new_sessions():
    spec = replace(MODULES["domino"], factory=None, retained_factories=(lambda: None,))
    verdict = decide(
        spec,
        EntryPolicy(publication="published", availability="global"),
        RoomActivities(),
        active_member=True,
    )
    assert verdict.access.permits() and not verdict.access.allows_new()


def test_unknown_activity_ids_do_not_break_reads_or_allow_new_selections():
    old = RoomActivities(included=["future_game"])
    assert not old.known_selection()
    assert old.known_selection(old)
    assert RoomActivities(included=["domino", "future_game"]).known_selection(old)
    assert not RoomActivities(included=["future_game", "another_unknown"]).known_selection(old)
    with pytest.raises(ValidationError):
        RoomActivities(included=["../unsafe"])
    with pytest.raises(ValidationError):
        RoomActivities(included=[f"g_{i}" for i in range(MAX_ACTIVITIES + 1)])
    with pytest.raises(ValidationError):
        RoomActivities(included=["domino"], excluded=["domino"])
    store = MemoryStore()
    actor = Actor(uid="owner", platform_owner=True)
    for id_ in ("future_game", "chess"):
        with pytest.raises(RoomError):
            CatalogueService(store).change(
                actor,
                CatalogueChange(
                    request_id=uuid4().hex,
                    revision=0,
                    activity=id_,
                    policy=EntryPolicy(publication="published"),
                ),
            )
    assert store.run(project)["revision"] == 0
    assert not store.run(
        lambda unit: access_for(unit, {}, actor.uid, SimpleNamespace(module_id="future_game"))
    ).permits()
