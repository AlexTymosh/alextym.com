"""Organizer succession policy and scoped ActivityHost integration (LAUNCH01 L20)."""

from dataclasses import replace
from uuid import uuid4

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.organizer_handoff import DepartureGrace, successor
from sameplace.activities.session_models import SessionIntent
from sameplace.activities.spaces import ActivitySpace
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError

from test_activity_host import World
from test_launch_invitation_lobby import MODULE


def test_grace_rejoin_and_second_departure():
    clock = [1.0]
    grace = DepartureGrace(lambda: clock[0])
    grace.reconcile({"a", "b"}, {"b"})
    assert grace.confirmed({"b"}) == ()
    clock[0] = 90.0
    assert grace.confirmed({"b"}) == ()
    grace.arrive({"a"})
    clock[0] = 200.0
    assert grace.confirmed({"b"}) == ()
    grace.reconcile({"a", "b"}, {"b"})
    clock[0] = 289.9
    assert grace.confirmed({"b"}) == ()
    clock[0] = 290.0
    assert grace.confirmed({"b"}) == ("a",)
    assert grace.confirmed({"a", "b"}) == ()


def test_voluntary_departure_overrides_grace_without_touching_other_members():
    grace = DepartureGrace(lambda: 1.0)
    grace.leave("a")
    grace.leave("b")
    grace.leave("a", voluntary=True)
    assert grace.confirmed({"c"}) == ("a",)
    grace.arrive({"a"})
    assert grace.confirmed({"c"}) == ()


def test_deputy_priority_and_fallback_require_confirmed_departure():
    assert successor("a", set(), {"b", "c"}, "b", "c") is None
    assert successor("a", {"a"}, {"b", "c"}, "b", "c") == "b"
    assert successor("a", {"a"}, {"c"}, "b") is None
    assert successor("a", {"a"}, {"c"}, "b", "c") == "c"
    assert successor("a", {"a"}, {"b"}, None, "c") is None


def test_departure_tracker_is_bounded_and_duplicate_loss_does_not_extend_grace():
    clock = [0.0]
    grace = DepartureGrace(lambda: clock[0])
    grace.leave("old")
    clock[0] = 89.0
    grace.leave("old")
    clock[0] = 90.0
    assert grace.confirmed(set()) == ("old",)
    for i in range(200):
        grace.leave(str(i))
    assert len(grace.deadlines) == 100


def test_preparation_handoff_preserves_joined_company_and_revokes_old_invites():
    a, b, c = (s * 32 for s in "abc")
    space = ActivitySpace("meeting", MODULE, a, [b, c], True, clock=lambda: 1.0)
    space.answer(b, True)
    space.leave(a)
    assert a in space.confirmed_departures()
    prior_id = space.id
    rev = space.lobby.revision
    space.deputy = b
    space.handoff_preparation(b)
    assert space.id == prior_id and space.joined == {b}
    assert space.sender == b and not space.invited and c in space.declined
    assert space.deputy is None and space.lobby.revision > rev


def test_initial_organizer_may_arrive_last_without_premature_handoff():
    clock = [1.0]
    a, b = (s * 32 for s in "ab")
    space = ActivitySpace(
        "meeting", MODULE, a, [b], True, clock=lambda: clock[0], sender_pending=True
    )
    space.answer(b, True)
    assert a not in space.confirmed_departures()
    clock[0] = 121.0
    assert a in space.confirmed_departures()
    space.activity_id = "a" * 32
    assert a not in space.confirmed_departures()


def scoped_world():
    w = World()
    aid = w.start()
    rid = w.proof("alice").room_id
    scope = uuid4().hex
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

    def proof(uid, *, absent=False, confirmed=False, wrong_scope=False):
        people = ("bob", "carol") if absent else ("alice", "bob", "carol")
        return replace(
            w.proof(uid, people=people),
            scope_id=uuid4().hex if wrong_scope else scope,
            scope_activity=aid,
            scope_members=people,
            departed_public_ids=(p.public_id("alice"),) if confirmed else (),
        )

    return w, aid, proof


