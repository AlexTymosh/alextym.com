"""Generic durable lifecycle against the existing serializable store, never production data."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import replace
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.host import ActivityHost, MeetingProof
from sameplace.activities.ports import Transition
from sameplace.activities.registry import Access, Registry, module_ref
from sameplace.activities.session_models import CreateSession, SessionIntent
from sameplace.contracts.activity_runtime import ActivityCommand
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import MemoryStore

from test_activity_sdk_contract import FixtureModule, LOADERS, entry


class PausableModule(FixtureModule):
    def manifest(self):
        value = super().manifest()
        value.capabilities.pause = True
        value.capabilities.resume = True
        return value

    def start(self, state, context):
        return Transition(state, remaining_ms=10000)

    def pause(self, state, context):
        return Transition(state)

    def resume(self, state, context):
        return Transition(state)


class ReviewModule(PausableModule):
    def apply_command(self, state, action, payload, context):
        transition = super().apply_command(state, action, payload, context)
        return replace(transition, review_required=transition.result is not None)


class World:
    def __init__(self, module=None):
        self.module = module or PausableModule()
        self.registry = Registry(
            (entry(self.module, test_only=True),), trusted_loaders=LOADERS, test_mode=True
        )
        self.store = MemoryStore()
        self.clock = 1000
        self.denied = set()
        self.host = ActivityHost(
            self.store, self.registry, self.access, now=lambda: self.clock, process_id="process_one"
        )
        self.room("friday", "a" * 32)
        self.room("sunday", "b" * 32)

    def access(self, unit, room, uid, ref):
        return Access(bool(room["members"].get(uid)), True, uid not in self.denied, False)

    def room(self, slug, rid):
        self.store.records["slug_" + slug] = {"id": rid}
        self.store.records["room_" + rid] = {
            "id": rid,
            "slug": slug,
            "status": "active",
            "version": 1,
            "owner_uid": "alice",
            "capacity": 4,
            "members": {
                uid: {"status": "active", "roles": ["organizer"] if uid == "bob" else []}
                for uid in ("alice", "bob", "carol", "dave")
            },
        }

    def actor(self, uid):
        return SimpleNamespace(uid=uid, platform_owner=False, verified_email=None)

    def proof(
        self, uid, slug="friday", *, people=("alice", "bob", "carol", "dave"), connection=None
    ):
        links = tuple((person, (person + "_one", person + "_two")) for person in people)
        return MeetingProof(
            self.store.records["slug_" + slug]["id"],
            "meeting_" + slug,
            self.host.process_id,
            links,
            connection or uid + "_one",
        )

    def create_request(self, uids=("alice", "bob"), request_id=None):
        return CreateSession(
            request_id=request_id or uuid4().hex,
            module=module_ref(self.module.manifest()),
            config={"limit": 2},
            participants=[p.public_id(uid) for uid in uids],
            spectator_mode="public_summary",
        )

    def create(self, slug="friday", uids=("alice", "bob"), request=None):
        return self.host.create(
            self.actor("alice"),
            slug,
            request or self.create_request(uids),
            self.proof("alice", slug),
        )["activity_id"]

    def record(self, aid):
        return self.store.records["activity_" + aid]

    def intent(self, aid, uid, action, slug="friday", proof=None, **kwargs):
        command = SessionIntent(
            request_id=uuid4().hex,
            activity_id=aid,
            expected_revision=self.record(aid)["revision"],
            action=action,
            **kwargs,
        )
        return self.host.lifecycle(self.actor(uid), slug, command, proof or self.proof(uid, slug))

    def ready(self, aid, slug="friday"):
        for seat in self.record(aid)["seats"]:
            self.intent(aid, seat["uid"], "ready", slug)

    def start(self, slug="friday"):
        aid = self.create(slug)
        self.ready(aid, slug)
        self.intent(aid, "alice", "start", slug)
        return aid

    def move_request(self, aid, uid):
        seat = next(s for s in self.record(aid)["seats"] if s["uid"] == uid)
        return ActivityCommand(
            request_id=uuid4().hex,
            activity_id=aid,
            expected_revision=self.record(aid)["revision"],
            controller_generation=seat["generation"],
            module=module_ref(self.module.manifest()),
            action="increment",
            payload={},
        )

    def move(self, aid, uid, command=None, slug="friday", proof=None):
        return self.host.command(
            self.actor(uid),
            slug,
            command or self.move_request(aid, uid),
            proof or self.proof(uid, slug),
        )

    def view(self, aid, uid, slug="friday"):
        return self.host.view(self.actor(uid), slug, aid, self.proof(uid, slug))


def test_create_idempotent_and_single_slot():
    w = World()
    request = w.create_request()
    a = w.create(request=request)
    assert w.create(request=request) == a
    with pytest.raises(RoomError, match="REQUEST_CONFLICT"):
        w.create(request=request.model_copy(update={"config": {"limit": 4}}))
    with pytest.raises(RoomError, match="ACTIVITY_SLOT_OCCUPIED"):
        w.create()
    assert w.record(a)["lifecycle"] == "configuring"
    assert not any(key.startswith("activity_seat_") for key in w.store.records)


def test_parallel_create_only_one_wins():
    w = World()

    def create():
        try:
            return w.create()
        except RoomError as error:
            return error.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: create(), range(2)))
    assert results.count("ACTIVITY_SLOT_OCCUPIED") == 1


def test_start_requires_presence_and_ready_from_each_player():
    w = World()
    aid = w.create()
    with pytest.raises(RoomError, match="PLAYERS_NOT_READY"):
        w.intent(aid, "alice", "start")
    with pytest.raises(RoomError, match="JOIN_MEETING_REQUIRED"):
        w.intent(aid, "bob", "ready", proof=w.proof("bob", people=("alice",)))
    w.ready(aid)
    with pytest.raises(RoomError, match="PLAYERS_NOT_READY"):
        w.intent(aid, "alice", "start", proof=w.proof("alice", people=("alice",)))
    w.intent(aid, "alice", "start")
    assert w.record(aid)["lifecycle"] == "running"


def test_config_change_clears_consent():
    w = World()
    aid = w.create()
    w.ready(aid)
    roster = w.create_request(("alice", "carol")).model_dump(exclude={"request_id"})
    from sameplace.activities.session_models import Roster

    w.intent(aid, "alice", "configure", roster=Roster.model_validate(roster))
    assert w.record(aid)["lifecycle"] == "configuring"
    assert all(not s["ready"] for s in w.record(aid)["seats"])


def test_cross_room_active_seat_lock_and_rollback():
    w = World()
    a = w.start()
    b = w.create("sunday")
    w.ready(b, "sunday")
    before = deepcopy(w.store.records)
    with pytest.raises(RoomError, match="ACTIVE_SEAT_OCCUPIED"):
        w.intent(b, "alice", "start", "sunday")
    assert w.store.records == before
    assert w.store.records[p.lock_key("alice")]["activity_id"] == a


def test_observer_join_does_not_mutate_or_disclose_private_state():
    w = World()
    aid = w.start()
    before = deepcopy(w.store.records)
    a = w.view(aid, "alice")
    b = w.view(aid, "bob")
    c = w.view(aid, "carol")
    assert a.view["private"] != b.view["private"]
    assert "private" not in c.view and not c.actions and c.role == "spectator"
    assert len(c.seats) == 2 and w.store.records == before
    command = w.move_request(aid, "alice")
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        w.move(aid, "carol", command)


def test_replay_and_wrong_version_stale_conflict():
    w = World()
    aid = w.start()
    command = w.move_request(aid, "alice")
    first = w.move(aid, "alice", command)
    assert w.move(aid, "alice", command) == first
    with pytest.raises(RoomError, match="REQUEST_CONFLICT"):
        w.move(aid, "alice", command.model_copy(update={"payload": {"x": 1}}))
    with pytest.raises(RoomError, match="STALE_VERSION"):
        w.move(aid, "alice", command.model_copy(update={"request_id": uuid4().hex}))
    assert w.view(aid, "bob").view["score"] == 1


def test_revoked_member_cannot_replay_or_read():
    w = World()
    aid = w.start()
    command = w.move_request(aid, "alice")
    w.move(aid, "alice", command)
    w.store.records["room_" + "a" * 32]["members"]["alice"]["status"] = "removed"
    with pytest.raises(RoomError, match="ROOM_NOT_FOUND"):
        w.move(aid, "alice", command)
    with pytest.raises(RoomError, match="ROOM_NOT_FOUND"):
        w.view(aid, "alice")
    assert w.host.reconcile(w.actor("bob"), "friday", w.proof("bob")) == aid
    assert w.record(aid)["lifecycle"] == "paused"


def test_takeover_fences_old_tab():
    w = World()
    aid = w.start()
    command = w.move_request(aid, "alice")
    second = w.proof("alice", connection="alice_two")
    w.intent(aid, "alice", "takeover", proof=second)
    with pytest.raises(RoomError, match="CONTROLLER_STALE"):
        w.move(aid, "alice", command)
    w.move(aid, "alice", proof=second)
    assert w.view(aid, "bob").view["score"] == 1


def test_pause_requires_unanimity_then_resume_preserves_state():
    w = World()
    aid = w.start()
    w.move(aid, "alice")
    w.intent(aid, "alice", "pause_propose")
    assert w.record(aid)["lifecycle"] == "running"
    w.intent(aid, "bob", "pause_decline")
    assert w.record(aid)["lifecycle"] == "running"
    w.intent(aid, "alice", "pause_propose")
    w.intent(aid, "bob", "pause_accept")
    assert w.record(aid)["lifecycle"] == "paused"
    assert w.store.records[p.lock_key("alice")]["activity_id"] is None
    before = w.view(aid, "bob").view
    other = w.start()
    w.intent(other, "alice", "pause_propose")
    w.intent(other, "bob", "pause_accept")
    w.ready(aid)
    w.intent(aid, "alice", "resume")
    assert w.view(aid, "bob").view == before
    assert w.record(other)["lifecycle"] == "paused"


def test_restart_preserves_remaining_time_and_snapshot():
    w = World()
    aid = w.start()
    before = deepcopy(w.store.records["activity_state_" + aid])
    w.clock += 500000
    w.host = ActivityHost(
        w.store, w.registry, w.access, now=lambda: w.clock, process_id="process_two"
    )
    with pytest.raises(RoomError, match="ACTIVITY_RECOVERY_REQUIRED"):
        w.view(aid, "alice")
    assert w.host.reconcile(w.actor("alice"), "friday", w.proof("alice")) == aid
    assert w.record(aid)["remaining_ms"] == 10000
    assert w.store.records["activity_state_" + aid] == before
    w.ready(aid)
    w.intent(aid, "alice", "resume")
    assert w.record(aid)["deadline_ms"] == w.clock + 10000
    assert w.store.records["activity_state_" + aid] == before


def test_result_once_and_new_party_has_new_state():
    w = World()
    aid = w.start()
    w.move(aid, "alice")
    last = w.move_request(aid, "bob")
    receipt = w.move(aid, "bob", last)
    assert w.move(aid, "bob", last) == receipt
    result = deepcopy(w.store.records["activity_result_" + aid])
    assert w.record(aid)["lifecycle"] == "completed"
    assert w.host.list_sessions(w.actor("alice"), "friday")["active"] is None
    b = w.start()
    assert b != aid
    assert w.view(b, "alice").view["score"] == 0
    assert w.store.records["activity_result_" + aid] == result


def test_final_review_requires_all_players():
    w = World(ReviewModule())
    aid = w.start()
    w.move(aid, "alice")
    w.move(aid, "bob")
    assert w.record(aid)["lifecycle"] == "final_review"
    assert "activity_result_" + aid not in w.store.records
    w.intent(aid, "alice", "review_confirm")
    assert w.record(aid)["lifecycle"] == "final_review"
    w.intent(aid, "bob", "review_confirm")
    assert w.record(aid)["lifecycle"] == "completed"


def test_assistant_context_public_only_and_actual_rules():
    w = World()
    assert w.host.assistant_context(w.actor("alice"), "friday", w.proof("alice")) is None
    aid = w.start()
    ctx = w.host.assistant_context(w.actor("alice"), "friday", w.proof("alice"))
    assert ctx["activity_id"] == aid and ctx["rules"].endswith("2.")
    assert "private" not in ctx["public_summary"] and "secrets" not in str(ctx)
    w.denied.add("alice")
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        w.host.assistant_context(w.actor("alice"), "friday", w.proof("alice"))


def test_next_game_lobby_dedup_and_fresh_consent():
    from sameplace.activities.lobby import Guest, NextGameLobby
    from sameplace.activities.session_models import Roster

    w = World()
    aid = w.start()
    lobby = NextGameLobby("meeting_friday")
    guests = tuple(Guest(p.public_id(uid), uid) for uid in ("alice", "bob"))
    lobby.reconcile(guests, active_game=False)
    newcomer = Guest(p.public_id("carol"), "New guest")
    lobby.reconcile((*guests, newcomer), active_game=True)
    assert lobby.snapshot(guests[0].public_id)["arrivals"] == [
        {"id": newcomer.public_id, "name": "New guest"}
    ]
    lobby.reconcile(guests, active_game=True)
    lobby.reconcile((*guests, newcomer), active_game=True)
    assert not lobby.snapshot(guests[0].public_id)["arrivals"]
    organizer = guests[0].public_id
    roster = Roster.model_validate(w.create_request().model_dump(exclude={"request_id"}))
    lobby.propose(organizer, lobby.revision, organizer=True, roster=roster)
    lobby.intent(organizer, lobby.revision, "play")
    lobby.intent(newcomer.public_id, lobby.revision, "play")
    lobby.intent(guests[1].public_id, lobby.revision, "company")
    with pytest.raises(RoomError, match="INVALID_ROSTER"):
        lobby.select(organizer, lobby.revision, [organizer, guests[1].public_id], organizer=True)
    lobby.select(organizer, lobby.revision, [organizer, newcomer.public_id], organizer=True)

    def create(command):
        return w.host.create(w.actor("alice"), "friday", command, w.proof("alice"))

    with pytest.raises(RoomError, match="ACTIVITY_SLOT_OCCUPIED"):
        lobby.promote(organizer, lobby.revision, organizer=True, create=create)
    assert w.record(aid)["lifecycle"] == "running"
    w.move(aid, "alice")
    w.move(aid, "bob")
    result = lobby.promote(organizer, lobby.revision, organizer=True, create=create)
    assert result["activity_id"] != aid
    fresh = w.record(result["activity_id"])
    assert [s["uid"] for s in fresh["seats"]] == ["alice", "carol"]
    assert not any(s["ready"] for s in fresh["seats"])
    assert lobby.snapshot(organizer)["proposal_id"] is None


def test_archive_fence_is_atomic_with_room_change():
    w = World()
    aid = w.start()
    before = deepcopy(w.store.records["activity_state_" + aid])

    def archive(unit):
        key = "room_" + "a" * 32
        room = unit.get(key)
        room["status"] = "archived"
        assert w.host.fence_room_change(unit, room)
        unit.set(key, room)

    w.store.run(archive)
    assert w.record(aid)["lifecycle"] == "paused"
    assert w.store.records[p.lock_key("alice")]["activity_id"] is None
    assert w.store.records["activity_state_" + aid] == before


def test_deadline_is_server_authoritative_and_stale_callback_noop():
    w = World()
    aid = w.start()
    revision = w.record(aid)["revision"]
    assert not w.host.finalize_deadline(w.actor("alice"), "friday", w.proof("alice"), aid, revision)
    w.clock += 10001
    assert w.host.finalize_deadline(w.actor("alice"), "friday", w.proof("alice"), aid, revision)
    assert w.record(aid)["lifecycle"] == "paused"
    assert not w.host.finalize_deadline(w.actor("alice"), "friday", w.proof("alice"), aid, revision)


class RankedModule(PausableModule):
    def manifest(self):
        value = super().manifest()
        value.capabilities.rankings = True
        return value

    def ranking_delta(self, result, seat_ids):
        return {seat: {"points": result["score"]} for seat in seat_ids}


def test_rankings_committed_once_with_final_result():
    w = World(RankedModule())
    aid = w.start()
    w.move(aid, "alice")
    last = w.move_request(aid, "bob")
    receipt = w.move(aid, "bob", last)
    result = w.store.records["activity_result_" + aid]
    assert result["ranking_family"]
    rank_rows = {
        key: value for key, value in w.store.records.items() if key.startswith("activity_rank_")
    }
    assert len(rank_rows) == 4
    assert all(row["games"] == 1 and row["metrics"] == {"points": 2} for row in rank_rows.values())
    assert w.move(aid, "bob", last) == receipt
    assert rank_rows == {
        key: value for key, value in w.store.records.items() if key.startswith("activity_rank_")
    }


def test_private_template_revisions_reusable_without_mutating_existing_rules():
    from sameplace.activities.templates import TemplateDraft, TemplateLibrary, TemplateRevision

    w = World()
    library = TemplateLibrary(w.store, w.registry, w.access)
    command = TemplateDraft(
        request_id=uuid4().hex,
        name="Evening game",
        module=module_ref(w.module.manifest()),
        player_count=2,
        config={"limit": 2},
    )
    created = library.create(w.actor("alice"), "friday", command)
    assert library.create(w.actor("alice"), "friday", command) == created
    tid = created["template_id"]
    revision = TemplateRevision(
        **command.model_dump(exclude={"request_id", "config"}),
        request_id=uuid4().hex,
        config={"limit": 4},
        template_id=tid,
        expected_revision=1,
    )
    assert library.revise(w.actor("alice"), "sunday", revision)["revision"] == 2
    assert library.read(w.actor("alice"), "sunday", tid, 1)["config"] == {"limit": 2}
    assert library.read(w.actor("alice"), "friday", tid, 2)["config"] == {"limit": 4}
    with pytest.raises(RoomError, match="TEMPLATE_NOT_FOUND"):
        library.read(w.actor("bob"), "friday", tid, 1)


def test_assistant_in_transaction_port_never_reads_private_player_projection():
    w = World()
    aid = w.start()
    presence = {
        "room_id": "a" * 32,
        "meeting_id": "meeting_friday",
        "activity": "not_the_game",
        "people": [(uid, uid, False) for uid in ("alice", "bob", "carol")],
    }

    def read(unit):
        room = w.host.rooms.authorized_room(unit, "friday", w.actor("alice"))
        return w.host.assistant_context_for_presence(unit, room, "alice", presence)

    ctx = w.store.run(read)
    assert ctx["activity_id"] == aid
    assert ctx["rules"] and "private" not in ctx["public_summary"]
    assert "not_the_game" not in str(ctx)
