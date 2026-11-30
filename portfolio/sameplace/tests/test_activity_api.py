"""Synthetic ASGI mount: never installs test modules into the production catalogue."""

from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from sameplace.activities.api import make_activity_router
from sameplace.rooms.service import require

from test_activity_host import World


class Presence:
    def __init__(self, world):
        self.world = world
        self.ids = {
            uid: format(i, "032x") for i, uid in enumerate(("alice", "bob", "carol", "dave"), 1)
        }

    def capture(self, slug, uid, connection):
        require(self.ids.get(uid) == connection, 409, "JOIN_MEETING_REQUIRED")
        proof = self.world.proof(uid, slug)
        # The isolated adapter maps a real wire-shaped connection key to fixture connection.
        return proof

    def verify(self, slug, uid, proof):
        require(proof == self.world.proof(uid, slug), 409, "RETRY_REALTIME")
        return proof


def build(world, *, enabled=True, callback=None):
    app = FastAPI()
    presence = Presence(world)

    def identify(request: Request):
        uid = request.headers.get("x-synthetic-actor")
        if uid not in presence.ids:
            raise HTTPException(401, "AUTH_REQUIRED")
        return world.actor(uid)

    app.include_router(
        make_activity_router(
            identify,
            lambda: world.host,
            presence,
            enabled=lambda: enabled,
            after_commit=callback or (lambda *_: None),
        )
    )
    client = TestClient(app)

    def post(action, uid="alice", **fields):
        return client.post(
            "/sameplace/rooms/friday/activity/" + action,
            headers={"x-synthetic-actor": uid},
            json={"connection_id": presence.ids[uid], **fields},
        )

    return client, post, presence


def test_api_bounds_auth_and_no_private_observer_data():
    w = World()
    aid = w.start()
    client, post, presence = build(w)
    route = "/sameplace/rooms/friday/activity/view"
    assert client.get(route).status_code == 405
    assert (
        client.post(
            route, json={"connection_id": presence.ids["alice"], "activity_id": aid}
        ).status_code
        == 401
    )
    rejected = post("view", activity_id=aid, connection_id=presence.ids["bob"])
    assert rejected.status_code == 409
    bad = post("view", activity_id=aid, private="secret that must not be reflected")
    assert bad.status_code == 422 and "secret" not in bad.text
    oversize = client.post(
        route, content='{"x":"' + "a" * 17000 + '"}', headers={"Content-Type": "application/json"}
    )
    assert oversize.status_code == 413
    observer = post("view", "carol", activity_id=aid)
    assert observer.status_code == 200 and observer.json()["role"] == "spectator"
    assert "private" not in observer.json()["view"]
    assert observer.headers["Cache-Control"] == "no-store"
    assert post("view", "alice", activity_id=aid).json()["view"]["private"]


def test_disabled_route_is_not_available_even_with_valid_actor():
    w = World()
    _, post, _ = build(w, enabled=False)
    assert post("create", command=w.create_request().model_dump()).status_code == 404
    assert not any(key.startswith("activity_") for key in w.store.records)


def test_failed_publish_never_rolls_back_committed_command():
    w = World()
    aid = w.start()

    def failed_publish(*_):
        raise RuntimeError("synthetic network failure")

    _, post, _ = build(w, callback=failed_publish)
    command = w.move_request(aid, "alice").model_dump()
    first = post("command", command=command)
    assert first.status_code == 200
    assert post("command", command=command).json() == first.json()
    assert post("view", "bob", activity_id=aid).json()["view"]["score"] == 1


def test_revocation_between_commit_and_response_denies_receipt():
    w = World()
    aid = w.start()

    def revoke(*_):
        w.store.records["room_" + "a" * 32]["members"]["alice"]["status"] = "removed"

    _, post, _ = build(w, callback=revoke)
    command = w.move_request(aid, "alice").model_dump()
    result = post("command", command=command)
    assert result.status_code == 404
    assert w.record(aid)["revision"] == command["expected_revision"] + 1
    assert post("command", command=command).status_code == 404


def test_expired_entitlement_after_projection_is_rechecked():
    w = World()
    aid = w.start()
    view = w.view(aid, "alice")
    w.denied.add("alice")
    from sameplace.rooms.service import RoomError
    import pytest

    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        w.host.authorize_response(w.actor("alice"), "friday", view)
