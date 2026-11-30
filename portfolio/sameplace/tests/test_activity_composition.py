"""Verify actual route dispatch rather than FastAPI router implementation details."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sameplace.activities.registry import PRODUCTION_REGISTRY
from sameplace.social.composition import make_room_router
from starlette.websockets import WebSocketDisconnect
from test_activity_host import World


def test_actual_composition_only_mounts_activity_routes_for_explicit_reviewed_registration():
    def forbidden(*args, **kwargs):
        raise AssertionError("Composition must not contact a provider")

    def disabled():
        return False

    normal = FastAPI()
    normal.include_router(make_room_router(forbidden, forbidden, realtime_enabled=disabled))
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
    # A POST endpoint is absent in the default app and mounted in the configured app.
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
            assert default.post(path, json={}).status_code == 404, name
            assert default.get(path).status_code == 404, name
            response = registered.get(path)
            assert response.status_code == 405, name
            assert "POST" in {method.strip() for method in response.headers["allow"].split(",")}
            doubled = "/sameplace" + path
            assert registered.post(doubled, json={}).status_code == 404, name
            assert registered.get(doubled).status_code == 404, name

        # The real realtime route rejects disabled handshakes before provider access.
        for client in (default, registered):
            with pytest.raises(WebSocketDisconnect) as caught:
                with client.websocket_connect("/sameplace/realtime"):
                    pytest.fail("Disabled realtime route accepted a connection")
            assert caught.value.code == 4403
