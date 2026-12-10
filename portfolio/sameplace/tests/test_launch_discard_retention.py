"""Integrated ActivityHost/MemoryStore regression: discard is not history."""

from dataclasses import replace
from uuid import uuid4

import pytest

from sameplace.activities import persistence as p
from sameplace.activities.session_models import SessionIntent
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError
from test_activity_host import World


def test_discard_releases_history_slot_scrubs_state_and_keeps_current_receipt():
    world = World()
    completed = world.start()
    world.move(completed, "alice")
    world.move(completed, "bob")
    saved = world.store.records["activity_result_" + completed].copy()
    aid = world.start()
    rid = world.proof("alice").room_id
    scope = uuid4().hex
    world.store.run(
        lambda unit: child_rooms.create(
            unit,
            rid,
            scope,
            world.record(aid)["module"],
            p.public_id("alice"),
            [p.public_id(uid) for uid in ("alice", "bob", "carol")],
            True,
            aid,
        )
    )

    def proof(uid):
        return replace(
            world.proof(uid),
            scope_id=scope,
            scope_activity=aid,
            scope_members=("alice", "bob", "carol"),
        )

    before = world.record(aid)["revision"]
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        world.intent(aid, "bob", "early_discard", proof=proof("bob"))
    assert world.record(aid)["revision"] == before
    command = SessionIntent(
        request_id=uuid4().hex, activity_id=aid, expected_revision=before, action="early_discard"
    )
    receipt = world.host.lifecycle(world.actor("alice"), "friday", command, proof("alice"))
    assert world.host.lifecycle(world.actor("alice"), "friday", command, proof("alice")) == receipt
    record = world.record(aid)
    assert record["discarded"] and record["lifecycle"] == "abandoned"
    assert record["state_revision"] is None and not record["result_available"]
    assert world.store.records["activity_state_" + aid] == {
        "revision": record["revision"],
        "discarded": True,
    }
    assert "activity_result_" + aid not in world.store.records
    assert world.store.records["activity_result_" + completed] == saved
    index = world.store.records["activity_index_" + rid]
    assert (
        index["ids"] == [completed] and index["active"] is None and aid not in index["unfinished"]
    )
    assert all(
        world.store.records[p.lock_key(uid)]["activity_id"] is None for uid in ("alice", "bob")
    )
    assert [
        s["activity_id"]
        for s in world.host.list_sessions(world.actor("alice"), "friday")["sessions"]
    ] == [completed]
    for uid in ("alice", "bob", "carol"):
        rows = world.host.list_sessions(world.actor(uid), "friday", include_id=aid, scoped=True)[
            "sessions"
        ]
        assert any(s["activity_id"] == aid and s["discarded"] for s in rows)
    assert not any(
        s["activity_id"] == aid
        for s in world.host.list_sessions(
            world.actor("dave"), "friday", include_id=aid, scoped=True
        )["sessions"]
    )
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        world.host.result_view(world.actor("alice"), "friday", aid, proof("alice"))
    # Exact child reset preserves the old receipt but no longer exposes it as current.
    world.store.run(lambda unit: child_rooms.reset_completed(unit, rid, scope, aid, terminal=True))
    rows = world.host.list_sessions(world.actor("alice"), "friday", include_id=aid, scoped=True)[
        "sessions"
    ]
    assert not any(s["activity_id"] == aid for s in rows)
    assert world.start() != aid


def test_technical_ready_request_requires_exact_condition_revision():
    from pydantic import ValidationError
    from sameplace.activities.runtime import LobbyRequest

    base = {"connection_id": "a" * 32, "expected_revision": 1}
    with pytest.raises(ValidationError):
        LobbyRequest(**base, action="technical_ready")
    assert LobbyRequest(**base, action="technical_ready", launch_revision=7).launch_revision == 7
    with pytest.raises(ValidationError):
        LobbyRequest(**base, action="intent", intent="play", launch_revision=7)
