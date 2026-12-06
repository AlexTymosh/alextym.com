"""The socket adapter must discard a batch result after any live scope fence."""

from threading import RLock
from types import SimpleNamespace

from sameplace.activities import live_projection
from sameplace.activities.singleflight import ProjectionBatcher


class Proof:
    scope_id = "space"

    def require_activity(self, uid, aid):
        assert uid == "alice" and aid == "game"


class Hub:
    def __init__(self):
        self.lock = RLock()
        self.epoch = 1
        self.connected = True
        self.meetings = {
            "room": SimpleNamespace(
                id="meeting",
                room_id="room-id",
                activity_revision=1,
                room_revision=1,
                activity_space_mutating=False,
                activity_space=SimpleNamespace(
                    id="space", activity_id="game", joined={"alice-public"}
                ),
                people={"alice": SimpleNamespace(public_id="alice-public")},
            )
        }

    def version(self):
        return self.epoch

    def alive(self, slug, uid, connection):
        return self.connected and (slug, uid, connection) == ("room", "alice", "connection")


def setup(monkeypatch):
    hub = Hub()
    proof = Proof()
    runtime = SimpleNamespace(
        hub=hub,
        presence=SimpleNamespace(capture=lambda *_: proof, verify=lambda *_: proof),
        projection_batcher=ProjectionBatcher(window=0),
        state_cache=object(),
    )
    actor = SimpleNamespace(uid="alice")
    key = ("room-id", "meeting", "connection", "space", "game", 1, 1)
    monkeypatch.setattr(live_projection.defense_hints, "store", lambda *_: None)
    return runtime, actor, key


def packet():
    return {"session": {}, "view": {"hand": ["private"]}, "events": []}


def test_success_delivers_only_authorized_packet(monkeypatch):
    runtime, actor, key = setup(monkeypatch)
    host = SimpleNamespace(live_views=lambda *_: [packet()])
    result = live_projection.project(runtime, lambda: host, actor, "room", key)
    assert result["view"] == {"hand": ["private"]}
    assert result["connection_id"] == "connection"


def test_disconnect_during_provider_read_discards_private_packet(monkeypatch):
    runtime, actor, key = setup(monkeypatch)

    def load(*_):
        runtime.hub.connected = False
        return [packet()]

    host = SimpleNamespace(live_views=load)
    assert live_projection.project(runtime, lambda: host, actor, "room", key) is None


def test_room_revision_or_global_epoch_change_discards_private_packet(monkeypatch):
    for change in ("room_revision", "epoch"):
        runtime, actor, key = setup(monkeypatch)

        def load(*_):
            if change == "epoch":
                runtime.hub.epoch += 1
            else:
                runtime.hub.meetings["room"].room_revision += 1
            return [packet()]

        host = SimpleNamespace(live_views=load)
        assert live_projection.project(runtime, lambda: host, actor, "room", key) is None
