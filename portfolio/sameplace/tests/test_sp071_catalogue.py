from types import SimpleNamespace
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sameplace.activities.catalogue import CatalogueService, access_for, project
from sameplace.activities.catalogue_models import (
    CatalogueChange,
    EntryPolicy,
    LicenceChange,
    RoomActivities,
)
from sameplace.rooms.models import Actor
from sameplace.rooms.service import RoomError, room_key
from sameplace.rooms.store import MemoryStore

REF = SimpleNamespace(module_id="preferans")
OWNER = Actor(uid="owner", platform_owner=True)
ROOM = {
    "id": "abc",
    "slug": "friday",
    "status": "active",
    "owner_uid": "owner",
    "members": {"owner": {"status": "active"}, "guest": {"status": "active"}},
    "version": 1,
}


def change(service, revision, **policy):
    return service.change(
        OWNER,
        CatalogueChange(
            request_id=uuid4().hex,
            revision=revision,
            activity="preferans",
            policy=EntryPolicy(**policy),
        ),
    )


def access(store, room=ROOM, uid="guest"):
    return store.run(lambda unit: access_for(unit, room, uid, REF))


def test_legacy_rooms_inherit_published_free_and_membership():
    store = MemoryStore()
    assert access(store).allows_new()
    assert not access(store, uid="stranger").permits()
    assert not access(store, {**ROOM, "status": "archived"}).permits()
    assert not access(store, {**ROOM, "activities": {"excluded": ["preferans"]}}).allows_new()
    assert access(store, {**ROOM, "activities": {"excluded": ["preferans"]}}).permits()
    assert not access(store, {**ROOM, "activities": {"inherit_global": False}}).allows_new()
    from sameplace.activities.module_catalog import SPECS

    items = store.run(project)["items"]
    assert len(items) == len(SPECS)
    assert {item["id"] for item in items} == {spec.module_id for spec in SPECS}


def test_policy_and_entitlement_are_independent():
    store = MemoryStore()
    service = CatalogueService(store)
    change(service, 0, availability="room_opt_in", licensing="free", publication="published")
    assert access(store).permits() and not access(store).allows_new()
    room = {**ROOM, "activities": {"included": ["preferans"]}}
    assert access(store, room).allows_new()
    change(service, 1, availability="global", licensing="free", publication="disabled")
    assert access(store).permits() and not access(store).allows_new()
    change(service, 2, availability="global", licensing="paid", publication="published")
    assert not access(store).permits()
    service.licence(
        OWNER,
        LicenceChange(request_id=uuid4().hex, uid="owner", activity="preferans", granted=True),
    )
    assert access(store).allows_new()
    assert not access(store, {**ROOM, "owner_uid": "other"}).permits()
    service.licence(
        OWNER,
        LicenceChange(request_id=uuid4().hex, uid="owner", activity="preferans", granted=False),
    )
    assert not access(store).permits()


def test_room_grant_and_admin_guard():
    store = MemoryStore()
    service = CatalogueService(store)
    store.run(
        lambda unit: (unit.set("slug_friday", {"id": "abc"}), unit.set(room_key("abc"), ROOM))
    )
    change(service, 0, availability="global", licensing="paid", publication="published")
    command = LicenceChange(
        request_id=uuid4().hex, slug="friday", activity="preferans", granted=True
    )
    with pytest.raises(RoomError):
        service.licence(Actor(uid="guest", platform_owner=False), command)
    service.licence(OWNER, command)
    room = store.run(lambda unit: unit.get(room_key("abc")))
    assert access(store, room).allows_new()
    assert not access(store).permits()
    with pytest.raises(RoomError):
        change(service, 0, publication="published")
    with pytest.raises(RoomError):
        service.change(
            OWNER,
            CatalogueChange(
                request_id=uuid4().hex,
                revision=1,
                activity="chess",
                policy=EntryPolicy(publication="published"),
            ),
        )
    with pytest.raises(ValidationError):
        RoomActivities(included=["preferans"], excluded=["preferans"])


def test_catalogue_copy_is_revisioned_and_policy_only_changes_preserve_it():
    from sameplace.activities.catalogue import CATALOGUE_KEY

    store = MemoryStore()
    service = CatalogueService(store)
    policy = EntryPolicy(availability="global", publication="published")
    command = CatalogueChange(
        request_id=uuid4().hex,
        revision=0,
        activity="preferans",
        policy=policy,
        description_text="  Custom game rules  ",
    )

    def description(result):
        item = next(item for item in result["items"] if item["id"] == "preferans")
        return item["description_text"]

    with pytest.raises(RoomError) as error:
        service.change(Actor(uid="guest"), command)
    assert error.value.code == "ACCESS_DENIED"
    assert not store.records
    result = service.change(OWNER, command)
    assert description(result) == "Custom game rules"
    assert access(store).allows_new()
    before = store.records.copy()
    assert description(service.change(OWNER, command)) == "Custom game rules"
    assert store.records == before
    with pytest.raises(RoomError) as error:
        service.change(OWNER, command.model_copy(update={"request_id": uuid4().hex}))
    assert error.value.code == "STALE_VERSION"
    assert store.records == before
    assert description(change(service, 1, availability="global", publication="published")) == (
        "Custom game rules"
    )
    clear = CatalogueChange(
        request_id=uuid4().hex,
        revision=2,
        activity="preferans",
        policy=policy,
        description_text=None,
    )
    assert description(service.change(OWNER, clear)) is None
    assert store.records[CATALOGUE_KEY]["descriptions"] == {}
    assert access(store).allows_new()


def test_catalogue_policy_only_receipt_keeps_legacy_fingerprint():
    import json

    from sameplace.rooms.service import hash_value

    store = MemoryStore()
    service = CatalogueService(store)
    command = CatalogueChange(
        request_id=uuid4().hex,
        revision=0,
        activity="preferans",
        policy=EntryPolicy(publication="published"),
    )
    service.change(OWNER, command)
    key = "command_" + hash_value(OWNER.uid + "\0" + command.request_id)
    legacy = command.model_dump(exclude={"description_text"})
    expected = hash_value(
        json.dumps(["catalogue.change", "catalogue", legacy], sort_keys=True, ensure_ascii=True)
    )
    assert store.records[key]["fingerprint"] == expected
    assert service.change(OWNER, command)["revision"] == 1
    with pytest.raises(RoomError) as error:
        service.change(OWNER, command.model_copy(update={"description_text": None}))
    assert error.value.code == "REQUEST_CONFLICT"


@pytest.mark.parametrize("value", ["", "   ", "x" * 501, 123, ["bad"]])
def test_catalogue_copy_rejects_invalid_text(value):
    with pytest.raises(ValidationError):
        CatalogueChange(
            request_id=uuid4().hex,
            revision=0,
            activity="preferans",
            policy=EntryPolicy(),
            description_text=value,
        )
