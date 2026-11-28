"""Presentation must never expand the room membership disclosure boundary."""

from sameplace.social.room_people import architect_names, room_people
from sameplace.social.service import public_id


class Unit:
    def get(self, key):
        return None


def fixture():
    return {
        "owner_uid": "owner",
        "status": "active",
        "members": {
            "owner": {"status": "active", "roles": []},
            "friend": {"status": "active", "roles": ["designer"]},
            "absent": {"status": "active", "roles": []},
            "blocked": {"status": "blocked", "roles": ["designer"]},
        },
    }


def accounts():
    return {
        uid: {"name": uid.title(), "email": "private@example.invalid", "photo_url": None}
        for uid in ("owner", "friend", "absent", "blocked", "outsider")
    }


def test_architects_exclude_blocked_and_fallback_to_owner():
    room = fixture()
    assert architect_names(Unit(), room, accounts()) == ["Friend"]
    room["members"]["friend"]["roles"] = []
    assert architect_names(Unit(), room, accounts()) == ["Owner"]


def test_member_projection_is_presence_scoped():
    data = room_people(Unit(), fixture(), "friend", accounts(), {"owner", "outsider", "blocked"})
    assert {p["public_id"] for p in data["people"]} == {public_id("friend"), public_id("owner")}
    assert all("uid" not in p and "email" not in p for p in data["people"])


def test_owner_management_has_names_but_never_emails_or_outsiders():
    data = room_people(Unit(), fixture(), "owner", accounts(), set())
    assert {p["uid"] for p in data["people"]} == {"owner", "friend", "absent", "blocked"}
    assert all(p["display_name"] and "email" not in p for p in data["people"])
