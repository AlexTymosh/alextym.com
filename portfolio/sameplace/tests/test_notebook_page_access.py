"""Exercise the existing host and HTTP gate with a synthetic module and store."""

from dataclasses import replace

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.registry import module_ref
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError

from test_activity_api import build
from test_activity_host import World


def test_notebook_requires_scope_player_grant_and_fresh_revision(monkeypatch):
    world = World()
    aid = world.start()
    revision = world.record(aid)["revision"]
    room_id, child_id = "a" * 32, "d" * 32
    owner, guest, spectator = [p.public_id(uid) for uid in ("alice", "bob", "carol")]
    module = module_ref(world.module.manifest()).model_dump(mode="json")
    world.store.run(
        lambda unit: child_rooms.create(
            unit, room_id, child_id, module, owner, [owner, guest, spectator], True, aid
        )
    )
    page = {"exact": True, "offset": 0, "total": 0, "next_offset": None, "rows": []}
    monkeypatch.setattr(
        world.module, "project_notebook_page", lambda state, viewer, offset: page, raising=False
    )

    def read(uid, expected=revision, **scope):
        proof = replace(
            world.proof(uid),
            scope_members=("alice", "bob", "carol"),
            scope_id=child_id,
            scope_activity=aid,
        )
        proof = replace(proof, **scope)
        return world.host.view(
            world.actor(uid),
            "friday",
            aid,
            proof,
            notebook_offset=0,
            notebook_revision=expected,
        )

    result = read("alice")
    assert result.view == {"notebook_page": page} and result.actions == []
    world.host.authorize_response(world.actor("alice"), "friday", result)
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        read("carol")
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        read("alice", scope_id="e" * 32)
    with pytest.raises(RoomError, match="STALE_VERSION"):
        read("alice", expected=revision + 1)
    world.store.run(lambda unit: child_rooms.prune(unit, room_id, {guest, spectator}))
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        world.host.authorize_response(world.actor("alice"), "friday", result)
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        read("alice")


def test_view_api_rejects_unpaired_fields_and_unscoped_history():
    world = World()
    aid = world.start()
    _, post, _ = build(world)
    revision = world.record(aid)["revision"]
    for fields in (
        {"notebook_offset": 0},
        {"notebook_revision": revision},
        {"notebook_offset": -1, "notebook_revision": revision},
        {"notebook_offset": True, "notebook_revision": revision},
    ):
        assert post("view", activity_id=aid, **fields).status_code == 422
    assert (
        post("view", activity_id=aid, notebook_offset=0, notebook_revision=revision).status_code
        == 404
    )
    assert post("view", activity_id=aid).status_code == 200
