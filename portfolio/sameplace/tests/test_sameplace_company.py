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


def test_notebook_projection_is_complete_and_independent_of_directory_page(company):
    store, _, social, directory, a, b, _, accounts = company
    for n in range(24):
        uid = f"notebook-{n:02}"
        accounts[uid] = {"uid": uid, "name": f"Friend {n:02}", "email": ""}
        social.friend(a, cmd(m.Friend, target=public_id(uid), action="request"))
        social.friend(r.Actor(uid=uid), cmd(m.Friend, target=public_id(a.uid), action="accept"))
    before = dict(store.records)
    ordinary = directory.search(a, "")
    assert "contacts" not in ordinary and len(ordinary["users"]) == 20
    snapshot = directory.search(a, "cold", include_contacts=True)
    assert len(snapshot["contacts"]) == 24
    assert snapshot["users"][0]["public_id"] == public_id(b.uid)
    assert public_id(b.uid) not in {item["public_id"] for item in snapshot["contacts"]}
    assert before == store.records
    assert {item["public_id"] for item in snapshot["contacts"]} == {
        item["public_id"] for item in directory.search(a, "", 20, include_contacts=True)["contacts"]
    }
    del accounts["notebook-00"]
    revoked = directory.search(a, "", include_contacts=True)["contacts"]
    assert len(revoked) == 23
    assert public_id("notebook-00") not in {item["public_id"] for item in revoked}
    assert all("uid" not in item and "email" not in item for item in revoked)


def test_notebook_projection_respects_block_and_presence(company):
    _, _, social, directory, a, b, _, _ = company
    social.friend(a, cmd(m.Friend, target=public_id(b.uid), action="request"))
    social.friend(b, cmd(m.Friend, target=public_id(a.uid), action="accept"))
    social.set_profile(b, cmd(m.Profile, nickname="Private", privacy=m.Privacy(show_online=False)))
    contacts = directory.search(a, "unmatched", include_contacts=True)["contacts"]
    assert len(contacts) == 1 and "presence" not in contacts[0]
    social.friend(b, cmd(m.Friend, target=public_id(a.uid), action="block"))
    assert directory.search(a, "", include_contacts=True)["contacts"] == []


def test_explicit_roster_visibility_does_not_revoke_existing_friendship(company):
    store, _, social, directory, a, b, _, accounts = company
    hidden = cmd(
        m.Profile,
        nickname="Fox",
        privacy=m.Privacy(),
        salutation="pani",
        directory_visibility="hidden",
    )
    social.set_profile(b, hidden)
    assert social.me(b)["directory_visibility"] == "hidden"
    assert social.me(b)["salutation"] == "pani"
    for query in ("", "fox", "visitor@example.invalid"):
        assert directory.search(a, query)["users"] == []
    with pytest.raises(RoomError, match="PROFILE_NOT_FOUND"):
        social.friend(a, cmd(m.Friend, target=public_id(b.uid), action="request"))
    # Old profile forms omit the new preferences and cannot erase them.
    old = cmd(m.Profile, nickname="New Fox", privacy=m.Privacy())
    social.set_profile(b, old)
    assert social.me(b)["directory_visibility"] == "hidden"
    assert social.me(b)["salutation"] == "pani"
    assert social.set_profile(b, hidden)["directory_visibility"] == "hidden"
    social.set_profile(
        b, cmd(m.Profile, nickname="Fox", privacy=m.Privacy(), directory_visibility="listed")
    )
    before = dict(store.records)
    row = directory.search(a, "fox")["users"][0]
    assert row["salutation"] == "pani"
    assert "directory_visibility" not in row and "uid" not in row and "email" not in row
    assert store.records == before
    social.friend(a, cmd(m.Friend, target=public_id(b.uid), action="request"))
    social.set_profile(
        b, cmd(m.Profile, nickname="Fox", privacy=m.Privacy(), directory_visibility="hidden")
    )
    assert directory.search(a, "fox")["users"][0]["status"] == "outgoing"
    social.friend(b, cmd(m.Friend, target=public_id(a.uid), action="accept"))
    result = directory.search(a, "", include_contacts=True)
    assert result["contacts"][0]["public_id"] == public_id(b.uid)
    assert result["contacts"][0]["salutation"] == "pani"
    accounts["stranger"] = {"uid": "stranger", "name": "Stranger", "email": ""}
    assert public_id(b.uid) not in {
        item["public_id"] for item in directory.search(r.Actor(uid="stranger"), "")["users"]
    }
    social.set_profile(b, cmd(m.Profile, nickname="Fox", privacy=m.Privacy(), salutation="unset"))
    assert social.me(b)["salutation"] == "unset"
    assert "salutation" not in directory.search(a, "fox")["users"][0]
    social.friend(b, cmd(m.Friend, target=public_id(a.uid), action="block"))
    assert directory.search(a, "", include_contacts=True)["contacts"] == []


def test_profile_preferences_are_strict_and_old_receipts_remain_valid(company):
    import json
    from sameplace.rooms.service import hash_value

    store, _, social, _, _, b, _, _ = company
    for fields in ({"salutation": "unknown"}, {"directory_visibility": "public"}):
        with pytest.raises(ValidationError):
            cmd(m.Profile, nickname="Fox", privacy=m.Privacy(), **fields)
    old = cmd(m.Profile, nickname="Fox", privacy=m.Privacy())
    social.set_profile(b, old)
    key = "command_" + hash_value(b.uid + "\0" + old.request_id)
    for excludes in (
        {"salutation", "directory_visibility"},
        {"salutation", "directory_visibility", "questionnaire"},
    ):
        store.records[key]["fingerprint"] = hash_value(
            json.dumps(
                ["social.profile", b.uid, old.model_dump(exclude=excludes)],
                sort_keys=True,
                ensure_ascii=True,
            )
        )
        assert social.set_profile(b, old)["salutation"] == "unset"
    with pytest.raises(RoomError, match="REQUEST_CONFLICT"):
        social.set_profile(b, old.model_copy(update={"salutation": "pan"}))


def test_explicit_hidden_preference_also_fences_legacy_opt_in_search(company):
    store, _, social, _, a, b, _, accounts = company

    def access(uid):
        return uid in accounts

    legacy = DirectoryService(store, social.hub, access)
    social.set_profile(
        b,
        cmd(
            m.Profile,
            nickname="Fox",
            directory_name="Alias",
            discoverable=True,
            privacy=m.Privacy(),
            directory_visibility="hidden",
        ),
    )
    assert legacy.search(a, "alias")["users"] == []
    social.set_profile(
        b,
        cmd(
            m.Profile,
            nickname="Fox",
            directory_name="Alias",
            discoverable=True,
            privacy=m.Privacy(),
            directory_visibility="listed",
        ),
    )
    assert legacy.search(a, "alias")["users"][0]["public_id"] == public_id(b.uid)
