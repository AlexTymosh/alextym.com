"""Pure policy regression tests; no room/provider dependencies."""

from copy import deepcopy

import pytest
from sameplace.activities.controller_handoff import HandoffError, plan, verify_scope


def position():
    return {
        "id": "game",
        "lifecycle": "paused",
        "previous_phase": "running",
        "pause_reason": "voluntary",
        "organizer": "alice",
        "seats": [
            {"seat_id": "seat_1", "uid": "alice"},
            {"seat_id": "seat_2", "uid": "bob"},
            {"seat_id": "seat_3", "uid": "carol"},
        ],
        "retired_seats": ["seat_3"],
        "occupancy": [],
    }


def proposal(
    record=None, *, present=("alice", "bob", "dave"), seat="seat_2", target="dave", opt=False
):
    record = position() if record is None else record
    controllers = [
        s
        for s in record["seats"]
        if s["seat_id"] not in record["retired_seats"] or s["uid"] == record["organizer"]
    ]
    return plan(record, controllers, seat, target, lambda uid: uid in present, allow_absent=opt)


def accepted(handoff):
    return {**handoff.vote_fields(), "accepted": list(handoff.eligible)}


def test_active_replacement_does_not_mutate_retired_roster():
    record = position()
    before = deepcopy(record)
    handoff = proposal(record)
    assert handoff.eligible == ("alice", "bob", "dave")
    assert handoff.outgoing == "bob" and not handoff.without_outgoing
    handoff.verify_vote(accepted(handoff))
    assert record == before


@pytest.mark.parametrize(
    "seat,target,code",
    [
        ("seat_3", "dave", "NOT_SUPPORTED"),
        ("seat_1", "dave", "NOT_SUPPORTED"),
        ("missing", "dave", "INVALID_ROSTER"),
        ("seat_2", "alice", "INVALID_ROSTER"),
        ("seat_2", "bob", "INVALID_ROSTER"),
        ("seat_2", "carol", "INVALID_ROSTER"),
        ("seat_2", None, "INVALID_ROSTER"),
    ],
)
def test_wrong_seat_or_existing_human(seat, target, code):
    with pytest.raises(HandoffError, match=code):
        proposal(seat=seat, target=target)


@pytest.mark.parametrize(
    "key,value", [("lifecycle", "running"), ("previous_phase", "final_review")]
)
def test_only_paused_running_game(key, value):
    record = position()
    record[key] = value
    with pytest.raises(HandoffError, match="NOT_SUPPORTED"):
        proposal(record)


def test_predecessor_cannot_reenter_as_new_controller():
    record = position()
    record["occupancy"] = [{"outgoing": "dave", "incoming": "bob"}]
    with pytest.raises(HandoffError, match="INVALID_ROSTER"):
        proposal(record)


def test_bounded_occupancy():
    record = position()
    record["occupancy"] = [{"outgoing": "old", "incoming": "bob"}] * 32
    with pytest.raises(HandoffError, match="ACTIVITY_STORAGE_LIMIT"):
        proposal(record)


@pytest.mark.parametrize(
    "reason,opt",
    [
        ("voluntary", True),
        ("restart", True),
        ("entitlement_revoked", True),
        ("participant_unavailable", False),
        ("participant_unavailable", 1),
    ],
)
def test_absence_needs_opt_in_and_proven_departure(reason, opt):
    record = position()
    record["pause_reason"] = reason
    with pytest.raises(HandoffError, match="PLAYERS_NOT_READY"):
        proposal(record, present=("alice", "dave"), opt=opt)


def test_absent_outgoing_requires_remaining_players_and_incoming():
    record = position()
    record["pause_reason"] = "participant_unavailable"
    handoff = proposal(record, present=("alice", "dave"), opt=True)
    assert handoff.without_outgoing and handoff.eligible == ("alice", "dave")
    handoff.verify_vote(accepted(handoff))
    with pytest.raises(HandoffError, match="PLAYERS_NOT_READY"):
        proposal(record, present=("alice",), opt=True)
    with pytest.raises(HandoffError, match="VOTE_UNAVAILABLE"):
        proposal(record, opt=True).verify_vote(accepted(handoff))


@pytest.mark.parametrize("present", [("bob", "dave"), ("alice", "bob")])
def test_all_current_voters_must_be_present(present):
    with pytest.raises(HandoffError, match="PLAYERS_NOT_READY"):
        proposal(present=present)


@pytest.mark.parametrize(
    "field,value",
    [
        ("target", "someone"),
        ("seat_id", "seat_3"),
        ("outgoing_uid", "old"),
        ("organizer_uid", "other"),
        ("without_outgoing", True),
        ("eligible", ["alice", "dave"]),
        ("accepted", ["alice", "dave"]),
        ("accepted", ["alice", "alice", "bob", "dave"]),
    ],
)
def test_stale_or_incomplete_vote_rejected(field, value):
    handoff = proposal()
    vote = accepted(handoff)
    vote[field] = value
    with pytest.raises(HandoffError, match="VOTE_UNAVAILABLE"):
        handoff.verify_vote(vote)


def test_legacy_unanimous_vote_compatible_but_not_absence():
    handoff = proposal()
    vote = accepted(handoff)
    for key in ("outgoing_uid", "organizer_uid", "without_outgoing"):
        del vote[key]
    handoff.verify_vote(vote)
    record = position()
    record["pause_reason"] = "participant_unavailable"
    absent = proposal(record, present=("alice", "dave"), opt=True)
    with pytest.raises(HandoffError, match="VOTE_UNAVAILABLE"):
        absent.verify_vote(vote)


def scope(handoff, child, **overrides):
    arguments = {
        "scope_id": "child",
        "scope_activity": "game",
        "activity_id": "game",
        "scope_members": ("alice", "bob", "dave"),
        "public_id": lambda uid: "public_" + uid,
    }
    arguments.update(overrides)
    verify_scope(handoff, child, **arguments)


def child_room():
    return {
        "id": "child",
        "activity_id": "game",
        "grants": ["public_alice", "public_bob", "public_dave"],
    }


def test_existing_admission_is_read_only():
    child = child_room()
    before = deepcopy(child)
    scope(proposal(), child)
    assert child == before
    scope(proposal(), None, scope_id=None, scope_members=None, scope_activity=None)


@pytest.mark.parametrize(
    "overrides",
    [
        {"scope_id": "other"},
        {"scope_activity": "other"},
        {"scope_members": None},
        {"scope_members": ("alice", "bob")},
        {"activity_id": "other"},
    ],
)
def test_scope_mismatch_is_not_an_invitation(overrides):
    with pytest.raises(HandoffError, match="ACTIVITY_NOT_FOUND"):
        scope(proposal(), child_room(), **overrides)


def test_missing_grant_and_missing_bound_child_rejected():
    child = child_room()
    child["grants"].remove("public_dave")
    before = deepcopy(child)
    with pytest.raises(HandoffError, match="ACTIVITY_NOT_FOUND"):
        scope(proposal(), child)
    assert child == before
    with pytest.raises(HandoffError, match="ACTIVITY_NOT_FOUND"):
        scope(proposal(), None)


def test_absence_does_not_bypass_outgoing_admission():
    record = position()
    record["pause_reason"] = "participant_unavailable"
    handoff = proposal(record, present=("alice", "dave"), opt=True)
    child = child_room()
    scope(handoff, child, scope_members=("alice", "dave"))
    child["grants"].remove("public_bob")
    with pytest.raises(HandoffError, match="ACTIVITY_NOT_FOUND"):
        scope(handoff, child, scope_members=("alice", "dave"))
