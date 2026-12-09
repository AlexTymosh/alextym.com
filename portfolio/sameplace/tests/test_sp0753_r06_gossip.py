from types import SimpleNamespace

import pytest

from sameplace.rooms.service import RoomError
from sameplace.social.gossip import accept, cancel_departing, check_proposal, pair_allowed


def person(name, location="lounge"):
    return SimpleNamespace(public_id=name, location=location, role="visit")


def group():
    a, b, c = person("a"), person("b"), person("c")
    meeting = SimpleNamespace(people={"a": a, "b": b, "c": c}, activity_space=None, proposals={})
    return meeting, a, b, c


def test_each_acceptance_moves_only_the_actor():
    meeting, a, b, c = group()
    check_proposal(meeting, a, SimpleNamespace(role="visit", recipients=["b", "c"]))
    proposal = {"sender": "a", "location": "gossip", "responses": {"b": "pending", "c": "pending"}}
    assert a.location == b.location == c.location == "lounge"
    accept(meeting, b, proposal)
    proposal["responses"]["b"] = "accepted"
    assert a.location == c.location == "lounge"
    assert b.location == "gossip"
    accept(meeting, a, proposal)
    assert a.location == "gossip"
    accept(meeting, c, proposal)
    assert c.location == "gossip"


def test_game_members_cannot_invite_or_accept():
    meeting, a, b, _ = group()
    meeting.activity_space = SimpleNamespace(joined={"a"})
    with pytest.raises(RoomError):
        check_proposal(meeting, a, SimpleNamespace(role="visit", recipients=["b"]))
    with pytest.raises(RoomError):
        accept(meeting, b, {"sender": "a", "responses": {"b": "pending"}})


def test_existing_conversation_cannot_be_joined_by_unrelated_proposal():
    meeting, a, b, c = group()
    b.location = "gossip"
    with pytest.raises(RoomError):
        check_proposal(meeting, a, SimpleNamespace(role="visit", recipients=["c"]))


def test_departure_cancels_pending_and_pair_scope_is_hard_boundary():
    meeting, a, _, _ = group()
    proposal = {"sender": "a", "location": "gossip", "responses": {"b": "accepted", "c": "pending"}}
    meeting.proposals["p"] = proposal
    cancel_departing(meeting, a)
    assert proposal["responses"] == {"b": "accepted", "c": "cancelled"}
    assert pair_allowed("gossip", "gossip")
    assert not pair_allowed("lounge", "game-id")
    assert not pair_allowed("gossip", "lounge")
    assert not pair_allowed("game-id", "gossip")
