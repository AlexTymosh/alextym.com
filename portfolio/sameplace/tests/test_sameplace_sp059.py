"""SP05.9 regressions; isolated store, fake assistant provider, no real credentials."""

import json
from uuid import uuid4

import pytest

from sameplace.assistant.context import build_request, bytes_len
from sameplace.assistant.memory import Memory
from sameplace.assistant.models import Ask, NameConsent, Turn
from sameplace.assistant.policies import Limits
from sameplace.assistant.ports import RuleRegistry
from sameplace.assistant.service import AssistantService
from sameplace.experience.places import (
    ParentLink,
    PlaceCreate,
    PlaceLinks,
    PlaceService,
    attach_place,
)
from sameplace.rooms.models import Actor, CreateRoom
from sameplace.rooms.service import RoomError, RoomService, room_key
from sameplace.rooms.store import MemoryStore
from sameplace.social.hub import Hub, Meeting, Person
from sameplace.social.service import profile, save


def rid():
    return uuid4().hex


def fixture(interior="memory_wall_v11"):
    owner = Actor(uid="owner", platform_owner=True)
    guest = Actor(uid="guest")
    store = MemoryStore()
    rooms = RoomService(store)
    room = rooms.create(
        owner,
        CreateRoom(
            request_id=rid(),
            slug="demo-room",
            name="Room A",
            capacity=3,
            interior="memory_wall_v11",
        ),
    )

    def seed(unit):
        value = unit.get(room_key(room["id"]))
        # A legacy record may still be read, but never newly created.
        value["interior"] = interior
        value["members"][guest.uid] = {"status": "active", "roles": []}
        unit.set(room_key(room["id"]), value)
        for uid, name in [(owner.uid, "Owner name"), (guest.uid, "Guest name")]:
            person = profile(unit, uid)
            person["directory_name"] = name
            save(unit, person)

    store.run(seed)
    hub = Hub(clock=lambda: 10.0)
    meeting = Meeting(room["id"])
    meeting.people[owner.uid] = Person(
        "public-owner", "Owner nickname", "initials", connections={"owner": 100.0}
    )
    meeting.people[guest.uid] = Person(
        "public-guest", "Guest nickname", "initials", connections={"guest": 100.0}
    )
    hub.meetings["demo-room"] = meeting
    calls = []

    def answer(request):
        calls.append(request)
        return f"Answer {len(calls)}"

    helper = AssistantService(store, hub, Memory(), answer)
    return owner, guest, store, hub, helper, calls


def ask(helper, actor, text="Question"):
    return helper.ask(actor, "demo-room", Ask(request_id=rid(), question=text))


@pytest.mark.parametrize(
    "interior,layout", [("memory_wall_v11", "memory_wall_v11"), ("memory_wall", "polaroid")]
)
def test_context_is_authoritative_and_names_are_consent_scoped(interior, layout):
    owner, guest, _, _, helper, calls = fixture(interior)
    ask(helper, owner)
    context = json.loads(calls[-1].context)
    assert context["room"] == "Room A"
    assert context["speaker"] == "Owner name"
    assert context["interior"] == interior
    assert context["scene"]["layout"] == layout
    assert context["other_participants"] == ["Unnamed participant"]
    assert "Guest name" not in calls[-1].context
    helper.consent(guest, "demo-room", NameConsent(request_id=rid(), enabled=True))
    ask(helper, owner)
    assert json.loads(calls[-1].context)["other_participants"] == ["Guest name"]
    helper.consent(guest, "demo-room", NameConsent(request_id=rid(), enabled=False))
    ask(helper, owner)
    assert not calls[-1].history
    assert "Guest name" not in calls[-1].context


def test_last_ten_pairs_are_private_and_bounded():
    owner, guest, _, _, helper, calls = fixture()
    for number in range(12):
        ask(helper, owner, f"Question {number}")
    assert len(calls[-1].history) == 10
    assert calls[-1].history[0].question == "Question 1"
    assert calls[-1].history[-1].answer == "Answer 11"
    ask(helper, guest)
    assert calls[-1].history == ()
    assert json.loads(calls[-1].context)["speaker"] == "Guest name"


def test_context_budget_and_missing_rules():
    req = build_request({"room": "Test"}, [Turn("a" * 1000, "b" * 2000)] * 12, "q" * 1000, Limits())
    assert len(req.history) == 10
    assert (
        bytes_len(req.system)
        + bytes_len(req.context)
        + bytes_len(req.question)
        + sum(bytes_len(t.question) + bytes_len(t.answer) for t in req.history)
        <= 7600 - 384
    )
    assert "No verified" in RuleRegistry().rules("domino")
    assert (
        RuleRegistry({"domino": lambda: "Registered rules"}).rules("domino") == "Registered rules"
    )


def test_not_present_cannot_call_provider():
    _, _, _, _, helper, calls = fixture()
    with pytest.raises(RoomError, match="JOIN_MEETING_REQUIRED"):
        ask(helper, Actor(uid="not-present"))
    assert not calls


def test_graph_multiple_parents_revisions_and_cycle_rejection():
    store = MemoryStore()
    owner = Actor(uid="owner", platform_owner=True)
    places = PlaceService(store, lambda uid: True)
    ids = [
        places.create(owner, PlaceCreate(request_id=rid(), name=name))["id"]
        for name in ["Region", "Friends", "Place"]
    ]
    region, friends, child = ids
    places.links(
        owner,
        PlaceLinks(
            request_id=rid(),
            place_id=child,
            revision=1,
            parents=[
                ParentLink(parent_id=region, kind="geography"),
                ParentLink(parent_id=friends, kind="community"),
            ],
        ),
    )
    row = next(row for row in places.list(owner)["places"] if row["id"] == child)
    assert {p["parent_id"] for p in row["parents"]} == {region, friends}
    with pytest.raises(RoomError, match="PLACE_CYCLE"):
        places.links(
            owner,
            PlaceLinks(
                request_id=rid(), place_id=region, revision=1, parents=[ParentLink(parent_id=child)]
            ),
        )
    with pytest.raises(RoomError, match="STALE_VERSION"):
        places.links(owner, PlaceLinks(request_id=rid(), place_id=child, revision=1, parents=[]))
    places.links(owner, PlaceLinks(request_id=rid(), place_id=child, revision=2, parents=[]))
    assert not next(row for row in places.list(owner)["places"] if row["id"] == child)["parents"]


def test_create_room_and_place_atomically_and_preserve_receipt():
    store = MemoryStore()
    owner = Actor(uid="owner", platform_owner=True)
    rooms = RoomService(
        store,
        prepare_create=lambda unit, actor, room, cmd, now: attach_place(
            unit, actor, room, cmd.place_id, cmd.new_place_name
        ),
    )
    command = CreateRoom(
        request_id=rid(), slug="new-room", name="New room", capacity=3, new_place_name="Own place"
    )
    room = rooms.create(owner, command)
    assert room["place_id"]
    assert rooms.create(owner, command)["place_id"] == room["place_id"]
    places = PlaceService(store, lambda uid: True)
    assert [p["name"] for p in places.list(owner)["places"]] == ["Own place"]
    with pytest.raises(RoomError):
        rooms.create(
            owner,
            CreateRoom(
                request_id=rid(),
                slug="new-room",
                name="Duplicate",
                capacity=3,
                new_place_name="Must not exist",
            ),
        )
    assert len(places.list(owner)["places"]) == 1


def test_film_strip_is_registered_in_backend():
    from sameplace.decor.catalog import preset
    from sameplace.decor.models import Scene

    scene = Scene.model_validate(preset("film_strip"))
    assert scene.layout == "film_strip"
