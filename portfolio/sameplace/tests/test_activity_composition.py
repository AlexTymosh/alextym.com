"""Verify actual route dispatch rather than FastAPI router implementation details."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sameplace.activities.registry import PRODUCTION_REGISTRY
from sameplace.social.composition import make_room_router
from starlette.websockets import WebSocketDisconnect
from test_activity_host import World


def test_actual_composition_mounts_reviewed_routes_and_disables_requests_without_realtime():
    def forbidden(*args, **kwargs):
        raise AssertionError("Composition must not contact a provider")

    def disabled():
        return False

    normal = FastAPI()
    normal.include_router(make_room_router(forbidden, forbidden, realtime_enabled=disabled))
    # The empty fallback registry is not the built-in production composition.
    assert not PRODUCTION_REGISTRY.has_modules

    world = World()
    configured = FastAPI()
    configured.include_router(
        make_room_router(
            forbidden,
            forbidden,
            realtime_enabled=disabled,
            activity_registry=world.registry,
            activity_access=world.access,
        )
    )

    # Wrong-method requests prove dispatch without invoking identity or storage.
    # Both compositions mount reviewed modules; disabled realtime rejects POST
    # before identity/storage. GET returns 405 because the POST route exists.
    # This also works with FastAPI's lazy included routers and hidden OpenAPI routes.
    with TestClient(normal) as default, TestClient(configured) as registered:
        for name in (
            "create",
            "intent",
            "command",
            "view",
            "list",
            "lobby",
            "catalogue",
            "status",
            "result",
            "presentations",
            "template_list",
            "template_create",
            "template_revise",
            "template_read",
        ):
            path = f"/sameplace/rooms/friday/activity/{name}"
            for client in (default, registered):
                assert client.post(path, json={}).status_code == 404, name
                response = client.get(path)
                assert response.status_code == 405, name
                assert "POST" in {method.strip() for method in response.headers["allow"].split(",")}
                doubled = "/sameplace" + path
                assert client.post(doubled, json={}).status_code == 404, name
                assert client.get(doubled).status_code == 404, name

        for client in (default, registered):
            assert client.post("/sameplace/activity/unfinished", json={}).status_code == 404
            assert client.get("/sameplace/activity/unfinished").status_code == 405

        # The real realtime route rejects disabled handshakes before provider access.
        for client in (default, registered):
            with pytest.raises(WebSocketDisconnect) as caught:
                with client.websocket_connect("/sameplace/realtime"):
                    pytest.fail("Disabled realtime route accepted a connection")
            assert caught.value.code == 4403
