"""Invitation-only, non-durable system conversation scope within a meeting."""

from ..rooms.service import require


def in_game(meeting, person):
    space = getattr(meeting, "activity_space", None)
    return bool(space and person.public_id in space.joined)


def eligible(meeting, person):
    return person.location == "lounge" and not in_game(meeting, person)


def check_proposal(meeting, sender, command):
    require(eligible(meeting, sender) and command.role == "visit", 409, "PROPOSAL_INVALID")
    require(not any(p.location == "gossip" for p in meeting.people.values()), 409, "PROPOSAL_LIMIT")
    require(
        not any(
            p["location"] == "gossip" and "pending" in p["responses"].values()
            for p in meeting.proposals.values()
        ),
        409,
        "PROPOSAL_LIMIT",
    )
    allowed = {
        p.public_id for p in meeting.people.values() if p is not sender and eligible(meeting, p)
    }
    require(set(command.recipients) <= allowed, 409, "INVALID_MEMBER")


def accept(meeting, person, proposal):
    sender = next((p for p in meeting.people.values() if p.public_id == proposal["sender"]), None)
    require(sender is not None and eligible(meeting, person), 409, "PROPOSAL_INVALID")
    require(not in_game(meeting, sender), 409, "ACTIVITY_SLOT_OCCUPIED")
    if "accepted" in proposal["responses"].values():
        require(sender.location == "gossip", 409, "PROPOSAL_INVALID")
    else:
        require(eligible(meeting, sender), 409, "PROPOSAL_INVALID")
        require(
            not any(p.location == "gossip" for p in meeting.people.values()), 409, "PROPOSAL_LIMIT"
        )
    sender.location, sender.role = "gossip", "visit"
    person.location, person.role = "gossip", "visit"


def cancel_departing(meeting, person):
    for proposal in meeting.proposals.values():
        if proposal["location"] != "gossip":
            continue
        for target, status in proposal["responses"].items():
            if status == "pending" and (
                proposal["sender"] == person.public_id or target == person.public_id
            ):
                proposal["responses"][target] = "cancelled"


def pair_allowed(left, right):
    return (left == "gossip") == (right == "gossip")
