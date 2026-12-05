"""Gazebo capacity and private, cross-device camera policy regression tests."""

from uuid import uuid4

import pytest
from pydantic import ValidationError

from sameplace.decor.catalog import preset
from sameplace.decor.models import Scene
from sameplace.rooms import models as m
from sameplace.rooms.service import RoomError, RoomService
from sameplace.rooms.store import MemoryStore


def cmd(model, **kwargs):
    return model(request_id=uuid4().hex, **kwargs)


def test_gazebo_capacity_and_scene():
    store = MemoryStore()
    service = RoomService(store)
    owner = m.Actor(uid="owner", platform_owner=True)
    for interior, capacity in [("gazebo_v19", 6), ("memory_wall_v11", 10)]:
        room = service.create(
            owner,
            cmd(
                m.CreateRoom,
                slug=interior.replace("_", "-"),
                name="Room",
                capacity=capacity,
                interior=interior,
            ),
        )
        assert room["capacity"] == capacity
        assert Scene.model_validate(preset(interior)).layout == interior
    with pytest.raises(RoomError) as exc:
        service.create(
            owner,
            cmd(m.CreateRoom, slug="large-gazebo", name="Room", capacity=7, interior="gazebo_v19"),
        )
    assert exc.value.code == "CAPACITY_LIMIT"
    room = service.get(owner, "gazebo-v19")
    with pytest.raises(RoomError) as exc:
        service.change(
            owner,
            room["slug"],
            "update",
            cmd(
                m.UpdateRoom,
                version=room["version"],
                name="Room",
                capacity=7,
                interior="gazebo_v19",
            ),
        )
    assert exc.value.code == "CAPACITY_LIMIT"
    large = service.get(owner, "memory-wall-v11")
    with pytest.raises(RoomError) as exc:
        service.change(
            owner,
            large["slug"],
            "design",
            cmd(m.DesignRoom, version=large["version"], interior="gazebo_v19"),
        )
    assert exc.value.code == "CAPACITY_LIMIT"


def test_member_video_preferences_are_private_and_persist_across_service_instances():
    store = MemoryStore()
    service = RoomService(store)
    owner = m.Actor(uid="owner", platform_owner=True)
    guest = m.Actor(uid="guest")
    outsider = m.Actor(uid="outsider")
    room = service.create(
        owner, cmd(m.CreateRoom, slug="gazebo-room", name="Room", capacity=6, interior="gazebo_v19")
    )
    invite = service.change(
        owner,
        room["slug"],
        "invite",
        cmd(m.Invite, version=room["version"], target_kind="uid", target=guest.uid),
    )
    service.redeem(guest, cmd(m.Redeem, token=invite["invitation_token"]))
    before = service.get(owner, room["slug"])["version"]
    choice = m.VideoPreferences(mode="remove", fallback="ask")
    assert service.save_video_preferences(guest, room["slug"], choice) == choice.model_dump()
    other_device = RoomService(store)
    assert other_device.get(guest, room["slug"])["video_preferences"] == choice.model_dump()
    own = other_device.get(owner, room["slug"])
    assert own["version"] == before
    assert "video_preferences" not in own
    assert all("video_preferences" not in item for item in own["members"])
    with pytest.raises(RoomError):
        other_device.save_video_preferences(outsider, room["slug"], choice)
    with pytest.raises(ValidationError):
        m.VideoPreferences(mode="remove", fallback="ask", uid=guest.uid)
