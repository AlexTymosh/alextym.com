"""DOM02 opt-in is independent of catalogue publication and room selection."""

from types import SimpleNamespace
from uuid import uuid4

import pytest
from sameplace.activities.catalogue import CATALOGUE_KEY, CatalogueService, access_for, project
from sameplace.activities.catalogue_models import CatalogueChange, EntryPolicy
from sameplace.games.registration import production_configuration
from sameplace.rooms.models import Actor
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import MemoryStore

REF = SimpleNamespace(module_id="domino")
ROOM = {
    "id": "pilot",
    "status": "active",
    "owner_uid": "owner",
    "members": {"owner": {"status": "active"}, "guest": {"status": "active"}},
    "activities": {"included": ["domino"]},
}


def published(store, availability="room_opt_in"):
    store.run(
        lambda unit: unit.set(
            CATALOGUE_KEY,
            {
                "revision": 1,
                "entries": {
                    "domino": {
                        "publication": "published",
                        "availability": availability,
                        "licensing": "free",
                    }
                },
            },
        )
    )


def item(store, room):
    return next(
        x for x in store.run(lambda unit: project(unit, room))["items"] if x["id"] == "domino"
    )


def allowed(store, room, uid="guest"):
    return store.run(lambda unit: access_for(unit, room, uid, REF)).allows_new()


def test_pilot_disabled_even_if_catalogue_and_room_previously_enabled(monkeypatch):
    monkeypatch.delenv("SAMEPLACE_DOMINO_PILOT_ENABLED", raising=False)
    store = MemoryStore()
    published(store)
    assert not item(store, ROOM)["implemented"]
    assert not allowed(store, ROOM)
    registry, access = production_configuration()
    assert [
        m.module_id
        for m in registry.catalogue(lambda r: store.run(lambda u: access(u, ROOM, "guest", r)))
    ] == ["preferans"]


def test_pilot_requires_explicit_publication_and_room_selection(monkeypatch):
    monkeypatch.setenv("SAMEPLACE_DOMINO_PILOT_ENABLED", "true")
    store = MemoryStore()
    assert item(store, ROOM)["implemented"]
    assert item(store, ROOM)["publication"] == "coming_soon"
    assert not allowed(store, ROOM)
    published(store)
    assert item(store, ROOM)["can_launch"] and allowed(store, ROOM)
    assert not allowed(store, {**ROOM, "activities": {}})
    assert not allowed(store, ROOM, "stranger")
    registry, access = production_configuration()
    modules = registry.catalogue(lambda r: store.run(lambda u: access(u, ROOM, "guest", r)))
    assert {m.module_id for m in modules} == {"preferans", "domino"}
    # Even an older persisted global policy must never grant access by inheritance.
    published(store, "global")
    assert not allowed(store, {**ROOM, "activities": {}})
    assert not item(store, {**ROOM, "activities": {}})["can_launch"]


def test_platform_owner_cannot_publish_pilot_globally(monkeypatch):
    monkeypatch.setenv("SAMEPLACE_DOMINO_PILOT_ENABLED", "true")
    store = MemoryStore()
    with pytest.raises(RoomError):
        CatalogueService(store).change(
            Actor(uid="owner", platform_owner=True),
            CatalogueChange(
                request_id=uuid4().hex,
                revision=0,
                activity="domino",
                policy=EntryPolicy(
                    publication="published", availability="global", licensing="free"
                ),
            ),
        )
