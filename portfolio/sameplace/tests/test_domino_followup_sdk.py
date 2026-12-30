"""Real ActivityHost/MemoryStore integration; no production credentials or external IO."""

from copy import deepcopy
from uuid import uuid4

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.activities.registry import module_ref
from sameplace.activities.rule_acknowledgments import fingerprint, remember, status
from sameplace.activities.templates import TemplateDraft, TemplateLibrary
from sameplace.contracts.activity_runtime import ActivityCommand
from sameplace.games.domino_activity.adapter import DominoActivity, _pack
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import MemoryStore

from test_domino_activity import DominoWorld
from test_domino_followup_domain import finish, review


def start(w, uids=("alice", "bob", "carol", "dave"), master=None):
    request = w.create_request(uids).model_copy(
        update={
            "config": {"ending": "elimination", "topology": "two", "deal": "auto"},
            "game_master": p.public_id(master) if master else None,
        }
    )
    aid = w.create(request=request)
    w.ready(aid)
    if master:
        w.intent(aid, master, "ready")
    w.intent(aid, "alice", "start")
    return aid


def inject(w, aid, state):
    """Install a deterministic test position through the same transaction and revision port."""

    def change(unit):
        record = p.activity(unit, w.record(aid)["room_id"], aid)
        record["revision"] += 1
        p.write_state(unit, record, w.module, _pack(state))
        p.save_activity(unit, record)

    w.store.run(change)


def command(w, aid, uid, action, payload=None, *, proof=None):
    record = w.record(aid)
    controller = next(s for s in p.controllers(record) if s["uid"] == uid)
    cmd = ActivityCommand(
        request_id=uuid4().hex,
        activity_id=aid,
        expected_revision=record["revision"],
        controller_generation=controller["generation"],
        module=module_ref(w.module.manifest()),
        action=action,
        payload=payload or {},
    )
    return w.move(aid, uid, cmd, proof=proof)


def test_host_retirement_releases_only_eliminated_lock_and_preserves_roster():
    w = DominoWorld()
    aid = start(w)
    s, actor = review()
    inject(w, aid, finish(s, actor))
    stale = w.move_request(aid, "bob")
    command(w, aid, "alice", "confirm_round")
    record = w.record(aid)
    assert record["retired_seats"] == ["seat_2"]
    assert len(record["seats"]) == 4
    assert {x["uid"] for x in p.controllers(record)} == {"alice", "carol", "dave"}
    assert w.store.records[p.lock_key("bob")] == {"activity_id": None}
    assert w.store.records[p.lock_key("carol")] == p.lock_value(record, record["seats"][2])
    with pytest.raises(RoomError, match="ACCESS_DENIED"):
        w.move(aid, "bob", stale)
    observer = w.view(aid, "bob")
    assert observer.role == "spectator" and not observer.actions and "hand" not in observer.view
    assert not w.host.interrupt_meeting(
        record["room_id"], record["meeting_id"], {"alice", "carol", "dave"}
    )
    proof = w.proof("alice", people=("alice", "carol", "dave"))
    assert w.host.reconcile(w.actor("alice"), "friday", proof) is None
    command(w, aid, "alice", "next_round", proof=proof)
    view = w.host.view(w.actor("alice"), "friday", aid, proof)
    assert view.view["stock_count"] == 7 and view.view["hand_counts"]["seat_2"] == 0
    assert w.record(aid)["lifecycle"] == "running"


def test_retired_organizer_transfers_and_can_then_leave():
    w = DominoWorld()
    aid = start(w)
    s, actor = review(loser="seat_1")
    inject(w, aid, finish(s, actor))
    command(w, aid, "alice", "confirm_round")
    record = w.record(aid)
    assert record["retired_seats"] == ["seat_1"]
    assert w.view(aid, "alice").view["hand"] == []
    assert "next_round" in {a.action for a in w.view(aid, "alice").actions}
    assert w.store.records[p.lock_key("alice")] == p.lock_value(record, record["seats"][0])
    w.intent(aid, "alice", "transfer_propose", target=p.public_id("bob"))
    w.intent(aid, "bob", "transfer_accept")
    record = w.record(aid)
    assert record["organizer"] == "bob"
    assert w.store.records[p.lock_key("alice")] == {"activity_id": None}
    assert not w.host.interrupt_meeting(
        record["room_id"], record["meeting_id"], {"bob", "carol", "dave"}
    )
    command(w, aid, "bob", "next_round", proof=w.proof("bob", people=("bob", "carol", "dave")))


def test_retirement_invalid_port_cannot_release_lock_or_reactivate():
    w = DominoWorld()
    aid = start(w)
    before = deepcopy(w.store.records)

    def bad(unit):
        record = p.activity(unit, w.record(aid)["room_id"], aid)
        p.retire_seats(unit, record, ("seat_2", "missing"))

    with pytest.raises(RoomError, match="INVALID_MODULE_TRANSITION"):
        w.store.run(bad)
    assert w.store.records == before


