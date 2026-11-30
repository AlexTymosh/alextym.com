"""Final generic SDK behavior, with synthetic rules and the existing Store port."""

from copy import deepcopy
from uuid import uuid4

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.ports import Transition
from sameplace.activities.runtime import ActivityRuntime
from sameplace.activities.session_models import SessionIntent
from sameplace.contracts.activity_runtime import ActivityCommand
from sameplace.rooms.service import RoomError

from test_activity_api import build as build_http
from test_activity_host import PausableModule, World
from test_activity_runtime import HubFixture


class MasterModule(PausableModule):
    def __init__(self, mode="required"):
        super().__init__()
        self.mode = mode

    def manifest(self):
        manifest = super().manifest()
        manifest.roles.game_master = self.mode
        return manifest

    def legal_actions(self, state, viewer):
        if viewer.role == "game_master":
            return ("acknowledge",)
        return super().legal_actions(state, viewer)

    def apply_command(self, state, action, payload, context):
        if action == "acknowledge" and context.viewer.role == "game_master" and not payload:
            return Transition({**state, "master_ack": True})
        return super().apply_command(state, action, payload, context)


class ReplacementModule(PausableModule):
    def manifest(self):
        manifest = super().manifest()
        manifest.capabilities.replace_controller = True
        return manifest

    def can_replace(self, state, seat_id, context):
        return state["score"] == 0 and seat_id in state["seats"]

    def replace_controller(self, state, seat_id, context):
        new = deepcopy(state)
        new["secrets"][seat_id] = context.seed + ":replacement"
        return Transition(new)

    def project_result(self, result):
        return {"score": result["score"]}


def test_required_master_has_separate_consent_and_controller():
    world = World(MasterModule())
    with pytest.raises(RoomError, match="GAME_MASTER_REQUIRED"):
        world.create()
    aid = world.create(
        request=world.create_request().model_copy(update={"game_master": p.public_id("carol")})
    )
    world.ready(aid)
    with pytest.raises(RoomError, match="PLAYERS_NOT_READY"):
        world.intent(aid, "alice", "start")
    world.intent(aid, "carol", "ready")
    world.intent(aid, "alice", "start")
    view = world.view(aid, "carol")
    assert view.role == "game_master" and view.viewer_seat_id is None
    assert len(view.seats) == 2 and "private" not in view.view
    assert [action.action for action in view.actions] == ["acknowledge"]
    command = ActivityCommand(
        request_id=uuid4().hex,
        activity_id=aid,
        expected_revision=view.revision,
        controller_generation=view.controller_generation,
        module=view.module,
        action="acknowledge",
        payload={},
    )
    with pytest.raises(RoomError):
        world.move(aid, "dave", command)
    world.move(aid, "carol", command)
    assert world.store.records[p.lock_key("carol")]["seat_id"] == "game_master"
    world.host.reconcile(
        world.actor("alice"), "friday", world.proof("alice", people=("alice", "bob"))
    )
    assert world.record(aid)["lifecycle"] == "paused"
    assert world.store.records[p.lock_key("carol")]["activity_id"] is None


def test_nonprivileged_master_cannot_issue_module_commands():
    world = World(MasterModule("optional_non_privileged"))
    aid = world.create(
        request=world.create_request().model_copy(update={"game_master": p.public_id("carol")})
    )
    world.ready(aid)
    world.intent(aid, "carol", "ready")
    world.intent(aid, "alice", "start")
    view = world.view(aid, "carol")
    assert view.role == "game_master" and not view.actions and "private" not in view.view
    command = ActivityCommand(
        request_id=uuid4().hex,
        activity_id=aid,
        expected_revision=view.revision,
        controller_generation=view.controller_generation,
        module=view.module,
        action="acknowledge",
        payload={},
    )
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        world.move(aid, "carol", command)


