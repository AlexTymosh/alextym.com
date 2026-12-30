"""SP05.8 domain regression contracts; no real provider or production database."""

from uuid import uuid4

import pytest

from sameplace.experience.actions import ExperienceActions, ShortQuestion, CreatorRequest, reserve
from sameplace.experience.book import BookCommand, book_command, project_book
from sameplace.experience.capacity import capacity_guard
from sameplace.experience.creation import prepare_invitations
from sameplace.experience.places import PlaceCreate, PlaceMember, PlacePost, PlaceService
from sameplace.rooms.models import Actor, CreateRoom
from sameplace.rooms.service import RoomError, RoomService
from sameplace.rooms.store import MemoryStore
from sameplace.social.hub import Hub, Meeting, Person
from sameplace.social.service import profile, save


def request_id():
    return uuid4().hex


def owner():
    return Actor(uid="owner", platform_owner=True, verified_email="owner@example.invalid")


def guest():
    return Actor(uid="guest", verified_email="guest@example.invalid")


def test_daily_quota_and_duplicate_reservation():
    store = MemoryStore()
    now = 100_000_000
    rid = request_id()
    store.run(lambda unit: reserve(unit, "assistant", "owner", rid, now))
    with pytest.raises(RoomError, match="REQUEST_ALREADY_RESERVED"):
        store.run(lambda unit: reserve(unit, "assistant", "owner", rid, now))
    for _ in range(4):
        store.run(lambda unit: reserve(unit, "assistant", "owner", request_id(), now))
    with pytest.raises(RoomError, match="DAILY_LIMIT"):
        store.run(lambda unit: reserve(unit, "assistant", "owner", request_id(), now))
    for n in range(5):
        for _ in range(5):
            store.run(lambda unit: reserve(unit, "assistant", f"user-{n}", request_id(), now))
    with pytest.raises(RoomError, match="DAILY_LIMIT"):
        store.run(lambda unit: reserve(unit, "assistant", "new", request_id(), now))
    store.run(lambda unit: reserve(unit, "assistant", "owner", rid, now + 86_400_000))


def test_assistant_only_question_and_membership():
    store = MemoryStore()
    rooms = RoomService(store)
    rooms.create(
        owner(), CreateRoom(request_id=request_id(), slug="demo-room", name="Demo", capacity=3)
    )
    calls = []

    def fake(text):
        calls.append(text)
        return "Short answer"

    actions = ExperienceActions(store, lambda uid: True, assistant=fake)
    question = ShortQuestion(request_id=request_id(), question="What is domino?")
    with pytest.raises(RoomError, match="ROOM_NOT_FOUND"):
        actions.ask(guest(), "demo-room", question)
    assert not calls
    assert actions.ask(owner(), "demo-room", question) == {"answer": "Short answer"}
    assert calls == [question.question]
    with pytest.raises(RoomError, match="REQUEST_ALREADY_RESERVED"):
        actions.ask(owner(), "demo-room", question)
    assert len(calls) == 1
    with pytest.raises(RoomError, match="ASSISTANT_DISABLED"):
        ExperienceActions(store, lambda uid: True).ask(owner(), "demo-room", question)


def test_creator_verified_identity_and_throttling():
    store = MemoryStore()
    calls = []
    actions = ExperienceActions(
        store, lambda uid: True, creator_mail=lambda *args: calls.append(args)
    )
    msg = CreatorRequest(request_id=request_id(), message="Please approve")
    with pytest.raises(RoomError, match="VERIFIED_EMAIL_REQUIRED"):
        actions.request_creator(Actor(uid="other"), msg)
    with pytest.raises(RoomError, match="ALREADY_CREATOR"):
        actions.request_creator(owner(), msg)
    assert actions.request_creator(guest(), msg) == {"submitted": True}
    assert calls == [("guest@example.invalid", "guest", "Please approve")]
    with pytest.raises(RoomError, match="DAILY_LIMIT"):
        actions.request_creator(guest(), CreatorRequest(request_id=request_id(), message="Again"))


def meeting_fixture():
    hub = Hub(clock=lambda: 10.0)
    meeting = Meeting("room-id")
    for uid in ("owner", "guest", "third"):
        meeting.people[uid] = Person(uid, uid, "initials", connections={uid: 100.0})
    hub.meetings["demo-room"] = meeting
    return hub, meeting


def test_capacity_fence_and_occupied():
    hub, _ = meeting_fixture()
    with pytest.raises(RoomError, match="CAPACITY_OCCUPIED"):
        with capacity_guard(hub, "demo-room", 2):
            pytest.fail("must reject before storage mutation")
    old_epoch = hub.epoch
    with capacity_guard(hub, "demo-room", 3):
        assert "demo-room" in hub.capacity_edits
        assert hub.epoch > old_epoch
        with pytest.raises(RoomError, match="RETRY_REALTIME"):
            with capacity_guard(hub, "demo-room", 3):
                pytest.fail("concurrent edit accepted")
    assert not hub.capacity_edits
    assert hub.epoch > old_epoch + 1


def test_book_controller_and_release():
    hub, meeting = meeting_fixture()

    def act(uid, action, activity=None):
        return book_command(
            hub,
            "demo-room",
            uid,
            BookCommand(request_id=request_id(), action=action, activity=activity),
            hub.epoch,
        )

    act("owner", "open")
    with pytest.raises(RoomError, match="BOOK_OCCUPIED"):
        act("guest", "open")
    with pytest.raises(RoomError, match="BOOK_CONTROLLER_REQUIRED"):
        act("guest", "select", "domino")
    act("owner", "select", "preferans")
    assert project_book(meeting) == {"controller": "owner", "activity": "preferans"}
    hub.leave("demo-room", "owner", "owner")
    assert project_book(meeting) is None
    act("guest", "open")
    act("guest", "close")
    assert project_book(meeting) is None


