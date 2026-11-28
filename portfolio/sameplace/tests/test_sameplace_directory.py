"""Private discovery and direct invitations, with no provider calls."""

from uuid import uuid4
import pytest
from sameplace.rooms import models as r
from sameplace.rooms.service import RoomError, RoomService, room_key
from sameplace.rooms.store import MemoryStore
from sameplace.social import models as m
from sameplace.social import directory_models as d
from sameplace.social.directory import DirectoryService
from sameplace.social.directory_policy import DIRECTORY_KEY
from sameplace.social.hub import Hub
from sameplace.social.service import SocialService, public_id


def cmd(model, **values):
    return model(request_id=uuid4().hex, **values)


@pytest.fixture
def context():
    now = [1000]
    store = MemoryStore()
    hub = Hub()
    grants = {"owner": True, "friend": True, "other": True, "revoked": True}

    def access(uid):
        return grants.get(uid, False)

    core = RoomService(store, lambda: now[0])
    social = SocialService(store, hub, lambda: now[0], directory_access=access)
    directory = DirectoryService(store, hub, access, lambda: now[0])
    owner = r.Actor(uid="owner", platform_owner=True, verified_email="owner@example.invalid")
    friend = r.Actor(uid="friend", verified_email="Friend@Example.Invalid")
    other = r.Actor(uid="other", verified_email="other@example.invalid")
    outsider = r.Actor(uid="outsider", verified_email="outsider@example.invalid")
    room = core.create(owner, cmd(r.CreateRoom, slug="friday", name="Friday", capacity=2))
    for actor, nickname, name in [
        (owner, "Host", "Room Host"),
        (friend, "Fennec", "Example Friend"),
        (other, "Other", "Another Person"),
    ]:
        social.set_profile(
            actor,
            cmd(
                m.Profile,
                nickname=nickname,
                directory_name=name,
                discoverable=True,
                privacy=m.Privacy(),
            ),
        )
    return store, core, social, directory, hub, owner, friend, other, outsider, room, grants, now


def connect_friends(social, owner, friend):
    social.friend(owner, cmd(m.Friend, target=public_id(friend.uid), action="request"))
    social.friend(friend, cmd(m.Friend, target=public_id(owner.uid), action="accept"))


def test_search_by_name_nickname_and_exact_verified_email(context):
    store, _, _, directory, _, owner, friend, *_ = context
    for query in ["friend example", "FENNEC", "friend@example.invalid"]:
        users = directory.search(owner, query)["users"]
        assert len(users) == 1 and users[0]["public_id"] == public_id(friend.uid)
        assert set(users[0]) == {"public_id", "nickname", "avatar", "display_name", "status"}
    assert directory.search(owner, "friend@example") == {"users": []}
    assert "Friend@Example.Invalid" not in str(store.records[DIRECTORY_KEY])
    assert "friend@example.invalid" not in str(store.records[DIRECTORY_KEY])


def test_only_sameplace_access_and_consent(context):
    _, _, social, directory, _, owner, friend, _, outsider, _, grants, _ = context
    with pytest.raises(RoomError):
        directory.search(outsider, "Friend")
    grants[friend.uid] = False
    assert directory.search(owner, "Fennec") == {"users": []}
    with pytest.raises(RoomError):
        social.friend(owner, cmd(m.Friend, target=public_id(friend.uid), action="request"))
    grants[friend.uid] = True
    social.set_profile(
        friend, cmd(m.Profile, nickname="Fennec", privacy=m.Privacy(), discoverable=False)
    )
    assert directory.search(owner, "Fennec") == {"users": []}


def test_blocked_relationship_not_searchable(context):
    _, _, social, directory, _, owner, friend, *_ = context
    social.friend(friend, cmd(m.Friend, target=public_id(owner.uid), action="block"))
    assert directory.search(owner, "Fennec") == {"users": []}


def test_direct_invite_requires_friendship_and_inviter_permission(context):
    _, core, social, directory, _, owner, friend, other, _, room, _, _ = context
    with pytest.raises(RoomError):
        directory.invite(owner, room["slug"], cmd(d.InviteFriend, target=public_id(friend.uid)))
    connect_friends(social, owner, friend)
    with pytest.raises(RoomError):
        directory.invite(other, room["slug"], cmd(d.InviteFriend, target=public_id(friend.uid)))
    with pytest.raises(RoomError):
        core.get(friend, room["slug"])


def test_direct_invite_is_recipient_bound_and_accept_grants_membership(context):
    store, core, social, directory, _, owner, friend, other, _, room, _, _ = context
    connect_friends(social, owner, friend)
    invite_cmd = cmd(d.InviteFriend, target=public_id(friend.uid))
    sent = directory.invite(owner, room["slug"], invite_cmd)
    assert set(sent) == {"id", "sent"}
    assert directory.invite(owner, room["slug"], invite_cmd) == sent
    assert directory.inbox(other) == {"invitations": []}
    assert directory.inbox(friend)["invitations"][0]["id"] == sent["id"]
    with pytest.raises(RoomError):
        directory.answer(other, cmd(d.AnswerInvite, invitation_id=sent["id"], accept=True))
    answer = cmd(d.AnswerInvite, invitation_id=sent["id"], accept=True)
    assert directory.answer(friend, answer)["slug"] == room["slug"]
    assert directory.answer(friend, answer)["slug"] == room["slug"]
    assert core.get(friend, room["slug"])["id"] == room["id"]
    assert directory.inbox(friend) == {"invitations": []}
    assert store.records[room_key(room["id"])]["invites"][sent["id"]]["status"] == "consumed"


