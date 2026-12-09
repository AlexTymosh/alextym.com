"""Real space coordinator + transactional MemoryStore cross-activity regression.

The existing room SDK test world injects identity/entitlement and transport
ports. This does not substitute for actual browser RTP acceptance.
"""

import pytest
from pydantic import ValidationError

from sameplace.activities import space_runtime
from sameplace.activities.bridge import HubPresence
from sameplace.activities.session_models import LobbyConfiguration
from sameplace.activities.spaces import channel
from sameplace.media.scope import project_media_scope
from sameplace.rooms import child_rooms as rooms
from sameplace.rooms.service import RoomError

from test_room_sdk import (
    CONNECTION,
    GAME,
    GUEST,
    MODULE,
    OUTSIDER,
    OWNER,
    REF,
    ROOT,
    guarded_world,
    transition_for,
)


def company(monkeypatch, *, lifecycle="completed", discarded=False):
    w = guarded_world(monkeypatch)
    old = w.action("owner", "invite", module=MODULE, recipients=[GUEST, OUTSIDER], isolate=True)[
        "space"
    ]["id"]
    for uid in ("owner", "guest", "other"):
        w.action(uid, "answer", space_id=old, accept=True)
    record = {
        "id": GAME,
        "schema_version": 1,
        "room_id": ROOT,
        "module": REF,
        "organizer": "owner",
        "seats": [{"uid": "owner"}, {"uid": "guest"}],
        "game_master": None,
        "lifecycle": lifecycle,
        "discarded": discarded,
    }

    def seed(unit):
        rooms.bind(unit, ROOT, old, GAME, REF, [OWNER, GUEST, OUTSIDER])
        unit.set("activity_" + GAME, record)
        unit.set("activity_result_" + GAME, {"result_json": "saved"})

    w.store.run(seed)
    w.meeting.activity_space.activity_id = GAME
    # Validate real DTOs, but the injected host does not implement engine rules.
    w.host.validate_lobby_config = lambda unit, room, actor, cfg: cfg
    return w, old


def propose(w, *, uid="owner", request_id="a" * 32, **updates):
    ref = MODULE.model_copy(update={"module_id": "domino"})
    cfg = LobbyConfiguration(module=ref, player_count=2, config={}, spectator_mode="public_board")
    return w.action(
        uid,
        "invite",
        **{
            "module": ref,
            "recipients": [GUEST, OUTSIDER],
            "isolate": True,
            "configuration": cfg,
            "expected_activity_id": GAME,
            "transition": transition_for(w, uid, request_id),
            **updates,
        },
    )


def answer(w, uid, new, *, accept=True, request_id="b" * 32):
    body = {"space_id": new.id, "accept": accept, "transition": transition_for(w, uid, request_id)}
    if accept:
        body.update(participation="play", launch_revision=new.lobby.conditions_revision)
    return w.action(uid, "answer", **body)


def test_invitation_preserves_old_scope_and_only_accepting_members_move(monkeypatch):
    w, old = company(monkeypatch)
    old_space = w.meeting.activity_space
    before = dict(w.meeting.local_chat.memberships)
    result = propose(w)
    new = w.meeting.activity_space
    assert new.id != old and not new.joined
    assert result["space"]["id"] == old
    assert result["pending_space"]["id"] == new.id
    assert result["pending_space"]["state"] == "invited"
    assert result["pending_space"]["members"] == []
    assert w.meeting.local_chat.memberships == before
    assert space_runtime.projection(w.meeting, "guest")["retained"] is True
    assert w.meeting.retained_activity_spaces[old] is old_space
    answer(w, "guest", new)
    assert channel(w.meeting, "guest") == new.id
    assert channel(w.meeting, "owner") == channel(w.meeting, "other") == old
    assert w.meeting.local_chat.memberships["other"] == before["other"]
    assert w.meeting.local_chat.memberships["guest"] != before["guest"]
    assert project_media_scope(w.meeting, "guest")["peers"] == []
    assert project_media_scope(w.meeting, "other")["peers"] == [OWNER]
    answer(w, "other", new, accept=False, request_id="c" * 32)
    assert channel(w.meeting, "other") == old
    assert space_runtime.pending_projection(w.meeting, "other") is None
    answer(w, "owner", new, request_id="d" * 32)
    assert new.joined == {OWNER, GUEST}
    assert old_space.joined == {OUTSIDER}
    assert project_media_scope(w.meeting, "guest")["peers"] == [OWNER]
    assert project_media_scope(w.meeting, "other")["peers"] == []
    assert w.store.run(lambda u: rooms.find(u, ROOT, old))["activity_id"] == GAME
    assert w.store.run(lambda u: u.get("activity_result_" + GAME)) == {"result_json": "saved"}


