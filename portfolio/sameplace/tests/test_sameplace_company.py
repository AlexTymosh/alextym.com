"""Grant roster discovery regression: account B has never opened SamePlace."""

from uuid import uuid4
import pytest
from pydantic import ValidationError
from sameplace.rooms import models as r
from sameplace.rooms.service import RoomError, RoomService
from sameplace.rooms.store import MemoryStore
from sameplace.social import models as m
from sameplace.social import directory_models as d
from sameplace.social.directory import DirectoryService
from sameplace.social.hub import Hub
from sameplace.social.service import SocialService, profile_key, public_id
from sameplace.social.company import RosterLimiter


def cmd(model, **values):
    return model(request_id=uuid4().hex, **values)


@pytest.fixture
def company():
    store = MemoryStore()
    hub = Hub()
    a = r.Actor(uid="owner", platform_owner=True)
    b = r.Actor(uid="cold-account")
    c = r.Actor(uid="outsider")
    accounts = {
        "owner": {"uid": "owner", "name": "Room Host", "email": "host@example.invalid"},
        "cold-account": {
            "uid": "cold-account",
            "name": "Cold Visitor",
            "email": "visitor@example.invalid",
            "photo_url": None,
        },
    }

    def access(uid):
        return uid in accounts

    def roster(uid=None):
        return (
            list(accounts.values()) if uid is None else ([accounts[uid]] if uid in accounts else [])
        )

    core = RoomService(store)
    social = SocialService(store, hub, directory_access=access, directory_roster=roster)
    directory = DirectoryService(store, hub, access, roster=roster)
    return store, core, social, directory, a, b, c, accounts


def test_unvisited_grantee_is_discoverable_without_write(company):
    store, _, _, directory, a, b, _, _ = company
    for query in ("", "cold", "visitor cold", "VISITOR@EXAMPLE.INVALID"):
        before = dict(store.records)
        result = directory.search(a, query)
        assert result["users"][0]["public_id"] == public_id(b.uid)
        assert result["users"][0]["display_name"] == "Cold Visitor"
        assert "email" not in result["users"][0] and "uid" not in result["users"][0]
        assert before == store.records
    assert profile_key(b.uid) not in store.records
    assert directory.search(a, "visitor@example")["users"] == []


def test_outsider_cannot_search_and_revocation_removes_candidate(company):
    _, _, _, directory, a, b, c, accounts = company
    with pytest.raises(RoomError):
        directory.search(c, "")
    del accounts[b.uid]
    assert directory.search(a, "")["users"] == []


def test_first_twenty_and_paging(company):
    _, _, _, directory, a, _, _, accounts = company
    for n in range(25):
        uid = f"guest-{n:02}"
        accounts[uid] = {"uid": uid, "name": f"Guest {n:02}", "email": ""}
    first = directory.search(a, "")
    second = directory.search(a, "", 20)
    assert len(first["users"]) == 20 and first["has_more"]
    assert len(second["users"]) == 6 and not second["has_more"]
    assert not {p["public_id"] for p in first["users"]} & {p["public_id"] for p in second["users"]}


def test_request_to_cold_account_and_invitation(company):
    _, core, social, directory, a, b, _, _ = company
    room = core.create(a, cmd(r.CreateRoom, slug="company-room", name="Company Room", capacity=2))
    social.friend(a, cmd(m.Friend, target=public_id(b.uid), action="request"))
    assert social.me(b)["friends"][0]["status"] == "incoming"
    social.friend(b, cmd(m.Friend, target=public_id(a.uid), action="accept"))
    sent = directory.invite(a, room["slug"], cmd(d.InviteFriend, target=public_id(b.uid)))
    assert (
        directory.answer(b, cmd(d.AnswerInvite, invitation_id=sent["id"], accept=True))["slug"]
        == room["slug"]
    )
    assert directory.contact_rooms(a, public_id(b.uid))["rooms"][0]["status"] == "active"
    assert directory.contact_rooms(b, public_id(a.uid))["rooms"] == []


def test_grant_supersedes_old_discovery_opt_in_and_uses_alias(company):
    _, _, social, directory, a, b, _, _ = company
    social.set_profile(
        b,
        cmd(
            m.Profile,
            nickname="Fox",
            directory_name="Alias",
            privacy=m.Privacy(),
            discoverable=False,
        ),
    )
    assert directory.search(a, "fox")["users"][0]["display_name"] == "Alias"
    assert directory.search(a, "cold visitor")["users"][0]["display_name"] == "Alias"


def test_contact_preferences_private_and_block_invitation(company):
    _, core, social, directory, a, b, _, _ = company
    room = core.create(a, cmd(r.CreateRoom, slug="company-room", name="Company Room", capacity=2))
    social.friend(a, cmd(m.Friend, target=public_id(b.uid), action="request"))
    social.friend(b, cmd(m.Friend, target=public_id(a.uid), action="accept"))
    directory.contact(
        b,
        cmd(
            d.Contact,
            target=public_id(a.uid),
            description="private note",
            photo_link="https://photos.google.com/share/fixture",
            hide_allow_friend_invites=True,
        ),
    )
    assert directory.search(b, "host")["users"][0]["contact"]["description"] == "private note"
    assert "private note" not in str(directory.search(a, "cold"))
    with pytest.raises(RoomError):
        directory.invite(a, room["slug"], cmd(d.InviteFriend, target=public_id(b.uid)))
    with pytest.raises(ValidationError):
        cmd(d.Contact, target=public_id(a.uid), photo_link="javascript:alert(1)")


def test_roster_limiter_bounds_expensive_reads():
    now = [0]
    limiter = RosterLimiter(lambda: now[0])
    assert all(limiter.allow("one") for _ in range(12))
    assert not limiter.allow("one")
    assert limiter.allow("two")
    now[0] += 60
    assert limiter.allow("one")


def test_contact_visibility_and_room_removal(company):
    store, core, social, directory, a, b, _, _ = company
    room = core.create(a, cmd(r.CreateRoom, slug="company-room", name="Company Room", capacity=2))
    social.friend(a, cmd(m.Friend, target=public_id(b.uid), action="request"))
    social.friend(b, cmd(m.Friend, target=public_id(a.uid), action="accept"))
    sent = directory.invite(a, room["slug"], cmd(d.InviteFriend, target=public_id(b.uid)))
    directory.answer(b, cmd(d.AnswerInvite, invitation_id=sent["id"], accept=True))
    social.set_profile(
        b, cmd(m.Profile, nickname="Visitor", privacy=m.Privacy(show_room=True, show_online=True))
    )
    hub = social.hub
    origin = "https://example.invalid"
    ticket = hub.consume(hub.issue(b.uid, room["slug"], origin, "synthetic"), origin)
    hub.admit(ticket, social.access(b, room["slug"]), hub.version())
    assert directory.catalogue(a)["rooms"][0]["people"]
    directory.contact(b, cmd(d.Contact, target=public_id(a.uid), hide_show_online=True))
    assert directory.catalogue(a)["rooms"][0]["people"] == []
    assert social.me(a)["friends"][0]["presence"] == "hidden"
    entry = directory.contact_rooms(a, public_id(b.uid))["rooms"][0]
    core.change(
        a, room["slug"], "remove", cmd(r.MemberCommand, uid=entry["uid"], version=entry["version"])
    )
    with pytest.raises(RoomError):
        core.get(b, room["slug"])
    assert directory.contact_rooms(a, public_id(b.uid))["rooms"][0]["status"] != "active"