def test_designated_nonplaying_organizer_and_master_privacy():
    w = DominoWorld()
    aid = start(w, ("bob", "carol", "dave"), master="alice")
    s, actor = review(("seat_1", "seat_2", "seat_3"))
    inject(w, aid, finish(s, actor))
    view = w.view(aid, "alice")
    assert view.role == "game_master" and view.viewer_seat_id is None
    assert "hand" not in view.view and "stock_slots" not in view.view
    assert {a.action for a in view.actions} == {"score_adjust", "confirm_round"}
    command(w, aid, "alice", "score_adjust", {"delta": {"seat_2": -10}, "reason": "Correction"})
    assert w.view(aid, "alice").view["scores"]["seat_2"] == 120
    command(w, aid, "alice", "confirm_round")
    command(w, aid, "alice", "next_round")
    assert w.record(aid)["lifecycle"] == "running"


def test_master_is_designated_not_an_arbitrary_spectator():
    w = DominoWorld()
    aid = start(w, ("alice", "bob", "carol"), master="dave")
    s, actor = review(("seat_1", "seat_2", "seat_3"))
    inject(w, aid, finish(s, actor))
    view = w.view(aid, "dave")
    assert {a.action for a in view.actions} == {"score_adjust"}
    command(w, aid, "dave", "score_adjust", {"delta": {"seat_2": -10}, "reason": "Correction"})
    assert w.view(aid, "dave").view["scores"]["seat_2"] == 120
    with pytest.raises(RoomError, match="ILLEGAL_ACTION"):
        command(w, aid, "dave", "confirm_round")


def test_noncontroller_organizer_roster_is_rejected():
    w = DominoWorld()
    with pytest.raises(RoomError, match="INVALID_ROSTER"):
        w.create(request=w.create_request(("bob", "carol")))


def test_rules_confirmation_is_per_actor_and_does_not_replace_ready():
    w = DominoWorld()
    aid = w.create()
    assert not w.view(aid, "alice").view["rules_confirmation"]["previously_confirmed"]
    w.intent(aid, "alice", "ready")
    assert w.view(aid, "alice").view["rules_confirmation"]["previously_confirmed"]
    assert not w.view(aid, "bob").view["rules_confirmation"]["previously_confirmed"]
    w.intent(aid, "alice", "unready")
    assert w.view(aid, "alice").view["rules_confirmation"]["previously_confirmed"]
    with pytest.raises(RoomError, match="PLAYERS_NOT_READY"):
        w.intent(aid, "alice", "start")
    w.ready(aid)
    w.intent(aid, "alice", "start")
    assert w.record(aid)["lifecycle"] == "running"


def test_rule_fingerprint_ignores_technical_version_and_only_remembers_latest():
    store = MemoryStore()
    a = {
        "module": {"module_id": "domino", "module_version": "0.1.0"},
        "config_json": '{"target":125}',
    }
    b = deepcopy(a)
    b["module"]["module_version"] = "0.2.0"
    assert fingerprint(a) == fingerprint(b)
    store.run(lambda unit: remember(unit, "alice", a))
    assert store.run(lambda unit: status(unit, "alice", b))["previously_confirmed"]
    assert not store.run(lambda unit: status(unit, "bob", b))["previously_confirmed"]
    b["config_json"] = '{"target":150}'
    store.run(lambda unit: remember(unit, "alice", b))
    assert not store.run(lambda unit: status(unit, "alice", a))["previously_confirmed"]
    assert len(store.records) == 1


def test_portable_template_copy_preserves_private_owner_scope():
    w = DominoWorld()
    library = TemplateLibrary(w.store, w.registry, w.access)
    draft = TemplateDraft(
        request_id=uuid4().hex,
        name="Spanish rules",
        module=module_ref(w.module.manifest()),
        player_count=2,
        config={"target": 125},
    )
    created = library.create(w.actor("alice"), "friday", draft)
    snapshot = library.read(w.actor("alice"), "friday", created["template_id"], 1)
    with pytest.raises(RoomError, match="TEMPLATE_NOT_FOUND"):
        library.read(w.actor("bob"), "friday", created["template_id"], 1)
    copied = library.create(
        w.actor("bob"),
        "friday",
        draft.model_copy(
            update={
                "request_id": uuid4().hex,
                "name": "My copy",
                "config": {**snapshot["config"], "target": 150},
            }
        ),
    )
    assert copied["template_id"] != created["template_id"]
    assert (
        library.read(w.actor("bob"), "friday", copied["template_id"], 1)["config"]["target"] == 150
    )
    assert (
        library.read(w.actor("alice"), "friday", created["template_id"], 1)["config"]["target"]
        == 125
    )