def seed_friends(store):
    def write(unit):
        a, b = profile(unit, "owner"), profile(unit, "guest")
        a["friends"]["guest"] = b["friends"]["owner"] = "accepted"
        b["privacy"]["allow_friend_invites"] = True
        a["contacts"] = {"guest": {"circle": "colleague"}}
        save(unit, a)
        save(unit, b)
        return b["public_id"]

    return store.run(write)


def test_creation_invites_are_not_membership():
    store = MemoryStore()
    seed_friends(store)
    rooms = RoomService(
        store,
        prepare_create=lambda unit, actor, room, cmd, now: prepare_invitations(
            unit, actor, room, cmd, now, lambda uid: True
        ),
    )
    room = rooms.create(
        owner(),
        CreateRoom(
            request_id=request_id(),
            slug="demo-room",
            name="Demo",
            capacity=3,
            invite_groups=["colleague"],
        ),
    )
    assert len(room["invites"]) == 1
    with pytest.raises(RoomError, match="ROOM_NOT_FOUND"):
        rooms.get(guest(), "demo-room")
    assert store.run(lambda unit: len(profile(unit, "guest")["direct_invites"])) == 1


def test_places_explicit_acl_and_no_inheritance():
    store = MemoryStore()
    target = seed_friends(store)
    places = PlaceService(store, lambda uid: True)
    root = places.create(owner(), PlaceCreate(request_id=request_id(), name="Region"))["id"]
    child = places.create(owner(), PlaceCreate(request_id=request_id(), name="Town", parent=root))[
        "id"
    ]
    places.membership(
        owner(), PlaceMember(request_id=request_id(), place_id=root, target=target, enabled=True)
    )
    assert [row["id"] for row in places.list(guest())["places"]] == [root]
    places.post(guest(), PlacePost(request_id=request_id(), place_id=root, text="Hello"))
    assert places.feed(owner(), root)["posts"][0]["text"] == "Hello"
    with pytest.raises(RoomError, match="PLACE_NOT_FOUND"):
        places.feed(guest(), child)
    places.membership(
        owner(), PlaceMember(request_id=request_id(), place_id=root, target=target, enabled=False)
    )
    with pytest.raises(RoomError, match="PLACE_NOT_FOUND"):
        places.feed(guest(), root)


def test_default_group_invitations_respect_exclusions_and_consent():
    store = MemoryStore()
    excluded = seed_friends(store)

    def write(unit):
        a = profile(unit, "owner")
        for uid in ("allowed", "denied", "full"):
            other = profile(unit, uid)
            a["friends"][uid] = other["friends"]["owner"] = "accepted"
            other["privacy"]["allow_friend_invites"] = uid != "denied"
            if uid == "full":
                other["direct_invites"] = [
                    {"id": uuid4().hex, "room_id": "fixture", "expires_at_ms": 9999999999999}
                    for _ in range(30)
                ]
            save(unit, other)
        save(unit, a)

    store.run(write)
    rooms = RoomService(
        store,
        prepare_create=lambda unit, actor, room, cmd, now: prepare_invitations(
            unit, actor, room, cmd, now, lambda uid: True
        ),
    )
    command = CreateRoom(
        request_id=request_id(),
        slug="all-contact-room",
        name="Demo",
        capacity=3,
        invite_groups=["all", "colleague"],
        invite_excluded_targets=[excluded],
    )
    room = rooms.create(owner(), command)
    assert len(room["invites"]) == 1
    assert rooms.create(owner(), command)["id"] == room["id"]
    for uid, count in (("allowed", 1), ("guest", 0), ("denied", 0), ("full", 30)):
        assert store.run(lambda unit: len(profile(unit, uid).get("direct_invites", []))) == count
        with pytest.raises(RoomError):
            rooms.get(Actor(uid=uid), room["slug"])
    assert len(store.run(lambda unit: profile(unit, "allowed")["direct_invites"])) == 1
    with pytest.raises(RoomError, match="REQUEST_CONFLICT"):
        rooms.create(owner(), command.model_copy(update={"invite_excluded_targets": []}))
    for uid, error in (("denied", "NOTIFICATION_CONSENT"), ("full", "INBOX_LIMIT")):
        target = store.run(lambda unit: profile(unit, uid)["public_id"])
        with pytest.raises(RoomError, match=error):
            rooms.create(
                owner(),
                CreateRoom(
                    request_id=request_id(),
                    slug="explicit-target",
                    name="Demo",
                    capacity=2,
                    invite_targets=[target],
                ),
            )


def test_room_creation_empty_exclusions_preserve_old_receipt():
    import json

    from sameplace.rooms.service import hash_value

    store = MemoryStore()
    rooms = RoomService(store)
    command = CreateRoom(request_id=request_id(), slug="old-receipt", name="Demo", capacity=2)
    room = rooms.create(owner(), command)
    old_payload = command.model_dump(exclude={"invite_excluded_targets"})
    old_fingerprint = hash_value(
        json.dumps(["room.create", command.slug, old_payload], sort_keys=True, ensure_ascii=True)
    )

    key = "command_" + hash_value(owner().uid + "\0" + command.request_id)
    assert store.records[key]["fingerprint"] == old_fingerprint
    assert rooms.create(owner(), command)["id"] == room["id"]
