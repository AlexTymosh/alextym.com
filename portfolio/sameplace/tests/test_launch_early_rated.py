"""Real Host/MemoryStore integration with a synthetic reviewed result policy only."""

from dataclasses import replace
from uuid import uuid4

import pytest

from sameplace.activities import persistence as p
from sameplace.activities.session_models import SessionIntent
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError
from test_activity_host import RankedModule, World


class PartialModule(RankedModule):
    def early_rated_result(self, state):
        return {"score": state["score"]}

    def project_result(self, result):
        return {"score": result["score"]}


def setup(module=None):
    w = World(module or PartialModule())
    aid = w.start()
    scope = uuid4().hex
    rid = w.proof("alice").room_id
    w.store.run(
        lambda unit: child_rooms.create(
            unit,
            rid,
            scope,
            w.record(aid)["module"],
            p.public_id("alice"),
            [p.public_id(uid) for uid in ("alice", "bob", "carol")],
            True,
            aid,
        )
    )

    def proof(uid):
        return replace(
            w.proof(uid),
            scope_id=scope,
            scope_activity=aid,
            scope_members=("alice", "bob", "carol"),
        )

    def intent(uid, action):
        return w.intent(aid, uid, action, proof=proof(uid))

    return w, aid, proof, intent


def test_unanimous_vote_preserves_exact_result_and_commits_rankings_once():
    w, aid, proof, intent = setup()
    w.move(aid, "alice", proof=proof("alice"))
    intent("alice", "early_rated_propose")
    assert w.record(aid)["vote"]["accepted"] == []
    assert w.record(aid)["vote"]["preview"] == {"score": 1}
    summary = w.host.list_sessions(w.actor("alice"), "friday", proof=proof("alice"))["active"]
    assert summary["early_rated_preview"] == {"score": 1}
    watcher = w.host.list_sessions(w.actor("carol"), "friday", proof=proof("carol"))["active"]
    assert watcher["early_rated_preview"] is None and not watcher["can_vote"]
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        intent("carol", "early_rated_accept")
    intent("alice", "early_rated_accept")
    assert w.record(aid)["lifecycle"] == "running"
    command = SessionIntent(
        request_id=uuid4().hex,
        activity_id=aid,
        expected_revision=w.record(aid)["revision"],
        action="early_rated_accept",
    )
    first = w.host.lifecycle(w.actor("bob"), "friday", command, proof("bob"))
    assert w.host.lifecycle(w.actor("bob"), "friday", command, proof("bob")) == first
    assert w.record(aid)["lifecycle"] == "completed"
    saved = w.store.records["activity_result_" + aid]
    assert saved["completion_mode"] == "early_rated"
    assert saved["result_json"] == '{"score":1}'
    rows = [row for key, row in w.store.records.items() if key.startswith("activity_rank_")]
    assert len(rows) == 4
    assert all(row["games"] == 1 and row["metrics"] == {"points": 1} for row in rows)
    assert all(w.store.records[p.lock_key(uid)]["activity_id"] is None for uid in ("alice", "bob"))
    child = w.store.run(lambda unit: child_rooms.by_session(unit, w.proof("alice").room_id, aid))
    assert child["id"] == proof("alice").scope_id


def test_decline_and_cooldown_leave_game_running():
    w, aid, proof, intent = setup()
    intent("alice", "early_rated_propose")
    intent("bob", "early_rated_decline")
    assert w.record(aid)["vote"] is None
    assert w.record(aid)["lifecycle"] == "running"
    with pytest.raises(RoomError, match="VOTE_PENDING"):
        intent("alice", "early_rated_propose")
    assert "activity_result_" + aid not in w.store.records
    w.move(aid, "alice", proof=proof("alice"))


def test_timeout_and_deadline_do_not_create_result():
    w, aid, _, intent = setup()
    intent("alice", "early_rated_propose")
    w.clock += 120_000
    with pytest.raises(RoomError, match="VOTE_UNAVAILABLE"):
        intent("bob", "early_rated_accept")
    assert w.record(aid)["lifecycle"] == "running"
    assert "activity_result_" + aid not in w.store.records


def test_move_cancels_proposal_and_normal_finish_is_unchanged():
    w, aid, proof, intent = setup()
    intent("alice", "early_rated_propose")
    intent("alice", "early_rated_accept")
    w.move(aid, "alice", proof=proof("alice"))
    assert w.record(aid)["vote"] is None
    with pytest.raises(RoomError, match="VOTE_UNAVAILABLE"):
        intent("bob", "early_rated_accept")
    w.move(aid, "bob", proof=proof("bob"))
    saved = w.store.records["activity_result_" + aid]
    assert "completion_mode" not in saved
    assert saved["result_json"] == '{"score":2}'


def test_rankings_without_partial_evaluator_fail_closed():
    w, aid, _, intent = setup(RankedModule())
    before = w.record(aid)["revision"]
    with pytest.raises(RoomError, match="NOT_SUPPORTED"):
        intent("alice", "early_rated_propose")
    assert w.record(aid)["revision"] == before
    assert w.record(aid)["vote"] is None
