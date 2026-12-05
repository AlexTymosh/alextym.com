"""Calendar permissions, idempotency and room isolation."""

from uuid import uuid4

import pytest
from pydantic import ValidationError
from sameplace.rooms.models import Actor, CreateRoom
from sameplace.rooms.service import RoomError, RoomService
from sameplace.rooms.store import MemoryStore
from sameplace.social.calendar import CalendarService, CancelEvent, CreateEvent, EventAnswer, Skills
from sameplace.social.service import profile, save
from sameplace.social.company import card
from sameplace.decor.catalog import CREATABLE_BACKGROUNDS


def cmd(model, **kwargs):
    return model(request_id=uuid4().hex, **kwargs)


@pytest.fixture
def fixture():
    store = MemoryStore()
    owner, friend, stranger = (Actor(uid=name) for name in ("owner", "friend", "stranger"))
    owner = owner.model_copy(update={"platform_owner": True})

    def seed(unit):
        a, b = profile(unit, owner.uid), profile(unit, friend.uid)
        a["friends"][friend.uid] = b["friends"][owner.uid] = "accepted"
        a["nickname"], b["nickname"] = "Organizer", "Guest"
        save(unit, a)
        save(unit, b)
        return b["public_id"]

    recipient = store.run(seed)
    cal = CalendarService(store, lambda uid: True, lambda: 1000)
    return store, cal, owner, friend, stranger, recipient


def create(cal, owner, recipient, **changes):
    data = {"title": "Cards", "starts_at_ms": 2000, "ends_at_ms": 5000, "recipients": [recipient]}
    data.update(changes)
    return cal.create(owner, cmd(CreateEvent, **data))


def test_private_invite_and_rsvp(fixture):
    _, cal, owner, friend, stranger, recipient = fixture
    event = create(cal, owner, recipient)
    assert cal.list(stranger) == {"events": []}
    assert cal.list(friend)["events"][0]["answer"] == "pending"
    response = cal.answer(friend, cmd(EventAnswer, event_id=event["id"], answer="maybe"))
    assert response["answer"] == "maybe"
    assert "responses" not in response
    assert cal.list(owner)["events"][0]["responses"][0]["answer"] == "maybe"
    with pytest.raises(RoomError):
        cal.answer(stranger, cmd(EventAnswer, event_id=event["id"], answer="accepted"))


def test_room_reference_does_not_grant_access(fixture):
    store, cal, owner, friend, _, recipient = fixture
    rooms = RoomService(store, lambda: 1000)
    rooms.create(owner, cmd(CreateRoom, slug="friday", name="Private", capacity=2))
    event = create(cal, owner, recipient, room_slug="friday")
    assert event["room"]["slug"] == "friday"
    assert cal.list(friend)["events"][0]["room"] is None
    with pytest.raises(RoomError):
        rooms.get(friend, "friday")


def test_cancellation_is_owner_only(fixture):
    _, cal, owner, friend, _, recipient = fixture
    event = create(cal, owner, recipient)
    with pytest.raises(RoomError):
        cal.cancel(friend, cmd(CancelEvent, event_id=event["id"]))
    assert cal.cancel(owner, cmd(CancelEvent, event_id=event["id"]))["cancelled"]
    with pytest.raises(RoomError):
        cal.answer(friend, cmd(EventAnswer, event_id=event["id"], answer="accepted"))


def test_create_retry(fixture):
    _, cal, owner, _, _, recipient = fixture
    request = cmd(
        CreateEvent, title="Repeat", starts_at_ms=2000, ends_at_ms=5000, recipients=[recipient]
    )
    assert cal.create(owner, request)["id"] == cal.create(owner, request)["id"]
    assert len(cal.list(owner)["events"]) == 1


def test_blocked_friend_and_revoked_access(fixture):
    store, cal, owner, friend, _, recipient = fixture
    create(cal, owner, recipient)

    def block(unit):
        person = profile(unit, friend.uid)
        person["friends"][owner.uid] = "blocked"
        save(unit, person)

    store.run(block)
    assert cal.list(friend)["events"] == []
    with pytest.raises(RoomError):
        create(cal, owner, recipient)
    revoked = CalendarService(store, lambda uid: None, lambda: 1000)
    with pytest.raises(RoomError):
        revoked.list(friend)


def test_skills_friend_visibility(fixture):
    store, cal, owner, friend, stranger, _ = fixture
    assert cal.skills(friend, cmd(Skills, skills={"domino": "learn"})) == {
        "skills": {"domino": "learn"}
    }
    assert cal.skills(friend)["skills"] == {"domino": "learn"}
    assert store.run(lambda unit: card({}, profile(unit, friend.uid), profile(unit, owner.uid)))[
        "skills"
    ] == {"domino": "learn"}
    assert "skills" not in store.run(
        lambda unit: card({}, profile(unit, friend.uid), profile(unit, stranger.uid))
    )
    with pytest.raises(ValidationError):
        cmd(Skills, skills={"unknown": "learn"})


def test_catalogue_hides_legacy_card_club():
    assert len(CREATABLE_BACKGROUNDS) == 11
    assert set(CREATABLE_BACKGROUNDS) == {
        "window_house",
        "memory_wall",
        "memory_wall_v11",
        "gazebo_v19",
        "art_gallery",
        "bar_counter",
        "matrix",
        "cars",
        "umbrellas",
        "gaming_club",
        "film_strip",
    }
    assert "card_club" not in CREATABLE_BACKGROUNDS
