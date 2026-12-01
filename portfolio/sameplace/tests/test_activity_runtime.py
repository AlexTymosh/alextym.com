"""Activity composition ports with a deterministic meeting fixture and real MemoryStore."""

from threading import RLock
from types import SimpleNamespace
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sameplace.activities import persistence as p
from sameplace.activities.registry import PRODUCTION_REGISTRY
from sameplace.activities.runtime import ActivityRuntime, LobbyRequest
from sameplace.activities.session_models import SessionIntent
from sameplace.rooms.service import RoomError
from sameplace.social.wakeup import Wakeups

from test_activity_host import World


class HubFixture:
    def __init__(self, world):
        self.lock = RLock()
        self.wakeups = Wakeups()
        self.world = world
        self.meetings = {
            "friday": SimpleNamespace(
                room_id="a" * 32,
                id="meeting_friday",
                people={},
                sequence=1,
                room_revision=1,
                activity_revision=0,
                activity_lobby=None,
                activity_sync_key=None,
                activity_sync_busy=False,
                activity_due_ms=None,
                activity_due_owner=None,
                activity_retry_after=0.0,
            )
        }
        for uid in ("alice", "bob", "carol"):
            self.join(uid)

    def join(self, uid):
        key = uuid4().hex
        self.meetings["friday"].people[uid] = SimpleNamespace(
            public_id=p.public_id(uid), nickname=uid, connections={key: 100.0}
        )
        return key

    def connection(self, uid):
        return next(iter(self.meetings["friday"].people[uid].connections))

    def clock(self):
        return self.world.clock / 1000

    def wall(self):
        return self.world.clock

    def alive(self, slug, uid, connection):
        meeting = self.meetings.get(slug)
        person = meeting.people.get(uid) if meeting else None
        return bool(person and connection in person.connections)

    def snapshot(self, slug, uid, connection):
        assert self.alive(slug, uid, connection)
        meeting = self.meetings[slug]
        return {"meeting_id": meeting.id, "sequence": meeting.sequence, "inbox_revision": 0}


def build():
    world = World()
    hub = HubFixture(world)
    runtime = ActivityRuntime(hub, world.registry, world.access)
    host = runtime.host(world.store)
    host.now = lambda: world.clock
    world.host = host
    return world, hub, runtime, host


def proof(runtime, hub, uid):
    return runtime.presence.capture("friday", uid, hub.connection(uid))


def prepare(world, hub, runtime, host):
    aid = host.create(
        world.actor("alice"), "friday", world.create_request(), proof(runtime, hub, "alice")
    )["activity_id"]
    for uid, action in (("alice", "ready"), ("bob", "ready"), ("alice", "start")):
        command = SessionIntent(
            request_id=uuid4().hex,
            activity_id=aid,
            expected_revision=world.record(aid)["revision"],
            action=action,
        )
        host.lifecycle(world.actor(uid), "friday", command, proof(runtime, hub, uid))
    return aid


def test_no_registry_no_runtime_and_private_socket_binding():
    world, hub, runtime, _ = build()
    assert not ActivityRuntime(hub, PRODUCTION_REGISTRY, world.access).enabled
    assert not ActivityRuntime(hub, world.registry, None).enabled
    connection = hub.connection("alice")
    assert (
        runtime.snapshot("friday", "alice", connection)["activity_runtime"]["connection_id"]
        == connection
    )
    with pytest.raises(RoomError, match="JOIN_MEETING_REQUIRED"):
        runtime.presence.capture("friday", "bob", connection)


def test_maintenance_does_not_read_when_idle_and_deadline_is_server_owned():
    world, hub, runtime, host = build()
    calls = []

    def factory():
        calls.append(1)
        return host

    connection = hub.connection("alice")
    runtime.maintain(factory, world.actor("alice"), "friday", connection)
    runtime.maintain(factory, world.actor("alice"), "friday", connection)
    assert len(calls) == 1
    aid = prepare(world, hub, runtime, host)
    runtime.changed("friday", proof(runtime, hub, "alice"))
    runtime.maintain(factory, world.actor("alice"), "friday", connection)
    world.clock += 10001
    runtime.maintain(factory, world.actor("alice"), "friday", connection)
    assert world.record(aid)["lifecycle"] == "paused"
    assert world.store.records[p.lock_key("alice")]["activity_id"] is None


def test_departure_releases_seats_without_ending_meeting():
    world, hub, runtime, host = build()
    aid = prepare(world, hub, runtime, host)
    del hub.meetings["friday"].people["bob"]
    runtime.departure(host, "friday", "a" * 32, "stale_meeting")
    # A stale event cannot pause a current game.
    assert world.record(aid)["lifecycle"] == "running"
    runtime.departure(host, "friday", "a" * 32, "meeting_friday")
    assert world.record(aid)["lifecycle"] == "paused"
    assert "alice" in hub.meetings["friday"].people
    assert world.store.records[p.lock_key("bob")]["activity_id"] is None


def test_lobby_runtime_only_accepts_self_intent_and_organizer_selection():
    world, hub, runtime, host = build()

    def send(uid, action, **extra):
        body = LobbyRequest(connection_id=hub.connection(uid), action=action, **extra)
        return runtime.lobby_action(
            host, world.actor(uid), "friday", proof(runtime, hub, uid), body
        )["lobby"]

    view = send("alice", "view")
    view = send("alice", "propose", expected_revision=view["revision"])
    view = send("bob", "intent", expected_revision=view["revision"], intent="play")
    assert next(x for x in view["people"] if x["id"] == p.public_id("bob"))["intent"] == "play"
    with pytest.raises(RoomError):
        send("carol", "select", expected_revision=view["revision"], selected=[p.public_id("bob")])
    with pytest.raises(ValidationError):
        LobbyRequest(
            connection_id=hub.connection("alice"),
            action="intent",
            expected_revision=0,
            intent="play",
            uid="bob",
        )


def test_room_fence_preserves_invalidated_draft_without_stranding_slot():
    world, hub, runtime, host = build()
    aid = host.create(
        world.actor("alice"), "friday", world.create_request(), proof(runtime, hub, "alice")
    )["activity_id"]

    def archive(unit):
        room = unit.get("room_" + "a" * 32)
        room["status"] = "archived"
        runtime.fence_room_change(unit, room)
        unit.set("room_" + "a" * 32, room)

    world.store.run(archive)
    assert world.record(aid)["lifecycle"] == "abandoned"
    assert world.store.records["activity_index_" + "a" * 32]["active"] is None


def test_runtime_assistant_uses_active_public_rules_and_never_hidden_projection():
    world, hub, runtime, host = build()
    aid = prepare(world, hub, runtime, host)
    presence = {
        "room_id": "a" * 32,
        "meeting_id": "meeting_friday",
        "people": tuple((uid, uid, True) for uid in hub.meetings["friday"].people),
    }

    def read(unit):
        return runtime.assistant_context(unit, unit.get("room_" + "a" * 32), "alice", presence)

    context = world.store.run(read)
    assert context["activity_id"] == aid and context["rules"]
    assert "private" not in context["public_summary"]
    world.denied.add("alice")
    assert world.store.run(read) is None
