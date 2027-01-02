"""Private immutable edition history and exact authoring HTTP surface."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from uuid import uuid4

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient
from sameplace.activities.edition_api import register_edition_routes
from sameplace.activities.edition_library import (
    MAX_EDITIONS,
    MAX_REVISIONS,
    MAX_WIRE_BYTES,
    EditionLibrary,
    PackageRequest,
    ReadRequest,
    SaveRequest,
    SeedRequest,
)
from sameplace.games.oligarch.editions.authoring import canonical
from sameplace.rooms.api import PrivateRoute
from sameplace.rooms.models import Actor
from sameplace.rooms.service import RoomError, RoomService
from sameplace.rooms.store import MemoryStore


def world():
    store = MemoryStore()
    for slug, room_id in (("friday", "a" * 32), ("sunday", "b" * 32)):
        store.records["slug_" + slug] = {"id": room_id}
        store.records["room_" + room_id] = {
            "id": room_id,
            "slug": slug,
            "status": "active",
            "owner_uid": "alice",
            "capacity": 6,
            "members": {
                "alice": {"status": "active", "roles": []},
                "bob": {"status": "active", "roles": ["organizer"]},
                "carol": {"status": "active", "roles": []},
            },
            "activities": {"included": ["oligarch"]},
            "activity_licences": ["oligarch"],
        }
    store.records["activity_catalogue_v1"] = {
        "revision": 1,
        "entries": {
            "oligarch": {
                "publication": "published",
                "availability": "room_opt_in",
                "licensing": "free",
            }
        },
    }
    return store, EditionLibrary(store), Actor(uid="alice"), Actor(uid="bob")


def draft(library, actor, edition_id="ukraine"):
    return library.seed(actor, "friday", SeedRequest(edition_id=edition_id))["package"]


def save_request(package, **kwargs):
    return SaveRequest(package_json=canonical(package), request_id=uuid4().hex, **kwargs)


def changed(package, amount=1):
    result = deepcopy(package)
    result.pop("content_hash", None)
    result["economy"]["initial_cash"] += amount
    return result


def test_seed_parity_and_validation_do_not_write():
    store, library, alice, _ = world()
    initial = deepcopy(store.records)
    for key, count in (("ukraine", 24), ("zaporizhzhia", 40)):
        value = draft(library, alice, key)
        assert len(value["economy"]["cells"]) == count
        assert (
            library.validate(alice, "friday", PackageRequest(package_json=canonical(value)))[
                "package"
            ]
            == value
        )
    assert store.records == initial


def test_owner_isolation_cross_room_and_grant_revocation():
    store, library, alice, bob = world()
    store.records["activity_catalogue_v1"]["entries"]["oligarch"]["licensing"] = "paid"
    package = draft(library, alice)
    receipt = library.save(alice, "friday", save_request(package))
    key = ReadRequest(library_id=receipt["library_id"], revision=1)
    assert library.read(alice, "sunday", key)["package"] == package
    assert library.list(bob, "friday")["editions"] == []
    with pytest.raises(RoomError, match="EDITION_NOT_FOUND"):
        library.read(bob, "friday", key)
    with pytest.raises(RoomError, match="EDITION_NOT_FOUND"):
        library.save(
            bob, "friday", save_request(package, library_id=key.library_id, expected_revision=1)
        )
    for uid in ("carol", "outsider"):
        with pytest.raises(RoomError):
            library.list(Actor(uid=uid), "friday")
    store.records["room_" + "a" * 32]["activity_licences"] = []
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        library.read(alice, "friday", key)
    assert library.read(alice, "sunday", key)["package"] == package


def test_immutable_history_replay_and_exact_conflict():
    store, library, alice, _ = world()
    package = draft(library, alice)
    command = save_request(package)
    first = library.save(alice, "friday", command)
    second_command = save_request(
        changed(package), library_id=first["library_id"], expected_revision=1
    )
    second = library.save(alice, "friday", second_command)
    assert second["revision"] == 2 and second["content_hash"] != first["content_hash"]
    third = library.save(
        alice,
        "friday",
        save_request(changed(package, 2), library_id=first["library_id"], expected_revision=2),
    )
    assert third["revision"] == 3
    before = deepcopy(store.records)
    assert library.save(alice, "friday", command) == first
    assert library.save(alice, "friday", second_command) == second
    assert store.records == before
    with pytest.raises(RoomError, match="REQUEST_CONFLICT"):
        library.save(
            alice,
            "friday",
            command.model_copy(update={"package_json": canonical(changed(package))}),
        )
    with pytest.raises(RoomError, match="STALE_VERSION"):
        library.save(
            alice,
            "friday",
            save_request(package, library_id=first["library_id"], expected_revision=1),
        )
    assert (
        library.read(alice, "friday", ReadRequest(library_id=first["library_id"], revision=1))[
            "package"
        ]
        == package
    )
    assert store.records == before


def test_stored_content_hash_mismatch_fails_closed():
    store, library, alice, _ = world()
    package = draft(library, alice)
    first = library.save(alice, "friday", save_request(package))
    key = library._version(alice.uid, first["library_id"], 1)
    store.records[key]["package_json"] = canonical(changed(package))
    with pytest.raises(RoomError, match="EDITION_UNAVAILABLE"):
        library.read(alice, "friday", ReadRequest(library_id=first["library_id"], revision=1))


def test_transaction_concurrency_and_quota():
    store, library, alice, _ = world()
    package = draft(library, alice)
    first = library.save(alice, "friday", save_request(package))
    target = {"library_id": first["library_id"], "expected_revision": 1}
    commands = [save_request(changed(package, n), **target) for n in (1, 2)]

    def run(command):
        try:
            return library.save(alice, "friday", command)["revision"]
        except RoomError as error:
            return error.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, commands))
    assert set(results) == {2, "STALE_VERSION"}
    for n in range(2, MAX_REVISIONS):
        assert (
            library.save(
                alice,
                "friday",
                save_request(package, library_id=first["library_id"], expected_revision=n),
            )["revision"]
            == n + 1
        )
    with pytest.raises(RoomError, match="EDITION_LIMIT"):
        library.save(
            alice,
            "friday",
            save_request(package, library_id=first["library_id"], expected_revision=MAX_REVISIONS),
        )
    for _ in range(MAX_EDITIONS - 1):
        library.save(alice, "friday", save_request(package))
    before = deepcopy(store.records)
    with pytest.raises(RoomError, match="EDITION_LIMIT"):
        library.save(alice, "friday", save_request(package))
    assert store.records == before
    assert len(library.list(alice, "friday")["editions"]) == MAX_EDITIONS


@pytest.mark.parametrize(
    "raw",
    ['{"a":1,"a":2}', '{"a":NaN}', "[" * 2000, " " * (128 * 1024 + 1), "\ud800"],
    ids=["duplicate", "nan", "depth", "bytes", "surrogate"],
)
def test_bad_package_never_writes(raw):
    store, library, alice, _ = world()
    before = deepcopy(store.records)
    # model_construct also exercises the service boundary if the HTTP model rejects first.
    command = SaveRequest.model_construct(
        package_json=raw, request_id=uuid4().hex, library_id=None, expected_revision=None
    )
    with pytest.raises(RoomError, match="INVALID_EDITION_PACKAGE"):
        library.save(alice, "friday", command)
    assert store.records == before


def test_routes_are_post_only_bounded_and_no_store():
    store, library, alice, _ = world()

    class LargeRoute(PrivateRoute):
        max_body_bytes = MAX_WIRE_BYTES

    router = APIRouter(prefix="/sameplace", route_class=PrivateRoute)
    register_edition_routes(
        router, lambda: alice, lambda: RoomService(store), lambda fn: fn(), LargeRoute
    )

    @router.post("/small")
    def small(body: dict):
        return body

    app = FastAPI()
    app.include_router(router, prefix="/api")
    client = TestClient(app)
    root = "/api/sameplace/rooms/friday/oligarch/"
    raw = canonical(draft(library, alice))
    # Outer JSON body is deliberately larger than the legacy 16 KiB cap.
    raw = " " * 20000 + raw
    response = client.post(root + "save", json={"package_json": raw, "request_id": uuid4().hex})
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    receipt = response.json()
    response = client.post(root + "read", json={"library_id": receipt["library_id"], "revision": 1})
    assert response.status_code == 200 and response.json()["package"]["economy"]["id"] == "ukraine"
    assert client.get(root + "list").status_code == 405
    assert client.post(root + "list", json={"uid": "bob"}).status_code == 422
    assert (
        client.post(root + "save", json={"package_json": "x" * MAX_WIRE_BYTES}).status_code == 413
    )
    assert client.post("/api/sameplace/small", json={"x": "a" * 17000}).status_code == 413


def test_library_firestore_emulator():
    """Opt-in provider check; no credentials or production project lookup."""
    import os
    import re

    if os.environ.get("SAMEPLACE_FIRESTORE_EMULATOR") != "1":
        pytest.skip("Local emulator opt-in required")
    address = os.environ.get("FIRESTORE_EMULATOR_HOST", "")
    matched = re.fullmatch(r"(?:127\.0\.0\.1|localhost):([0-9]{1,5})", address)
    assert matched and 1 <= int(matched[1]) <= 65535, "Local emulator only"
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore
    from sameplace.rooms.store import FirestoreStore

    source, _, alice, bob = world()
    db = firestore.Client(
        project="demo-oligarch-" + uuid4().hex[:12], credentials=AnonymousCredentials()
    )
    provider = FirestoreStore(db, firestore.transactional)

    def seed(unit):
        for key, value in source.records.items():
            unit.set(key, value)

    provider.run(seed)
    library = EditionLibrary(provider)
    package = draft(library, alice)
    first = library.save(alice, "friday", save_request(package))
    commands = [
        save_request(changed(package, amount), library_id=first["library_id"], expected_revision=1)
        for amount in (1, 2)
    ]

    def save(command):
        try:
            return library.save(alice, "friday", command)["revision"]
        except RoomError as error:
            return error.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert set(pool.map(save, commands)) == {2, "STALE_VERSION"}
    restarted = EditionLibrary(FirestoreStore(db, firestore.transactional))
    key = ReadRequest(library_id=first["library_id"], revision=1)
    assert restarted.read(alice, "sunday", key)["package"] == package
    assert restarted.list(alice, "friday")["editions"][0]["revision"] == 2
    with pytest.raises(RoomError, match="EDITION_NOT_FOUND"):
        restarted.read(bob, "friday", key)
