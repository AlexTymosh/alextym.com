"""Scoped maintenance must not be consumed by a nonparticipant."""

from copy import deepcopy
from uuid import uuid4

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.registry import module_ref
from sameplace.activities.runtime import ActivityRuntime
from sameplace.activities.session_models import CreateSession
from sameplace.activities.spaces import ActivitySpace
from sameplace.games.preferans_activity.registration import production_configuration
from sameplace.games.preferans_activity.table import PreferansTable
from sameplace.rooms import child_rooms

from test_activity_host import World
from test_activity_runtime import HubFixture


@pytest.mark.parametrize("returning", ["bob", "alice"])
def test_outsider_cannot_consume_reconnect_maintenance(returning):
    world = World()
    hub = HubFixture(world)
    hub.join("dave")
    registry, access = production_configuration()
    runtime = ActivityRuntime(hub, registry, access, targeted=True, spaces=True)
    host = runtime.host(world.store)
    host.now = lambda: world.clock
    meeting = hub.meetings["friday"]
    players = ("alice", "bob", "carol")
    participants = [p.public_id(uid) for uid in players]
    ref = module_ref(PreferansTable().manifest())
    space = ActivitySpace(meeting.id, ref, participants[0], participants[1:], True)
    space.joined.update(participants)
    space.invited.clear()
    meeting.activity_space = space
    world.store.run(
        lambda unit: child_rooms.create(
            unit,
            meeting.room_id,
            space.id,
            ref.model_dump(mode="json"),
            participants[0],
            participants,
            True,
        )
    )
    command = CreateSession(
        request_id=uuid4().hex,
        module=ref,
        config={"dealer": 2, "parameters": {"pool_target": 20}},
        participants=participants,
        spectator_mode="public_board",
    )
    actor = world.actor("alice")
    proof = runtime.presence.capture("friday", "alice", hub.connection("alice"))
    aid = host.create(actor, "friday", command, proof, start=True)["activity_id"]
    space.activity_id = aid
    original = deepcopy(world.store.records["activity_state_" + aid])
    revision = world.record(aid)["revision"]

    # Reproduce a real departure and the authoritative technical pause.
    del meeting.people[returning]
    space.reconcile({person.public_id for person in meeting.people.values()})
    runtime.departure(host, "friday", meeting.room_id, meeting.id)
    assert world.record(aid)["lifecycle"] == "paused"
    assert world.record(aid)["revision"] == revision + 1

    # Rejoin the same child with a new connection. Run the outsider's maintenance
    # first, deterministically reproducing the harmful scheduling order.
    hub.join(returning)
    space.joined.add(p.public_id(returning))
    meeting.activity_revision += 1
    calls = []

    def factory():
        calls.append(1)
        return host

    runtime.maintain(factory, world.actor("dave"), "friday", hub.connection("dave"))
    assert world.record(aid)["lifecycle"] == "paused"
    runtime.maintain(factory, world.actor(returning), "friday", hub.connection(returning))
    assert world.record(aid)["lifecycle"] == "running"
    assert world.record(aid)["revision"] == revision + 2
    assert world.store.records["activity_state_" + aid] == original
    assert len(calls) == 1
    assert all(seat["ready"] for seat in world.record(aid)["seats"])
    assert next(s for s in world.record(aid)["seats"] if s["uid"] == returning)[
        "connection"
    ] == hub.connection(returning)

    # Once maintenance has consumed the resume revision, idle ticks still dedupe.
    runtime.maintain(factory, world.actor("alice"), "friday", hub.connection("alice"))
    baseline = len(calls)
    for uid in (*players, "dave"):
        runtime.maintain(factory, world.actor(uid), "friday", hub.connection(uid))
    assert len(calls) == baseline