def test_consented_replacement_rotates_secret_and_fences_predecessor():
    world = World(ReplacementModule())
    aid = world.start()
    old = world.view(aid, "bob").view["private"]
    world.intent(aid, "alice", "pause_propose")
    world.intent(aid, "bob", "pause_accept")
    world.intent(aid, "alice", "replacement_propose", target=p.public_id("carol"), seat_id="seat_2")
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        world.intent(aid, "dave", "replacement_accept")
    with pytest.raises(RoomError, match="VOTE_PENDING"):
        world.intent(aid, "alice", "resume")
    world.intent(aid, "alice", "replacement_accept")
    world.intent(aid, "bob", "replacement_accept")
    command = SessionIntent(
        request_id=uuid4().hex,
        activity_id=aid,
        expected_revision=world.record(aid)["revision"],
        action="replacement_accept",
    )
    first = world.host.lifecycle(world.actor("carol"), "friday", command, world.proof("carol"))
    assert (
        world.host.lifecycle(world.actor("carol"), "friday", command, world.proof("carol")) == first
    )
    assert world.record(aid)["eligibility"] == "mixed"
    assert len(world.record(aid)["occupancy"]) == 1
    assert not any(s["ready"] for s in world.record(aid)["seats"])
    assert (
        world.view(aid, "bob").role == "spectator" and "private" not in world.view(aid, "bob").view
    )
    assert world.view(aid, "carol").view["private"] != old
    world.ready(aid)
    world.intent(aid, "alice", "resume")
    assert world.record(aid)["lifecycle"] == "running"
    assert world.store.records[p.lock_key("carol")]["activity_id"] == aid
    assert world.store.records[p.lock_key("bob")]["activity_id"] is None


def test_unsafe_replacement_rejected_without_mutation():
    world = World(ReplacementModule())
    aid = world.start()
    world.move(aid, "alice")
    world.intent(aid, "alice", "pause_propose")
    world.intent(aid, "bob", "pause_accept")
    before = deepcopy(world.store.records)
    with pytest.raises(RoomError, match="NOT_SUPPORTED"):
        world.intent(
            aid, "alice", "replacement_propose", target=p.public_id("carol"), seat_id="seat_2"
        )
    assert world.store.records == before


def test_new_runtime_fences_old_worker_and_recovers_cross_room_lock():
    world = World()
    hub = HubFixture(world)
    first = ActivityRuntime(hub, world.registry, world.access)
    old = first.host(world.store)
    old.now = lambda: world.clock
    world.host = old
    a = world.start()
    old_proof = world.proof("alice")
    command = world.move_request(a, "alice")
    second = ActivityRuntime(hub, world.registry, world.access)
    world.host = second.host(world.store)
    world.host.now = lambda: world.clock
    b = world.create("sunday")
    world.ready(b, "sunday")
    world.intent(b, "alice", "start", "sunday")
    assert world.record(a)["lifecycle"] == "paused"
    assert world.record(a)["remaining_ms"] == 10000
    assert world.record(b)["lifecycle"] == "running"
    assert world.store.records[p.lock_key("alice")]["activity_id"] == b
    with pytest.raises(RoomError, match="ACTIVITY_RUNTIME_FENCED"):
        old.command(world.actor("alice"), "friday", command, old_proof)
    # A previous worker's next HTTP request must not take the epoch back.
    old_again = first.host(world.store)
    with pytest.raises(RoomError, match="ACTIVITY_RUNTIME_FENCED"):
        old_again.list_sessions(world.actor("alice"), "friday")


def test_missing_lock_record_fails_closed():
    world = World()
    aid = world.create()
    world.ready(aid)
    world.store.records[p.lock_key("alice")] = {
        "activity_id": "f" * 32,
        "seat_id": "seat_1",
        "generation": 1,
    }
    before = deepcopy(world.store.records)
    with pytest.raises(RoomError, match="ACTIVE_SEAT_OCCUPIED"):
        world.intent(aid, "alice", "start")
    assert world.store.records == before


def test_template_and_result_http_visibility_and_immutable_revision():
    world = World(ReplacementModule())
    aid = world.start()
    _, post, _ = build_http(world)
    draft = {
        "request_id": uuid4().hex,
        "name": "Fixture rules",
        "module": world.create_request().module.model_dump(),
        "player_count": 2,
        "config": {"limit": 2},
    }
    response = post("template_create", command=draft)
    assert response.status_code == 200
    template = response.json()
    assert post("template_list", "carol").status_code == 403
    assert post("template_list").json()["templates"][0]["config"] == {"limit": 2}
    changed = {
        **draft,
        "request_id": uuid4().hex,
        "template_id": template["template_id"],
        "expected_revision": 1,
        "config": {"limit": 4},
    }
    assert post("template_revise", command=changed).json()["revision"] == 2
    assert post("template_read", template_id=template["template_id"], revision=1).json()[
        "config"
    ] == {"limit": 2}
    assert post("presentations", activity_id=aid).status_code == 200
    assert post("result", activity_id=aid).status_code == 404
    world.move(aid, "alice")
    world.move(aid, "bob")
    result = post("result", "carol", activity_id=aid)
    assert result.status_code == 200 and result.json()["result"] == {"score": 2}
    world.denied.add("carol")
    assert post("result", "carol", activity_id=aid).status_code == 404
