"""Durable room, live admission and presentation-envelope regression cases."""

from threading import RLock
from types import SimpleNamespace as NS

import pytest
from pydantic import ValidationError

from sameplace.activities import persistence as p, space_runtime
from sameplace.activities.spaces import SpaceRequest, channel
from sameplace.contracts.activity_runtime import ModuleRef
from sameplace.contracts.presentation_events import PresentationEvent, committed_events
from sameplace.rooms import child_rooms as rooms
from sameplace.rooms.service import RoomError, require
from sameplace.rooms.store import MemoryStore

ROOT = "a" * 32
CHILD = "b" * 32
GAME = "c" * 32
CONNECTION = "d" * 32
MODULE = ModuleRef(
    module_id="preferans",
    module_version="0.2.0",
    contract_version=1,
    state_schema_version=2,
    rules_schema_version=1,
)
REF = MODULE.model_dump(mode="json")
OWNER, GUEST, OUTSIDER = [p.public_id(uid) for uid in ("owner", "guest", "other")]


def test_child_grant_and_atomic_session_binding():
    store = MemoryStore()
    store.run(lambda u: rooms.create(u, ROOT, CHILD, REF, OWNER, [OWNER], True))
    with pytest.raises(RoomError):
        store.run(lambda u: rooms.bind(u, ROOT, CHILD, GAME, REF, [OWNER, GUEST]))
    assert store.run(lambda u: rooms.find(u, ROOT, CHILD))["activity_id"] is None
    store.run(lambda u: rooms.grant(u, ROOT, CHILD, GUEST))
    store.run(lambda u: rooms.grant(u, ROOT, CHILD, GUEST))
    store.run(lambda u: rooms.bind(u, ROOT, CHILD, GAME, REF, [OWNER, GUEST]))
    row = store.run(lambda u: rooms.find(u, ROOT, CHILD))
    assert row["activity_id"] == GAME and set(row["grants"]) == {OWNER, GUEST}
    assert rooms.primary(row) == REF
    assert store.run(lambda u: rooms.find(u, "e" * 32, CHILD)) is None
    with pytest.raises(RoomError):
        store.run(lambda u: rooms.bind(u, ROOT, CHILD, "f" * 32, REF, [OWNER]))


def test_transaction_failure_does_not_partially_bind():
    store = MemoryStore()
    store.run(lambda u: rooms.create(u, ROOT, CHILD, REF, OWNER, [OWNER], True))

    def fail(unit):
        rooms.bind(unit, ROOT, CHILD, GAME, REF, [OWNER])
        raise RuntimeError("rolled back")

    with pytest.raises(RuntimeError):
        store.run(fail)
    assert store.run(lambda u: rooms.find(u, ROOT, CHILD))["activity_id"] is None


def test_retirement_and_parent_revocation():
    store = MemoryStore()
    store.run(lambda u: rooms.create(u, ROOT, CHILD, REF, OWNER, [OWNER, GUEST], True, GAME))
    store.run(lambda u: u.set("activity_" + GAME, {"value": "saved"}))
    store.run(lambda u: rooms.prune(u, ROOT, {OWNER}))
    assert store.run(lambda u: rooms.find(u, ROOT, CHILD))["grants"] == [OWNER]
    assert not store.run(lambda u: rooms.retire(u, ROOT, CHILD, terminal=False))
    assert store.run(lambda u: rooms.retire(u, ROOT, CHILD, terminal=True))
    assert store.run(lambda u: u.get("activity_" + GAME)) == {"value": "saved"}


def test_room_limit_and_duplicate_activity_binding():
    store = MemoryStore()
    store.run(lambda u: rooms.create(u, ROOT, CHILD, REF, OWNER, [OWNER], True, GAME))
    with pytest.raises(RoomError):
        store.run(lambda u: rooms.create(u, ROOT, "e" * 32, REF, OWNER, [OWNER], True, GAME))
    for i in range(rooms.MAX_ROOMS - 1):
        store.run(lambda u: rooms.create(u, ROOT, f"{i:032x}", REF, OWNER, [OWNER], True))
    with pytest.raises(RoomError):
        store.run(lambda u: rooms.create(u, ROOT, "f" * 32, REF, OWNER, [OWNER], True))


