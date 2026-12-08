"""Publication is persisted policy, not an individual deployment flag."""

from types import SimpleNamespace
from uuid import uuid4

from sameplace.activities.catalogue import CATALOGUE_KEY, CatalogueService, access_for, project
from sameplace.activities.catalogue_models import CatalogueChange, EntryPolicy
from sameplace.games.registration import production_configuration
from sameplace.rooms.models import Actor
from sameplace.rooms.store import MemoryStore

REF = SimpleNamespace(module_id="domino")
ROOM = {
    "id": "pilot",
    "status": "active",
    "owner_uid": "owner",
    "members": {"owner": {"status": "active"}, "guest": {"status": "active"}},
    "activities": {"included": ["domino"]},
}


def publish(store, revision=0, availability="room_opt_in", publication="published"):
    return CatalogueService(store).change(
        Actor(uid="owner", platform_owner=True),
        CatalogueChange(
            request_id=uuid4().hex,
            revision=revision,
            activity="domino",
            policy=EntryPolicy(publication=publication, availability=availability),
        ),
    )


def item(store, room):
    return next(
        x for x in store.run(lambda unit: project(unit, room))["items"] if x["id"] == "domino"
    )


def access(store, room=ROOM, uid="guest"):
    return store.run(lambda unit: access_for(unit, room, uid, REF))


def test_installed_but_not_published_and_old_env_has_no_effect(monkeypatch):
    monkeypatch.setenv("SAMEPLACE_DOMINO_PILOT_ENABLED", "false")
    store = MemoryStore()
    registry, check = production_configuration()
    assert item(store, ROOM)["implemented"]
    assert item(store, ROOM)["publication"] == "coming_soon"
    assert item(store, ROOM)["reason"] == "not_published"
    assert access(store).permits() and not access(store).allows_new()
    assert [
        m.module_id
        for m in registry.catalogue(lambda r: store.run(lambda u: check(u, ROOM, "guest", r)))
    ] == ["preferans"]
    publish(store)
    assert access(store).allows_new()
    assert {
        m.module_id
        for m in registry.catalogue(lambda r: store.run(lambda u: check(u, ROOM, "guest", r)))
    } == {
        "preferans",
        "domino",
    }


def test_room_opt_in_global_and_disable_preserve_saved_access():
    store = MemoryStore()
    publish(store)
    assert item(store, ROOM)["can_launch"] and access(store).allows_new()
    other = {**ROOM, "activities": {}}
    assert item(store, other)["reason"] == "not_in_room"
    assert not access(store, other).allows_new()
    assert not access(store, uid="stranger").permits()
    publish(store, revision=1, availability="global")
    assert access(store, other).allows_new()
    assert not access(store, {**ROOM, "activities": {"excluded": ["domino"]}}).allows_new()
    publish(store, revision=2, publication="disabled")
    assert item(store, ROOM)["reason"] == "disabled"
    assert access(store).permits() and not access(store).allows_new()


def test_only_changed_policy_is_persisted_and_future_overrides_survive():
    store = MemoryStore()
    future = {"availability": "room_opt_in", "licensing": "free", "publication": "disabled"}
    store.run(
        lambda unit: unit.set(CATALOGUE_KEY, {"revision": 0, "entries": {"future_game": future}})
    )
    publish(store)
    saved = store.run(lambda unit: unit.get(CATALOGUE_KEY))
    assert saved["entries"]["future_game"] == future
    assert set(saved["entries"]) == {"future_game", "domino"}
