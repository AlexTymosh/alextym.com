"""SH02: actual transactional room and social services, no provider credentials."""

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from pydantic import ValidationError

from sameplace.rooms import models as r
from sameplace.rooms.service import RoomError, RoomService
from sameplace.rooms.store import MemoryStore
from sameplace.social.directory import DirectoryService
from sameplace.social.hub import Hub
from sameplace.social.models import Profile, Privacy
from sameplace.social.room_groups import GroupCommand, change_groups, groups_key, project_groups
from sameplace.social.service import SocialService


def cmd(model, **values):
    return model(request_id=uuid4().hex, **values)


def error(code, operation):
    with pytest.raises(RoomError) as caught:
        operation()
    assert caught.value.code == code


@pytest.fixture
def setup():
    store = MemoryStore()
    core = RoomService(store, lambda: 100_000)
    hub = Hub(lambda: 100.0, lambda: 100_000)
    social = SocialService(store, hub, lambda: 100_000)
    directory = DirectoryService(store, hub, lambda uid: False, now=lambda: 100_000)
    owner = r.Actor(uid="owner", platform_owner=True)
    guest = r.Actor(uid="guest")
    room = core.create(owner, cmd(r.CreateRoom, slug="friday", name="Friday", capacity=3))
    invite = core.change(
        owner,
        "friday",
        "invite",
        cmd(r.Invite, version=room["version"], target_kind="uid", target=guest.uid),
    )
    core.redeem(guest, cmd(r.Redeem, token=invite["invitation_token"]))
    social.set_profile(guest, cmd(Profile, nickname="Guest", privacy=Privacy()))
    return store, core, social, directory, owner, guest, room["id"]


def act(service, actor, revision, action, **values):
    return change_groups(
        service, actor, cmd(GroupCommand, revision=revision, action=action, **values)
    )


def test_private_groups_many_to_many_and_order(setup):
    store, _, social, directory, owner, guest, room_id = setup
    assert directory.catalogue(owner)["room_groups"] == {"revision": 0, "groups": []}
    assert groups_key(owner.uid) not in store.records
    first = act(social, owner, 0, "create", name="Family")
    a = first["groups"][0]["id"]
    second = act(social, owner, 1, "create", name="Friends")
    b = second["groups"][1]["id"]
    act(social, owner, 2, "add", group_id=a, room_id=room_id)
    act(social, owner, 3, "add", group_id=b, room_id=room_id)
    result = act(social, owner, 4, "move", group_id=b, direction="up")
    assert [g["id"] for g in result["groups"]] == [b, a]
    assert all(g["room_ids"] == [room_id] for g in result["groups"])
    assert directory.catalogue(guest)["room_groups"] == {"revision": 0, "groups": []}
    error("GROUP_NOT_FOUND", lambda: act(social, guest, 0, "delete", group_id=a))
    result = act(social, owner, 5, "delete", group_id=a)
    assert result["groups"] == [{"id": b, "name": "Friends", "room_ids": [room_id]}]
    assert directory.catalogue(owner)["rooms"][0]["id"] == room_id


def test_revision_replay_and_conflict(setup):
    _, _, social, directory, owner, _, _ = setup
    create = cmd(GroupCommand, revision=0, action="create", name="Family")
    first = change_groups(social, owner, create)
    assert change_groups(social, owner, create) == first
    error("STALE_VERSION", lambda: act(social, owner, 0, "create", name="Other"))
    error("GROUP_NAME_CONFLICT", lambda: act(social, owner, 1, "create", name="family"))
    group_id = first["groups"][0]["id"]
    act(social, owner, 1, "rename", group_id=group_id, name="Friends")
    assert change_groups(social, owner, create) == directory.catalogue(owner)["room_groups"]
    conflict = create.model_copy(update={"name": "Other"})
    error("REQUEST_CONFLICT", lambda: change_groups(social, owner, conflict))


def test_archive_restore_and_revocation_projection(setup):
    _, core, social, directory, owner, guest, room_id = setup
    for actor in (owner, guest):
        group = act(social, actor, 0, "create", name="Test")["groups"][0]
        act(social, actor, 1, "add", group_id=group["id"], room_id=room_id)
    version = core.get(owner, "friday")["version"]
    core.change(owner, "friday", "archive", cmd(r.Versioned, version=version))
    assert directory.catalogue(owner)["room_groups"]["groups"][0]["room_ids"] == []
    assert directory.catalogue(guest)["room_groups"]["groups"][0]["room_ids"] == []
    version = core.get(owner, "friday")["version"]
    core.change(owner, "friday", "restore", cmd(r.Versioned, version=version))
    assert directory.catalogue(owner)["room_groups"]["groups"][0]["room_ids"] == [room_id]
    version = core.get(owner, "friday")["version"]
    core.change(owner, "friday", "remove", cmd(r.MemberCommand, version=version, uid=guest.uid))
    group = directory.catalogue(guest)["room_groups"]["groups"][0]
    assert group["room_ids"] == []
    error(
        "ROOM_NOT_FOUND",
        lambda: act(social, guest, 2, "add", group_id=group["id"], room_id=room_id),
    )
    assert act(social, guest, 2, "delete", group_id=group["id"])["groups"] == []


def test_limits_and_command_shape(setup):
    _, _, social, _, owner, _, _ = setup
    for i in range(20):
        result = act(social, owner, i, "create", name=f"Group {i}")
    assert len(result["groups"]) == 20
    error("GROUP_LIMIT", lambda: act(social, owner, 20, "create", name="Overflow"))
    with pytest.raises(ValidationError):
        cmd(GroupCommand, revision=20, action="create", name="", group_id=uuid4().hex)
    with pytest.raises(ValidationError):
        cmd(GroupCommand, revision=20, action="delete", group_id=uuid4().hex, name="Unexpected")


def test_concurrent_writers_one_revision(setup):
    _, _, social, directory, owner, _, _ = setup

    def create(name):
        try:
            return act(social, owner, 0, "create", name=name)
        except RoomError as exc:
            return exc.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(create, ["Family", "Friends"]))
    assert results.count("STALE_VERSION") == 1
    assert directory.catalogue(owner)["room_groups"]["revision"] == 1


def test_projection_never_returns_unavailable_room_ids():
    record = {
        "revision": 3,
        "groups": [{"id": "group", "name": "Private", "room_ids": ["allowed", "hidden"]}],
    }
    assert project_groups(record, {"allowed"}) == {
        "revision": 3,
        "groups": [{"id": "group", "name": "Private", "room_ids": ["allowed"]}],
    }
    assert record["groups"][0]["room_ids"] == ["allowed", "hidden"]


def test_total_reference_limit(setup):
    store, _, social, _, owner, _, room_id = setup
    group = act(social, owner, 0, "create", name="Family")["groups"][0]
    key = groups_key(owner.uid)
    # Seed previously authorized references now unavailable; the durable cap
    # still applies, independently of the visible projection.
    store.records[key]["groups"][0]["room_ids"] = [uuid4().hex for _ in range(100)]
    error(
        "GROUP_LIMIT",
        lambda: act(social, owner, 1, "add", group_id=group["id"], room_id=room_id),
    )
    assert store.records[key]["revision"] == 1
    assert act(social, owner, 1, "delete", group_id=group["id"])["groups"] == []