class World:
    """Real space coordinator + transactional memory store; injected transport/ACL ports."""

    def __init__(self, monkeypatch):
        self.store = MemoryStore()
        self.room = {
            "id": ROOT,
            "owner_uid": "owner",
            "members": {
                "owner": {"status": "active", "roles": ["organizer"]},
                "guest": {"status": "active", "roles": []},
                "other": {"status": "active", "roles": []},
            },
        }
        self.meeting = NS(
            id="1" * 32,
            room_id=ROOT,
            activity_space=None,
            activity_space_mutating=False,
            activity_revision=0,
            sequence=0,
            people={
                uid: NS(public_id=p.public_id(uid), nickname=uid, location="lounge", role="visit")
                for uid in self.room["members"]
            },
        )
        self.proof = NS(
            connections=tuple((uid, (CONNECTION,)) for uid in self.room["members"]),
            room_id=ROOT,
            meeting_id=self.meeting.id,
        )
        self.hub = NS(
            lock=RLock(),
            meetings={"test": self.meeting},
            version=lambda: 0,
            clock=lambda: 10,
            _touch=lambda meeting: None,
        )
        self.denied = set()
        self.departed = []
        self.runtime = NS(
            hub=self.hub,
            presence=NS(verify=lambda *args: self.proof),
            registry=NS(activate=lambda *args: None, resolve_saved=lambda *args: None),
            access_for=self.access,
            departure=lambda *args: self.departed.append(args),
        )
        self.host = NS(
            store=self.store,
            rooms=NS(authorized_room=self.authorized),
            _epoch=lambda unit: None,
            _present=lambda *args: None,
            _organizer=lambda room, rec, uid: uid == "owner",
            _controller=lambda rec, uid: next((s for s in rec["seats"] if s["uid"] == uid), None),
        )
        monkeypatch.setattr(space_runtime, "profile", lambda unit, uid: {"uid": uid, "friends": {}})
        monkeypatch.setattr(
            space_runtime,
            "invitation_people",
            lambda unit, actor, live: {p.public_id(uid): {"uid": uid} for uid in live},
        )

    def authorized(self, unit, slug, actor):
        require(self.room["members"][actor.uid]["status"] == "active", 404, "ROOM_NOT_FOUND")
        return self.room

    def access(self, unit, room, uid, ref):
        return NS(permits=lambda: uid not in self.denied, allows_new=lambda: uid not in self.denied)

    def action(self, uid, action, **fields):
        return space_runtime.space_action(
            self.runtime,
            self.host,
            NS(uid=uid),
            "test",
            self.proof,
            SpaceRequest(connection_id=CONNECTION, action=action, **fields),
        )

    def directory(self, uid):
        space = self.meeting.activity_space
        return self.store.run(
            lambda unit: space_runtime.directory(
                unit,
                self.runtime,
                self.room,
                NS(uid=uid),
                space.id if space else None,
                len(space.joined) if space else 0,
            )
        )

    def invite(self):
        child = self.action("owner", "invite", module=MODULE, recipients=[GUEST], isolate=True)[
            "space"
        ]["id"]
        self.action("owner", "answer", space_id=child, accept=True)
        return child


def guarded_world(monkeypatch):
    from sameplace.social.hub import Hub, Person
    from sameplace.social.local_chat import LocalChat
    from sameplace.social.gossip_recovery import GossipRecovery
    from sameplace.decor.location_radio import LocationRadio

    w = World(monkeypatch)
    w.meeting.people = {
        uid: Person(p.public_id(uid), uid, "initials", connections={CONNECTION: 100})
        for uid in w.room["members"]
    }
    w.meeting.local_chat = LocalChat()
    w.meeting.local_radio = LocationRadio()
    w.meeting.gossip_recovery = GossipRecovery()
    w.hub.sync_local_chat = lambda meeting: Hub.sync_local_chat(w.hub, meeting)
    w.hub._touch = w.hub.sync_local_chat
    w.hub.sync_local_chat(w.meeting)
    return w


