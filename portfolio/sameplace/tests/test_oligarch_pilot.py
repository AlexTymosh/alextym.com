"""Explicit room grants gate new Oligarch sessions without a paid licence."""

from types import SimpleNamespace
from uuid import uuid4

import pytest
from sameplace.activities.availability import decide
from sameplace.activities.catalogue import CatalogueService, access_for, project
from sameplace.activities.catalogue_models import (
    CatalogueChange,
    EntryPolicy,
    LicenceChange,
    RoomActivities,
)
from sameplace.activities.module_catalog import MODULES
from sameplace.activities.ports import ActivityError
from sameplace.activities.registry import module_ref
from sameplace.games.registration import production_configuration
from sameplace.rooms.models import Actor
from sameplace.rooms.service import RoomError, room_key
from sameplace.rooms.store import MemoryStore

OWNER = Actor(uid="owner", platform_owner=True)
REF = SimpleNamespace(module_id="oligarch")
ROOM = {
    "id": "a" * 32,
    "slug": "pilot-room",
    "owner_uid": "owner",
    "status": "active",
    "version": 1,
    "members": {"owner": {"status": "active"}, "guest": {"status": "active"}},
    "activities": {"included": ["oligarch"]},
}


@pytest.mark.parametrize("module_id", ["oligarch", "battle_of_captains"])
@pytest.mark.parametrize("publication", ["coming_soon", "published", "disabled"])
@pytest.mark.parametrize("availability", ["global", "room_opt_in"])
@pytest.mark.parametrize("licensing", ["free", "paid"])
@pytest.mark.parametrize("selection", [{}, {"included": ["oligarch"]}, {"excluded": ["oligarch"]}])
@pytest.mark.parametrize("room_grant", [False, True])
@pytest.mark.parametrize("owner_grant", [False, True])
@pytest.mark.parametrize("active_member", [False, True])
def test_pilot_policy_matrix(
    module_id,
    publication,
    availability,
    licensing,
    selection,
    room_grant,
    owner_grant,
    active_member,
):
    spec = MODULES[module_id]
    selection = {key: [module_id for _ in values] for key, values in selection.items()}
    assert spec.requires_room_grant_for_new
    verdict = decide(
        spec,
        EntryPolicy(publication=publication, availability=availability, licensing=licensing),
        RoomActivities.model_validate(selection),
        active_member=active_member,
        room_grant=room_grant,
        owner_grant=owner_grant,
    )
    saved = active_member and (licensing == "free" or room_grant or owner_grant)
    new = (
        active_member
        and publication == "published"
        and bool(selection.get("included"))
        and room_grant
    )
    assert verdict.access.permits() == saved
    assert verdict.access.allows_new() == new
    assert (verdict.reason == "available") == new


def test_pilot_admin_grants_and_saved_decoder():
    store = MemoryStore()
    service = CatalogueService(store)
    registry, _ = production_configuration()
    store.run(
        lambda u: (u.set("slug_pilot-room", {"id": ROOM["id"]}), u.set(room_key(ROOM["id"]), ROOM))
    )

    def room():
        return store.run(lambda u: u.get(room_key(ROOM["id"])))

    def access(uid="guest"):
        return store.run(lambda u: access_for(u, room_value, uid, REF))

    def item():
        return next(
            i for i in store.run(lambda u: project(u, room_value))["items"] if i["id"] == "oligarch"
        )

    def publish(revision, publication):
        service.change(
            OWNER,
            CatalogueChange(
                request_id=uuid4().hex,
                revision=revision,
                activity="oligarch",
                policy=EntryPolicy(publication=publication),
            ),
        )

    def grant(granted):
        return LicenceChange(
            request_id=uuid4().hex, slug=ROOM["slug"], activity="oligarch", granted=granted
        )

    room_value = room()
    assert item()["publication"] == "coming_soon"
    assert access().permits() and not access().allows_new()
    manifest = next(
        m for m in registry.saved_catalogue(lambda _: access()) if m.module_id == "oligarch"
    )
    ref = module_ref(manifest)
    publish(0, "published")
    assert item()["reason"] == "licence_required" and not item()["can_launch"]
    with pytest.raises(ActivityError):
        registry.activate(ref, access())
    with pytest.raises(RoomError):
        service.licence(Actor(uid="guest"), grant(True))
    service.licence(OWNER, grant(True))
    room_value = room()
    assert item()["can_launch"] and access().allows_new()
    assert registry.activate(ref, access()) is registry.resolve_saved(ref)
    assert not access("stranger").permits()
    publish(1, "disabled")
    assert access().permits() and not access().allows_new()
    publish(2, "published")
    service.licence(OWNER, grant(False))
    room_value = room()
    assert access().permits() and not access().allows_new()
    assert registry.resolve_saved(ref) is not None
    assert item()["reason"] == "licence_required"
    with pytest.raises(ActivityError):
        registry.activate(ref, access())


def test_existing_modules_keep_legacy_policy():
    for module_id in ("preferans", "domino"):
        spec = MODULES[module_id]
        assert not spec.requires_room_grant_for_new
        decision = decide(
            spec,
            EntryPolicy(publication="published"),
            RoomActivities(included=[module_id]),
            active_member=True,
        )
        assert decision.access.allows_new()