def appoint(w, aid, proof):
    w.intent(aid, "alice", "deputy_propose", target=p.public_id("bob"), proof=proof("alice"))
    assert w.record(aid).get("deputy") is None
    w.intent(aid, "bob", "deputy_accept", proof=proof("bob"))
    assert w.record(aid)["deputy"] == "bob"
    assert w.record(aid)["organizer"] == "alice"


def test_deputy_is_not_organizer_until_confirmed_departure():
    w, aid, proof = scoped_world()
    appoint(w, aid, proof)
    before = [(s["seat_id"], s["uid"]) for s in w.record(aid)["seats"]]
    with pytest.raises(RoomError):
        w.intent(aid, "bob", "early_discard", proof=proof("bob"))
    w.host.maintain_activity(w.actor("bob"), "friday", proof("bob", absent=True), spaces=True)
    assert w.record(aid)["organizer"] == "alice"
    assert w.record(aid)["lifecycle"] == "paused"
    w.host.maintain_activity(
        w.actor("bob"), "friday", proof("bob", absent=True, confirmed=True), spaces=True
    )
    assert w.record(aid)["organizer"] == "bob"
    assert w.record(aid)["deputy"] is None
    assert w.record(aid)["lifecycle"] == "paused"  # Alice is still a player.
    assert [(s["seat_id"], s["uid"]) for s in w.record(aid)["seats"]] == before
    assert not w.record(aid)["vote"] and not w.record(aid)["transfer"]
    revision = w.record(aid)["revision"]
    w.host.maintain_activity(
        w.actor("bob"), "friday", proof("bob", absent=True, confirmed=True), spaces=True
    )
    assert w.record(aid)["revision"] == revision


def test_no_automatic_fallback_and_explicit_claim_is_acl_fenced():
    w, aid, proof = scoped_world()
    with pytest.raises(RoomError):
        w.intent(aid, "bob", "organizer_claim", proof=proof("bob"))
    w.host.maintain_activity(
        w.actor("bob"), "friday", proof("bob", absent=True, confirmed=True), spaces=True
    )
    assert w.record(aid)["organizer"] == "alice"
    with pytest.raises(RoomError):
        w.intent(aid, "carol", "organizer_claim", proof=proof("carol", absent=True, confirmed=True))
    with pytest.raises(RoomError):
        w.intent(
            aid,
            "bob",
            "organizer_claim",
            proof=proof("bob", absent=True, confirmed=True, wrong_scope=True),
        )
    w.intent(aid, "bob", "organizer_claim", proof=proof("bob", absent=True, confirmed=True))
    assert w.record(aid)["organizer"] == "bob"


def test_revoked_deputy_and_wrong_scope_do_not_receive_authority():
    w, aid, proof = scoped_world()
    appoint(w, aid, proof)
    w.denied.add("bob")
    w.host.maintain_activity(
        w.actor("carol"), "friday", proof("carol", absent=True, confirmed=True), spaces=True
    )
    assert w.record(aid)["organizer"] == "alice"
    w.denied.clear()
    w.host.maintain_activity(
        w.actor("carol"),
        "friday",
        proof("carol", absent=True, confirmed=True, wrong_scope=True),
        spaces=True,
    )
    assert w.record(aid)["organizer"] == "alice"


def test_offer_must_be_accepted_by_its_target_before_expiry():
    w, aid, proof = scoped_world()
    w.intent(aid, "alice", "deputy_propose", target=p.public_id("bob"), proof=proof("alice"))
    with pytest.raises(RoomError):
        w.intent(aid, "carol", "deputy_accept", proof=proof("carol"))
    w.clock += 120_000
    with pytest.raises(RoomError):
        w.intent(aid, "bob", "deputy_accept", proof=proof("bob"))
    assert w.record(aid).get("deputy") is None


def test_accept_receipt_is_idempotent_and_no_duplicate_appointment():
    w, aid, proof = scoped_world()
    w.intent(aid, "alice", "deputy_propose", target=p.public_id("bob"), proof=proof("alice"))
    command = SessionIntent(
        request_id=uuid4().hex,
        activity_id=aid,
        expected_revision=w.record(aid)["revision"],
        action="deputy_accept",
    )
    first = w.host.lifecycle(w.actor("bob"), "friday", command, proof("bob"))
    assert w.host.lifecycle(w.actor("bob"), "friday", command, proof("bob")) == first
    assert w.record(aid)["deputy"] == "bob"