def transition_for(w, uid, request_id):
    location, token = w.meeting.local_chat.memberships[uid]
    return {
        "meeting_id": w.meeting.id,
        "connection_id": CONNECTION,
        "membership_id": token,
        "location_id": location,
        "request_id": request_id,
    }


def test_guarded_activity_replay_cannot_move_user_again(monkeypatch):
    w = guarded_world(monkeypatch)
    child = w.invite()
    proof = transition_for(w, "guest", "a" * 32)
    w.action("guest", "answer", space_id=child, accept=True, transition=proof)
    w.action("guest", "leave", space_id=child)
    assert w.action("guest", "answer", space_id=child, accept=True, transition=proof) == {
        "space": None,
        "transition_replayed": True,
    }
    assert channel(w.meeting, "guest") == "lounge"
    stale = {**proof, "request_id": "b" * 32}
    with pytest.raises(RoomError, match="RETRY_REALTIME"):
        w.action("guest", "join", space_id=child, transition=stale)
    assert not w.meeting.activity_space_mutating


def test_guarded_activity_rechecks_source_after_durable_transaction(monkeypatch):
    w = guarded_world(monkeypatch)
    child = w.invite()
    proof = transition_for(w, "guest", "a" * 32)
    original = w.store.run

    def race(callback):
        result = original(callback)
        # A social transition happens while the transaction is outside Hub.lock.
        w.meeting.people["guest"].location = "gossip"
        w.hub.sync_local_chat(w.meeting)
        return result

    monkeypatch.setattr(w.store, "run", race)
    with pytest.raises(RoomError, match="RETRY_REALTIME"):
        w.action("guest", "answer", space_id=child, accept=True, transition=proof)
    assert channel(w.meeting, "guest") == "gossip"
    assert GUEST not in w.meeting.activity_space.joined
    assert not w.meeting.activity_space_mutating


def test_consent_leave_rejoin_and_empty_runtime(monkeypatch):
    w = World(monkeypatch)
    child = w.invite()
    assert not w.directory("guest")
    with pytest.raises(RoomError):
        w.action("other", "join", space_id=child)
    w.action("guest", "answer", space_id=child, accept=True)
    assert w.directory("guest")[0]["id"] == child
    # Admission grants access and immediately moves the consenting participant.
    assert w.meeting.activity_space.joined == {OWNER, GUEST}
    assert w.meeting.activity_space.activity_id is None
    assert w.meeting.people["guest"].location == "table"
    assert channel(w.meeting, "guest") == channel(w.meeting, "owner") == child
    w.action("guest", "leave", space_id=child)
    assert channel(w.meeting, "guest") == "lounge"
    assert w.directory("guest")[0]["can_enter"]
    w.action("owner", "leave", space_id=child)
    assert w.meeting.activity_space is None
    # Reconnection must not recreate vanished ephemeral preparation.
    with pytest.raises(RoomError, match="LOBBY_NOT_FOUND"):
        w.action("guest", "join", space_id=child, existing_only=True)
    assert w.meeting.activity_space is None
    assert not w.meeting.activity_space_mutating
    # Explicit directory entry still supports the existing durable grant.
    assert w.action("guest", "join", space_id=child)["space"]["id"] == child
    assert channel(w.meeting, "guest") == child
    assert w.meeting.people["guest"].location == "table"
    assert not w.meeting.activity_space_mutating