def test_stale_switch_and_unauthorized_organizer_do_not_change_company(monkeypatch):
    w, old = company(monkeypatch)
    with pytest.raises(RoomError):
        propose(w, expected_activity_id="e" * 32)
    with pytest.raises(ValidationError):
        propose(w, transition=None)
    with pytest.raises(RoomError):
        propose(w, uid="guest", recipients=[OWNER, OUTSIDER])
    assert w.meeting.activity_space.id == old
    assert len(w.meeting.activity_space.joined) == 3


def test_unfinished_game_cannot_be_parked_even_when_index_is_free(monkeypatch):
    w, old = company(monkeypatch, lifecycle="paused")
    with pytest.raises(RoomError, match="INVALID_ACTIVITY_PHASE"):
        propose(w)
    assert w.meeting.activity_space.id == old
    assert not getattr(w.meeting, "retained_activity_spaces", {})


def test_retained_member_cannot_bypass_invitation_or_start_second_game(monkeypatch):
    w, old = company(monkeypatch)
    propose(w)
    new = w.meeting.activity_space
    with pytest.raises(RoomError):
        w.action("guest", "join", space_id=new.id)
    with pytest.raises(RoomError, match="ACTIVITY_SLOT_OCCUPIED"):
        w.action("owner", "restart", space_id=old, expected_activity_id=GAME)
    assert channel(w.meeting, "guest") == old
    assert new.joined == set()


def test_explicit_old_location_exit_and_granted_reentry_leave_new_focus_intact(monkeypatch):
    w, old = company(monkeypatch)
    propose(w)
    new = w.meeting.activity_space
    answer(w, "owner", new)
    w.action("guest", "leave", space_id=old)
    assert channel(w.meeting, "guest") == "lounge"
    # A former member may recover the still-occupied terminal location via its
    # existing durable grant, not via the pending invitation to another room.
    w.action("guest", "join", space_id=old, existing_only=True)
    assert channel(w.meeting, "guest") == old
    assert w.meeting.activity_space is new
    assert space_runtime.pending_projection(w.meeting, "guest")["id"] == new.id
    w.denied.add("guest")
    w.action("guest", "leave", space_id=old)
    with pytest.raises(RoomError):
        w.action("guest", "join", space_id=old, existing_only=True)
    assert channel(w.meeting, "guest") == "lounge"


def test_capture_proofs_are_per_location_and_replay_cannot_move_again(monkeypatch):
    w, old = company(monkeypatch)
    propose(w)
    new = w.meeting.activity_space
    proof = transition_for(w, "guest", "e" * 32)
    fields = dict(
        space_id=new.id,
        accept=True,
        participation="play",
        launch_revision=new.lobby.conditions_revision,
        transition=proof,
    )
    w.action("guest", "answer", **fields)
    w.hub.alive = lambda *args: True
    bridge = HubPresence(w.hub, "process", spaces=True)
    old_proof = bridge.capture("test", "other", CONNECTION)
    new_proof = bridge.capture("test", "guest", CONNECTION)
    assert old_proof.scope_id == old and old_proof.scope_activity == GAME
    assert old_proof.scope_members == ("other", "owner")
    assert new_proof.scope_id == new.id and new_proof.scope_activity is None
    assert new_proof.scope_members == ("guest",)
    assert not new_proof.live("other") and not old_proof.live("guest")
    w.action("guest", "leave", space_id=new.id)
    w.action("guest", "join", space_id=old)
    assert w.action("guest", "answer", **fields) == {"space": None, "transition_replayed": True}
    assert channel(w.meeting, "guest") == old
    with pytest.raises(RoomError):
        w.action("guest", "answer", **{**fields, "transition": {**proof, "request_id": "f" * 32}})


def test_old_scope_proof_cannot_pause_a_different_running_game():
    from dataclasses import replace
    from test_activity_host import World

    w = World()
    aid = w.start()
    before = w.record(aid)["revision"]
    old = replace(
        w.proof("carol"), scope_members=("carol",), scope_id="1" * 32, scope_activity="2" * 32
    )
    assert w.host.reconcile(w.actor("carol"), "friday", old) is None
    assert w.record(aid)["lifecycle"] == "running"
    assert w.record(aid)["revision"] == before
    current = replace(
        w.proof("carol"), scope_members=("carol",), scope_id="3" * 32, scope_activity=aid
    )
    # Actual loss of the current party's controllers must still pause it.
    assert w.host.reconcile(w.actor("carol"), "friday", current) == aid
    assert w.record(aid)["lifecycle"] == "paused"
