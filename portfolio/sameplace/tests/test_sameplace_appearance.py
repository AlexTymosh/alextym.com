"""Backward-compatible scene appearance and existing designer authorization."""

from uuid import uuid4

import pytest
from pydantic import ValidationError
from sameplace.decor.catalog import preset
from sameplace.decor.models import PublishScene, Scene
from sameplace.decor.service import DecorService
from sameplace.rooms import models as m
from sameplace.rooms.service import RoomError, RoomService
from sameplace.rooms.store import MemoryStore


def command(model, **data):
    return model(request_id=uuid4().hex, **data)


def test_legacy_scene_gets_muted_defaults():
    scene = Scene.model_validate(preset("apartment"))
    assert (scene.opacity, scene.background_color, scene.layout, scene.ambience) == (
        25,
        "#353d40",
        "table",
        "original",
    )


@pytest.mark.parametrize(
    "change",
    [
        {"opacity": -1},
        {"opacity": 101},
        {"opacity": "25"},
        {"background_color": "url(https://example.invalid/)"},
        {"background_color": "#fff"},
        {"layout": "unknown"},
        {"ambience": "unknown"},
    ],
)
def test_appearance_is_strictly_bounded(change):
    with pytest.raises(ValidationError):
        Scene.model_validate({**preset("apartment"), **change})


@pytest.mark.parametrize("layout", ["windows", "polaroid"])
def test_authorized_publish_and_guest_read(layout):
    store = MemoryStore()
    core = RoomService(store, lambda: 1000)
    decor = DecorService(store, lambda: 1000)
    owner = m.Actor(uid="owner", platform_owner=True)
    guest = m.Actor(uid="guest")
    core.create(owner, command(m.CreateRoom, slug="friday", name="Friday", capacity=2))
    invite = core.change(
        owner, "friday", "invite", command(m.Invite, version=1, target_kind="uid", target="guest")
    )
    core.redeem(guest, command(m.Redeem, token=invite["invitation_token"]))
    current = decor.get(owner, "friday")
    scene = Scene.model_validate(
        {
            **preset("apartment"),
            "layout": layout,
            "ambience": "train",
            "opacity": 15,
            "background_color": "#435a60",
        }
    )
    publish = command(
        PublishScene,
        location="lounge",
        revision=0,
        room_version=current["room_version"],
        scene=scene,
    )
    with pytest.raises(RoomError):
        decor.publish(guest, "friday", publish)
    decor.publish(owner, "friday", publish)
    updated = decor.get(guest, "friday")["scenes"]["lounge"]["scene"]
    assert (
        updated["layout"],
        updated["opacity"],
        updated["background_color"],
        updated["ambience"],
    ) == (layout, 15, "#435a60", "train")