def test_decline_and_entitlement_revocation_do_not_grant_access(monkeypatch):
    w = World(monkeypatch)
    child = w.invite()
    w.action("guest", "answer", space_id=child, accept=False)
    with pytest.raises(RoomError):
        w.action("guest", "join", space_id=child)
    assert not w.directory("guest")
    w.denied.add("owner")
    # Departure must still work after licence revocation.
    w.action("owner", "leave", space_id=child)
    with pytest.raises(RoomError):
        w.action("owner", "join", space_id=child)
    assert not w.meeting.activity_space_mutating


def test_legacy_saved_room_reopens_same_game_identity(monkeypatch):
    w = World(monkeypatch)
    record = {
        "id": GAME,
        "schema_version": 1,
        "room_id": ROOT,
        "module": REF,
        "organizer": "owner",
        "seats": [{"uid": "guest"}],
        "game_master": None,
        "lifecycle": "paused",
    }

    def seed(unit):
        unit.set("activity_" + GAME, record)
        idx = p.index(unit, ROOT)
        idx["ids"] = idx["unfinished"] = [GAME]
        p.save_index(unit, ROOT, idx)

    w.store.run(seed)
    assert w.directory("guest")[0]["id"] == GAME
    assert not w.directory("other")
    assert w.action("guest", "join", space_id=GAME)["space"]["activity_id"] == GAME
    assert w.store.run(lambda u: rooms.by_session(u, ROOT, GAME))["id"] == GAME
    w.action("guest", "leave", space_id=GAME)
    assert w.action("owner", "join", space_id=GAME)["space"]["activity_id"] == GAME
    assert len(w.store.run(lambda u: rooms.load(u, ROOT))["rooms"]) == 1
    assert w.store.run(lambda u: p.activity(u, ROOT, GAME)) == record


def test_presentation_event_identity_and_legacy_fallback():
    rows = [
        {"revision": 5, "kind": "old", "payload_json": "{}"},
        {"revision": 6, "ordinal": 0, "kind": "round.completed", "payload_json": "{}"},
        {"revision": 6, "ordinal": 1, "kind": "game.completed", "payload_json": "{}"},
    ]
    events = committed_events(GAME, rows)
    assert [(e.activity_id, e.revision, e.ordinal) for e in events] == [(GAME, 6, 0), (GAME, 6, 1)]
    with pytest.raises(ValidationError):
        PresentationEvent(activity_id=GAME, revision=1, ordinal=-1, kind="test", payload={})
    with pytest.raises(ValidationError):
        PresentationEvent(
            activity_id=GAME, revision=1, ordinal=1, kind="test", payload={}, private_hand=[]
        )


def test_join_dto_rejects_game_configuration():
    assert SpaceRequest(connection_id=CONNECTION, action="join", space_id=CHILD).action == "join"
    with pytest.raises(ValidationError):
        SpaceRequest(connection_id=CONNECTION, action="join", space_id=CHILD, module=MODULE)


def test_invitation_status_is_private_to_joined_members(monkeypatch):
    w = World(monkeypatch)
    child = w.action("owner", "invite", module=MODULE, recipients=[GUEST, OUTSIDER], isolate=True)[
        "space"
    ]["id"]
    pending = space_runtime.projection(w.meeting, "guest")
    assert "invitation_statuses" not in pending
    assert channel(w.meeting, "owner") == "lounge"
    assert space_runtime.projection(w.meeting, "owner")["state"] == "invited"
    w.action("owner", "answer", space_id=child, accept=True)
    w.action("guest", "answer", space_id=child, accept=True)
    w.action("other", "answer", space_id=child, accept=False)
    statuses = {
        row["id"]: row
        for row in space_runtime.projection(w.meeting, "guest")["invitation_statuses"]
    }
    assert statuses[OWNER]["status"] == statuses[GUEST]["status"] == "joined"
    assert statuses[OUTSIDER]["status"] == "declined" and statuses[OUTSIDER]["name"] == "other"
    assert space_runtime.projection(w.meeting, "other") is None


