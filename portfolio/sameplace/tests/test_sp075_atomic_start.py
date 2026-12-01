from dataclasses import replace

import pytest

from sameplace.activities import persistence as p
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError
from test_activity_host import World


CHILD = "c" * 32


def setup():
    world = World()
    actor = world.actor("alice")
    request = world.create_request()
    proof = replace(
        world.proof("alice"),
        scope_id=CHILD,
        scope_members=("alice", "bob"),
        connections=(("alice", ("alice_one",)), ("bob", ("bob_one",))),
    )
    world.store.run(
        lambda u: child_rooms.create(
            u,
            proof.room_id,
            CHILD,
            request.module.model_dump(mode="json"),
            p.public_id("alice"),
            request.participants,
            True,
        )
    )
    return world, actor, request, proof


def test_start_is_atomic_and_idempotent():
    w, actor, command, proof = setup()
    result = w.host.create(actor, "friday", command, proof, start=True)
    aid = result["activity_id"]
    assert w.store.records["activity_" + aid]["lifecycle"] == "running"
    assert w.host.create(actor, "friday", command, proof, start=True) == result
    packet = w.host.view(actor, "friday", aid, replace(proof, scope_activity=aid), live_packet=True)
    assert packet["view"]["revision"] == packet["session"]["revision"]
    assert packet["view"]["role"] == "player"
    with pytest.raises(RoomError):
        w.host.view(
            actor,
            "friday",
            aid,
            replace(proof, scope_activity=aid, scope_members=("bob",)),
            live_packet=True,
        )


def test_ambiguous_connection_rolls_back_start_and_binding():
    w, actor, command, proof = setup()
    proof = replace(proof, connections=(("alice", ("alice_one",)), ("bob", ("bob_one", "bob_two"))))
    with pytest.raises(RoomError):
        w.host.create(actor, "friday", command, proof, start=True)
    row = w.store.run(lambda u: child_rooms.find(u, proof.room_id, CHILD))
    assert row["activity_id"] is None
    assert not w.store.run(lambda u: p.index(u, proof.room_id))["active"]