def test_notebook_pages_are_exact_detached_and_private():
    module = DominoActivity()
    s, actor = review()
    s = finish(s, actor)
    for i in range(16):
        s = module.apply_command(
            _pack(s),
            "score_adjust",
            {"delta": {"seat_2": 1}, "reason": str(i)},
            CommandContext(Viewer("game_master"), i, "seed"),
        ).state
        # Decode the module wrapper for the next iteration.
        from sameplace.games.domino_activity.adapter import _load

        s = _load(s)
    wrapped = _pack(s)
    viewer = Viewer("game_master")
    pages = []
    offset = 0
    while offset is not None:
        page = module.project_notebook_page(wrapped, viewer, offset)
        pages.extend(page["rows"])
        offset = page["next_offset"]
    assert pages == s["journal"] and len(pages) == 17
    pages[0]["kind"] = "tampered"
    assert module.project_notebook_page(wrapped, viewer, 0)["rows"][0]["kind"] == "round"
    with pytest.raises(ActivityError, match="ACTIVITY_NOT_FOUND"):
        module.project_notebook_page(wrapped, Viewer("spectator", spectator_mode="public_board"), 0)
    with pytest.raises(ActivityError, match="INVALID_REQUEST"):
        module.project_notebook_page(wrapped, viewer, 17)


def test_space_launch_requires_explicit_domino_ready_and_replays_create():
    from dataclasses import replace

    from sameplace.rooms import child_rooms

    w = DominoWorld()
    request = w.create_request()
    room_id = w.proof("alice").room_id
    child_id = "c" * 32
    members = ("alice", "bob")
    w.store.run(
        lambda unit: child_rooms.create(
            unit,
            room_id,
            child_id,
            request.module.model_dump(mode="json"),
            p.public_id("alice"),
            [p.public_id(uid) for uid in members],
            True,
        )
    )
    proof = replace(w.proof("alice"), scope_members=members, scope_id=child_id)
    receipt = w.host.create(w.actor("alice"), "friday", request, proof, start=True)
    aid = receipt["activity_id"]
    assert w.record(aid)["lifecycle"] == "configuring"
    assert w.record(aid)["state_revision"] is None
    assert all(not seat["ready"] for seat in w.record(aid)["seats"])
    assert not any(key.startswith("activity_seat_") for key in w.store.records)
    child = w.store.run(lambda unit: child_rooms.find(unit, room_id, child_id))
    assert child["activity_id"] == aid
    before = deepcopy(w.store.records)
    assert w.host.create(w.actor("alice"), "friday", request, proof, start=True) == receipt
    assert w.store.records == before

    def joined(uid):
        return replace(w.proof(uid), scope_members=members, scope_id=child_id, scope_activity=aid)

    with pytest.raises(RoomError, match="PLAYERS_NOT_READY"):
        w.intent(aid, "alice", "start", proof=joined("alice"))
    for uid in members:
        w.intent(aid, uid, "ready", proof=joined(uid))
    w.intent(aid, "alice", "start", proof=joined("alice"))
    assert w.record(aid)["lifecycle"] == "running"
    assert w.record(aid)["state_revision"] is not None
    assert all(w.store.records[p.lock_key(uid)]["activity_id"] == aid for uid in members)


def test_shared_review_deadline_survives_other_clients_and_settles_only_once():
    w = DominoWorld()
    aid = start(w)
    state, actor = review()
    inject(w, aid, state)
    player = next(seat["uid"] for seat in w.record(aid)["seats"] if seat["seat_id"] == actor)
    command(
        w, aid, player, "place", {"placements": [{"tile": "2:2", "end": "1:2/0"}], "closed": True}
    )
    review_revision = w.record(aid)["revision"]
    assert w.record(aid)["deadline_ms"] == w.clock + 5_000
    w.clock += 2_000
    command(w, aid, "bob", "hold_auto_deal")
    for uid in ("alice", "bob", "carol"):
        info = w.view(aid, uid)
        assert info.view["round_hold_by"] == "seat_2"
        assert ("shuffle_now" in {a.action for a in info.actions}) == (uid == "bob")
    revision = w.record(aid)["revision"]
    deadline = w.record(aid)["deadline_ms"]
    assert deadline == w.clock + 180_000

    def expire(expected):
        return w.host.finalize_deadline(w.actor("alice"), "friday", w.proof("alice"), aid, expected)

    w.clock = deadline - 1
    assert not expire(revision)
    w.clock += 1
    assert not expire(review_revision)
    assert expire(revision)
    assert not expire(revision)
    assert w.record(aid)["revision"] == revision + 1