def test_shared_setup_requires_organizer(monkeypatch):
    from sameplace.activities.session_models import LobbyConfiguration

    w = World(monkeypatch)
    w.host.validate_lobby_config = lambda unit, room, actor, cfg: cfg
    child = w.invite()
    w.action("guest", "answer", space_id=child, accept=True)
    cfg = LobbyConfiguration(
        module=MODULE,
        config={"dealer": 2, "parameters": {"pool_target": 20}},
        player_count=3,
        spectator_mode="public_board",
    )
    with pytest.raises(RoomError):
        w.action("guest", "setup", space_id=child, configuration=cfg)
    w.action("owner", "setup", space_id=child, configuration=cfg)
    assert space_runtime.projection(w.meeting, "guest")["setup"] == cfg.model_dump(mode="json")


def test_rematch_preserves_result_and_requires_consent(monkeypatch):
    w = World(monkeypatch)
    child = w.invite()
    w.action("guest", "answer", space_id=child, accept=True)
    record = {
        "id": GAME,
        "schema_version": 1,
        "room_id": ROOT,
        "module": REF,
        "organizer": "owner",
        "seats": [{"uid": "owner"}, {"uid": "guest"}],
        "game_master": None,
        "lifecycle": "completed",
    }

    def seed(unit):
        rooms.bind(unit, ROOT, child, GAME, REF, [OWNER, GUEST])
        unit.set("activity_" + GAME, record)
        unit.set("activity_result_" + GAME, {"result_json": "saved"})

    w.store.run(seed)
    w.meeting.activity_space.activity_id = GAME
    with pytest.raises(RoomError):
        w.action("owner", "restart", space_id=child, expected_activity_id=GAME)
    with pytest.raises(RoomError):
        w.action("guest", "again", space_id=child, expected_activity_id="f" * 32)
    w.action("guest", "again", space_id=child, expected_activity_id=GAME)
    w.action("owner", "again", space_id=child, expected_activity_id=GAME)
    with pytest.raises(RoomError):
        w.action("guest", "restart", space_id=child, expected_activity_id=GAME)
    w.action("owner", "restart", space_id=child, expected_activity_id=GAME)
    projection = space_runtime.projection(w.meeting, "guest")
    assert projection["activity_id"] is None and projection["setup_generation"] == 1
    assert w.store.run(lambda u: rooms.find(u, ROOT, child))["activity_id"] is None
    assert w.store.run(lambda u: u.get("activity_result_" + GAME)) == {"result_json": "saved"}
    assert w.store.run(lambda u: p.activity(u, ROOT, GAME)) == record


def test_reset_completed_rejects_unfinished_binding():
    store = MemoryStore()
    store.run(lambda u: rooms.create(u, ROOT, CHILD, REF, OWNER, [OWNER], True, GAME))
    with pytest.raises(RoomError):
        store.run(lambda u: rooms.reset_completed(u, ROOT, CHILD, GAME, terminal=False))
    assert store.run(lambda u: rooms.find(u, ROOT, CHILD))["activity_id"] == GAME


def test_guest_can_enter_before_inviting_organizer(monkeypatch):
    w = World(monkeypatch)
    invitation = w.action("owner", "invite", module=MODULE, recipients=[GUEST], isolate=True)[
        "space"
    ]
    assert invitation["state"] == "invited" and invitation["members"] == []
    assert channel(w.meeting, "owner") == "lounge"
    w.action("guest", "answer", space_id=invitation["id"], accept=True)
    guest = space_runtime.projection(w.meeting, "guest")
    assert guest["members"] == [GUEST] and guest["organizer_id"] == OWNER
    assert {r["id"]: r["status"] for r in guest["invitation_statuses"]}[OWNER] == "pending"
    w.action("owner", "answer", space_id=invitation["id"], accept=True)
    assert set(space_runtime.projection(w.meeting, "guest")["members"]) == {OWNER, GUEST}