def test_direct_invite_respects_revocation_and_consent(context):
    _, core, social, directory, _, owner, friend, _, _, room, grants, _ = context
    connect_friends(social, owner, friend)
    sent = directory.invite(owner, room["slug"], cmd(d.InviteFriend, target=public_id(friend.uid)))
    grants[friend.uid] = False
    with pytest.raises(RoomError):
        directory.answer(friend, cmd(d.AnswerInvite, invitation_id=sent["id"], accept=True))
    grants[friend.uid] = True
    social.set_profile(
        friend, cmd(m.Profile, nickname="Fennec", privacy=m.Privacy(allow_friend_invites=False))
    )
    with pytest.raises(RoomError):
        directory.answer(friend, cmd(d.AnswerInvite, invitation_id=sent["id"], accept=True))
    with pytest.raises(RoomError):
        core.get(friend, room["slug"])


def test_decline_and_expired_invitations_do_not_grant_membership(context):
    _, core, social, directory, _, owner, friend, _, _, room, _, now = context
    connect_friends(social, owner, friend)
    sent = directory.invite(owner, room["slug"], cmd(d.InviteFriend, target=public_id(friend.uid)))
    assert (
        directory.answer(friend, cmd(d.AnswerInvite, invitation_id=sent["id"], accept=False))[
            "accepted"
        ]
        is False
    )
    assert directory.inbox(friend) == {"invitations": []}
    second = directory.invite(
        owner, room["slug"], cmd(d.InviteFriend, target=public_id(friend.uid))
    )
    now[0] += 8 * 86400000
    with pytest.raises(RoomError):
        directory.answer(friend, cmd(d.AnswerInvite, invitation_id=second["id"], accept=True))
    with pytest.raises(RoomError):
        core.get(friend, room["slug"])


def test_archived_or_revoked_invite_is_not_accepted(context):
    _, core, social, directory, _, owner, friend, _, _, room, _, _ = context
    connect_friends(social, owner, friend)
    sent = directory.invite(owner, room["slug"], cmd(d.InviteFriend, target=public_id(friend.uid)))
    current = core.get(owner, room["slug"])
    core.change(owner, room["slug"], "archive", cmd(r.Versioned, version=current["version"]))
    assert directory.inbox(friend) == {"invitations": []}
    with pytest.raises(RoomError):
        directory.answer(friend, cmd(d.AnswerInvite, invitation_id=sent["id"], accept=True))


def test_catalogue_shows_only_authorized_rooms_and_opt_in_presence(context):
    _, core, social, directory, hub, owner, friend, other, _, room, _, _ = context
    connect_friends(social, owner, friend)
    sent = directory.invite(owner, room["slug"], cmd(d.InviteFriend, target=public_id(friend.uid)))
    directory.answer(friend, cmd(d.AnswerInvite, invitation_id=sent["id"], accept=True))
    assert directory.catalogue(other)["rooms"] == []

    def enter(actor):
        token = hub.issue(actor.uid, room["slug"], "https://example.invalid", "synthetic")
        ticket = hub.consume(token, "https://example.invalid")
        return hub.admit(ticket, social.access(actor, room["slug"]), hub.version())

    enter(friend)
    assert directory.catalogue(owner)["rooms"][0]["people"] == []
    social.set_profile(
        friend,
        cmd(m.Profile, nickname="Fennec", privacy=m.Privacy(show_room=True, show_online=True)),
    )
    result = directory.catalogue(owner)["rooms"][0]
    assert result["interior"] == "apartment"
    assert result["people"][0]["public_id"] == public_id(friend.uid)
    assert "uid" not in result["people"][0]


def test_pending_invitation_and_room_access(context):
    _, core, social, directory, _, owner, friend, other, _, room, _, _ = context
    connect_friends(social, owner, friend)
    sent = directory.invite(owner, room["slug"], cmd(d.InviteFriend, target=public_id(friend.uid)))
    assert sent["sent"] is True
    assert directory.contact_rooms(owner, public_id(friend.uid))["rooms"][0]["status"] == "pending"
    assert directory.inbox(friend)["invitations"][0]["slug"] == room["slug"]
    assert directory.inbox(other) == {"invitations": []}
    with pytest.raises(RoomError):
        core.get(friend, room["slug"])
    directory.answer(friend, cmd(d.AnswerInvite, invitation_id=sent["id"], accept=True))
    assert core.get(friend, room["slug"])["id"] == room["id"]
    assert directory.contact_rooms(owner, public_id(friend.uid))["rooms"][0]["status"] == "active"
    assert (
        directory.invite(owner, room["slug"], cmd(d.InviteFriend, target=public_id(friend.uid)))[
            "sent"
        ]
        is False
    )


def test_pending_invitation_revoked_is_not_exposed(context):
    _, core, social, directory, _, owner, friend, _, _, room, _, _ = context
    connect_friends(social, owner, friend)
    sent = directory.invite(owner, room["slug"], cmd(d.InviteFriend, target=public_id(friend.uid)))
    current = core.get(owner, room["slug"])
    core.change(
        owner,
        room["slug"],
        "revoke_invite",
        cmd(r.RevokeInvite, version=current["version"], invite_id=sent["id"]),
    )
    assert directory.inbox(friend) == {"invitations": []}
    assert directory.contact_rooms(owner, public_id(friend.uid))["rooms"][0]["status"] == "none"
