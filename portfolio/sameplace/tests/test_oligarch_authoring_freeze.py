"""Private Alpha must not expose dormant authoring through the backend."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sameplace.rooms.api import make_room_router


ACTIONS = ("list", "seed", "read", "validate", "save")
ROOT = "/api/sameplace/rooms/friday/oligarch/"


def unexpected(*args, **kwargs):
    pytest.fail("Dormant routes must not invoke authentication or storage")


def test_default_composition_does_not_mount_hosted_authoring():
    app = FastAPI()
    router = make_room_router(unexpected, unexpected)
    app.include_router(router, prefix="/api")
    with TestClient(app) as client:
        for action in ACTIONS:
            assert client.post(ROOT + action, json={}).status_code == 404
        assert client.post(ROOT + "save", json={"package_json": "x" * 20000}).status_code == 404
    paths = {route.path for route in router.routes}
    assert "/sameplace/rooms/{slug}/update" in paths
    assert "/sameplace/admin/activity_licence" in paths
    assert "/sameplace/activities/catalogue" in paths


def test_explicit_isolated_opt_in_preserves_authoring_contract():
    router = make_room_router(unexpected, unexpected, edition_workshop_enabled=True)
    routes = {route.path: route for route in router.routes}
    for action in ACTIONS:
        route = routes["/sameplace/rooms/{slug}/oligarch/" + action]
        assert route.methods == {"POST"}
        expected = 2 * 128 * 1024 + 4096 if action in {"save", "validate"} else 16384
        assert route.max_body_bytes == expected
    assert routes["/sameplace/rooms/{slug}/update"].max_body_bytes == 16384