def test_predeal_swap_requires_admitted_roster_and_unanimous_consent(monkeypatch):
    w = World(monkeypatch)
    child = w.action("owner", "invite", module=MODULE, recipients=[GUEST, OUTSIDER], isolate=True)[
        "space"
    ]["id"]
    w.action("owner", "answer", space_id=child, accept=True)
    w.action("guest", "answer", space_id=child, accept=True)
    w.action("other", "answer", space_id=child, accept=True)
    s = w.meeting.activity_space
    before = list(s.predeal.order)
    w.action(
        "owner",
        "seat_swap_offer",
        space_id=child,
        seat_revision=s.predeal.revision,
        seat_target=GUEST,
    )
    with pytest.raises(RoomError):
        w.action(
            "owner", "seat_swap_vote", space_id=child, seat_revision=s.predeal.revision, accept=True
        )
    w.action(
        "guest", "seat_swap_vote", space_id=child, seat_revision=s.predeal.revision, accept=True
    )
    assert s.predeal.order == before
    w.action(
        "other", "seat_swap_vote", space_id=child, seat_revision=s.predeal.revision, accept=True
    )
    expected = before[:]
    a, b = expected.index(OWNER), expected.index(GUEST)
    expected[a], expected[b] = expected[b], expected[a]
    assert s.predeal.order == expected
    assert s.predeal.proposal is None
    w.action(
        "owner",
        "seat_swap_offer",
        space_id=child,
        seat_revision=s.predeal.revision,
        seat_target=GUEST,
    )
    w.action("guest", "leave", space_id=child)
    assert s.predeal.proposal is None and s.predeal.order == []


def _seed_empty_game(w, child, owner=OWNER):
    w.store.run(lambda unit: rooms.create(unit, ROOT, child, REF, owner, [owner], True))


def test_retire_drafts_is_atomic_and_does_not_change_saved_game(monkeypatch):
    w = guarded_world(monkeypatch)
    other = "e" * 32
    saved = "f" * 32
    _seed_empty_game(w, CHILD)
    _seed_empty_game(w, other)
    w.store.run(lambda unit: rooms.create(unit, ROOT, saved, REF, OWNER, [OWNER], True, GAME))
    w.store.run(lambda unit: unit.set("activity_" + GAME, {"saved": True}))
    proof = transition_for(w, "owner", "a" * 32)
    with pytest.raises(RoomError, match="STALE_VERSION"):
        w.action("owner", "retire_drafts", draft_ids=[CHILD, saved], transition=proof)
    assert w.store.run(lambda unit: rooms.find(unit, ROOT, CHILD)) is not None
    assert not w.meeting.activity_space_mutating
    result = w.action("owner", "retire_drafts", draft_ids=[CHILD, other], transition=proof)
    assert result == {"retired": [CHILD, other]}
    assert w.action("owner", "retire_drafts", draft_ids=[CHILD, other], transition=proof) == {
        "transition_replayed": True
    }
    assert w.store.run(lambda unit: rooms.find(unit, ROOT, CHILD)) is None
    assert w.store.run(lambda unit: rooms.find(unit, ROOT, other)) is None
    assert w.store.run(lambda unit: rooms.find(unit, ROOT, saved))["activity_id"] == GAME
    assert w.store.run(lambda unit: unit.get("activity_" + GAME)) == {"saved": True}
    assert channel(w.meeting, "owner") == "lounge"
    assert not w.meeting.activity_space_mutating


