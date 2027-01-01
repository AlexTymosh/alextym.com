"""Authorization changes and uncertain commits between inspection and interruption."""

from copy import deepcopy
from uuid import uuid4

import pytest

from sameplace.activities import persistence as p
from sameplace.activities.realtime.administration import (
    MatchQuery,
    StopMatch,
    inspect_match,
    stop_match,
)
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError

from test_realtime_match_owner import running


def setup_stop():
    env, owner, grant = running()
    world, aid, _, _, _, _, _, fence, _ = env
    actor = world.actor("alice")
    actor.platform_owner = True
    target = inspect_match(world.host, actor, MatchQuery(slug="friday"))
    assert target.activity_id == aid and target.epoch == fence.epoch
    command = StopMatch(request_id=uuid4().hex, slug="friday", **target.model_dump())
    return world, owner, actor, command, grant, fence


@pytest.mark.parametrize("revocation", ["platform", "room", "child", "module", "other_game"])
def test_recheck_permissions_after_lookup(revocation):
    world, owner, actor, command, _, fence = setup_stop()
    room_id = fence.room_id
    records = world.store.records
    if revocation == "platform":
        actor.platform_owner = False
    elif revocation == "room":
        records["room_" + room_id]["owner_uid"] = "bob"
    elif revocation == "child":
        child = records[child_rooms.key(room_id)]["rooms"]["child_fixture"]
        child["grants"].remove(p.public_id(actor.uid))
    elif revocation == "module":
        world.denied.add(actor.uid)
    else:
        world.record(fence.activity_id)["module"]["module_id"] = "domino"
    before = deepcopy(records)
    stamp = owner.matches[fence.activity_id].stamp
    with pytest.raises(RoomError) as error:
        stop_match(world.host, owner, actor, command)
    assert error.value.status == (403 if revocation == "platform" else 404)
    with pytest.raises(RoomError):
        inspect_match(world.host, actor, MatchQuery(slug="friday"))
    assert world.store.records == before
    assert owner.matches[fence.activity_id].stamp == stamp
    assert owner.start_owner.session(fence).phase == "running"


def test_new_runtime_generation_fences_both_commands():
    world, owner, actor, command, _, fence = setup_stop()
    world.store.records[p.RUNTIME_GENERATION_KEY] = {"process_id": "replacement"}
    with pytest.raises(RoomError, match="ACTIVITY_RUNTIME_FENCED"):
        inspect_match(world.host, actor, MatchQuery(slug="friday"))
    with pytest.raises(RoomError, match="ACTIVITY_RUNTIME_FENCED"):
        stop_match(world.host, owner, actor, command)
    assert world.record(fence.activity_id)["lifecycle"] == "running"


@pytest.mark.parametrize("committed", [False, True])
def test_unknown_commit_fences_queued_snapshot_and_allows_exact_retry(monkeypatch, committed):
    world, owner, actor, command, grant, fence = setup_stop()
    packet = owner.snapshot(grant, fence)
    assert owner.deliverable(packet, fence)
    original = world.store.run

    def unavailable(operation):
        if committed:
            original(operation)
        raise TimeoutError

    with monkeypatch.context() as patch:
        patch.setattr(world.store, "run", unavailable)
        with pytest.raises(TimeoutError):
            stop_match(world.host, owner, actor, command)
    assert not owner.deliverable(packet, fence)
    record = world.record(fence.activity_id)
    assert record["lifecycle"] == ("abandoned" if committed else "running")
    revision = record["revision"]
    assert stop_match(world.host, owner, actor, command) == {"stopped": True}
    assert not owner.deliverable(packet, fence)
    assert owner.step().finalized == ((fence.activity_id, "interrupted"),)
    assert world.record(fence.activity_id)["revision"] == revision + int(not committed)
    assert not owner.matches and not owner.start_owner.ports.entries
    world.denied.add(actor.uid)
    with pytest.raises(RoomError):
        stop_match(world.host, owner, actor, command)