def test_retire_drafts_requires_owner_and_live_empty_room(monkeypatch):
    w = guarded_world(monkeypatch)
    _seed_empty_game(w, CHILD)
    _seed_empty_game(w, "e" * 32, GUEST)
    with pytest.raises(RoomError):
        w.action(
            "guest",
            "retire_drafts",
            draft_ids=[CHILD],
            transition=transition_for(w, "guest", "a" * 32),
        )
    with pytest.raises(RoomError):
        w.action(
            "owner",
            "retire_drafts",
            draft_ids=[CHILD, "e" * 32],
            transition=transition_for(w, "owner", "b" * 32),
        )
    assert w.store.run(lambda unit: rooms.find(unit, ROOT, CHILD)) is not None
    assert w.directory("owner")[0]["can_retire_draft"] is True
    child = w.invite()
    # Another live location blocks cleanup even for an unrelated empty draft.
    w.action("guest", "answer", space_id=child, accept=True)
    w.action("owner", "leave", space_id=child)
    with pytest.raises(RoomError, match="ACTIVITY_SLOT_OCCUPIED"):
        w.action(
            "owner",
            "retire_drafts",
            draft_ids=[CHILD],
            transition=transition_for(w, "owner", "c" * 32),
        )
    assert not w.meeting.activity_space_mutating
    assert channel(w.meeting, "guest") == child
    assert w.store.run(lambda unit: rooms.find(unit, ROOT, CHILD)) is not None


def test_target_join_rejects_changed_binding_and_lost_preparation(monkeypatch):
    w = guarded_world(monkeypatch)
    _seed_empty_game(w, CHILD)
    proof = transition_for(w, "owner", "a" * 32)
    with pytest.raises(RoomError, match="LOBBY_NOT_FOUND"):
        w.action(
            "owner",
            "join",
            space_id=CHILD,
            existing_only=True,
            target_binding="unbound",
            transition=proof,
        )
    assert w.meeting.activity_space is None
    record = {
        "id": GAME,
        "schema_version": 1,
        "room_id": ROOT,
        "module": REF,
        "organizer": "owner",
        "seats": [],
        "game_master": None,
        "lifecycle": "paused",
    }

    def seed(unit):
        rooms.bind(unit, ROOT, CHILD, GAME, REF, [OWNER])
        unit.set("activity_" + GAME, record)
        idx = p.index(unit, ROOT)
        idx["ids"] = idx["unfinished"] = [GAME]
        p.save_index(unit, ROOT, idx)

    w.store.run(seed)
    with pytest.raises(RoomError, match="STALE_VERSION"):
        w.action(
            "owner",
            "join",
            space_id=CHILD,
            existing_only=True,
            target_binding="unbound",
            transition=proof,
        )
    assert w.meeting.activity_space is None
    result = w.action(
        "owner", "join", space_id=CHILD, existing_only=True, target_binding=GAME, transition=proof
    )
    assert result["space"]["activity_id"] == GAME
    assert not w.meeting.activity_space_mutating


def test_target_and_batch_require_explicit_lounge_proof(monkeypatch):
    w = guarded_world(monkeypatch)
    proof = transition_for(w, "owner", "a" * 32)
    with pytest.raises(ValidationError):
        SpaceRequest(
            connection_id=CONNECTION,
            action="join",
            space_id=CHILD,
            target_binding=GAME,
            existing_only=True,
        )
    for ids in ([], [CHILD, CHILD], [f"{i:032x}" for i in range(13)]):
        with pytest.raises(ValidationError):
            SpaceRequest(
                connection_id=CONNECTION, action="retire_drafts", draft_ids=ids, transition=proof
            )
    with pytest.raises(ValidationError):
        SpaceRequest(
            connection_id=CONNECTION,
            action="retire_drafts",
            draft_ids=[CHILD],
            transition=proof,
            space_id=CHILD,
        )


def test_retire_drafts_holds_admission_reservation(monkeypatch):
    w = guarded_world(monkeypatch)
    _seed_empty_game(w, CHILD)
    original = w.store.run

    def race(operation):
        with pytest.raises(RoomError, match="LOBBY_PROMOTING"):
            w.action("guest", "join", space_id=CHILD)
        return original(operation)

    with monkeypatch.context() as patch:
        patch.setattr(w.store, "run", race)
        w.action(
            "owner",
            "retire_drafts",
            draft_ids=[CHILD],
            transition=transition_for(w, "owner", "a" * 32),
        )
    assert not w.meeting.activity_space_mutating
    assert w.meeting.activity_space is None
    assert w.store.run(lambda unit: rooms.find(unit, ROOT, CHILD)) is None
